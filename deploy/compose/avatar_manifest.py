"""Compare quiesced Auth avatar exports. Keep the manifest in private backup storage."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import stat

SIZES = ("64.webp", "128.webp", "512.webp")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def safe(path):
    info = path.lstat()
    require(not path.is_symlink() and not getattr(info, "st_file_attributes", 0)
            & stat.FILE_ATTRIBUTE_REPARSE_POINT, "Link or reparse point in export")


def legacy_digest(path):
    require(re.fullmatch(r"[\w][\w. ()-]*\.(?:png|jpe?g)", path.name, re.IGNORECASE),
            "Unexpected legacy filename")
    signature = b"\x89PNG\r\n\x1a\n" if path.suffix.lower() == ".png" else b"\xff\xd8\xff"
    with path.open("rb") as stream:
        require(stream.read(len(signature)) == signature, "Unexpected legacy file header")
        stream.seek(0)
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(root, *, include_legacy=False):
    safe(root)
    require(root.is_dir(), "Expected an avatar directory")
    records = {}
    for user in root.iterdir():
        safe(user)
        if include_legacy and user.is_file():
            records[user.name] = legacy_digest(user)
            continue
        require(user.is_dir(), "Unexpected root file")
        if user.name == ".locks":
            for lock in user.iterdir():
                safe(lock)
                require(lock.is_file() and re.fullmatch(r"[a-f0-9]{2}\.lock", lock.name)
                        and lock.stat().st_size == 0, "Invalid runtime lock")
            continue
        require(re.fullmatch("[a-f0-9]{32}", user.name), "Unexpected user directory")
        for revision in user.iterdir():
            safe(revision)
            require(revision.is_dir() and re.fullmatch("[a-f0-9]{16}", revision.name),
                    "Unexpected revision directory")
            require({p.name for p in revision.iterdir()} == set(SIZES), "Incomplete or extra variants")
            combined = hashlib.sha256()
            for size in SIZES:
                path = revision / size
                safe(path)
                require(path.is_file() and path.stat().st_size > 0, "Missing variant bytes")
                digest = hashlib.sha256()
                with path.open("rb") as stream:
                    for part in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(part)
                        combined.update(part)
                records[path.relative_to(root).as_posix()] = digest.hexdigest()
            require(combined.hexdigest()[:16] == revision.name, "Content-address mismatch")
    require(records, "Empty avatar export")
    return records


def compare(mode, root, manifest, *, include_legacy=False):
    require(root.is_absolute() and manifest.is_absolute(), "Use absolute paths")
    require(not manifest.resolve().is_relative_to(root.resolve()), "Manifest inside avatar tree")
    records = inventory(root, include_legacy=include_legacy)
    if mode == "record":
        with manifest.open("x", encoding="utf-8") as stream:
            json.dump(records, stream, sort_keys=True, indent=2)
            stream.write("\n")
    else:
        require(mode == "verify", "Invalid mode")
        safe(manifest)
        require(json.loads(manifest.read_text(encoding="utf-8")) == records, "Backup mismatch")
    return len(records)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["record", "verify"])
    parser.add_argument("avatars", type=Path)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--include-legacy", action="store_true",
                        help="Also compare historical top-level PNG and JPEG files")
    args = parser.parse_args()
    try:
        count = compare(args.mode, args.avatars, args.manifest, include_legacy=args.include_legacy)
        print(f"{count} files OK")
    except (ValueError, OSError):
        raise SystemExit("Avatar verification failed. Do not recreate Auth.") from None
