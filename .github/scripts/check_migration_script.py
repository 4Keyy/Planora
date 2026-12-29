"""Check Planora's EF/Npgsql artifacts without executing SQL or printing their contents."""
import json
import re
import sys
from pathlib import Path

# Only the history row shape produced by the pinned Npgsql generator.
HISTORY = re.compile(
    r'''^ *INSERT INTO "__EFMigrationsHistory" \("MigrationId", "ProductVersion"\)\n'''
    r""" *VALUES \('([^']+)', '[^']+'\); *$""",
    re.MULTILINE,
)

# Match the pinned provider's complete history block. A guard for some
# earlier operation does not protect this particular history insert.
GUARDED = re.compile(
    r'''^DO \$EF\$\nBEGIN\n'''
    r''' +IF NOT EXISTS\(SELECT 1 FROM "__EFMigrationsHistory" WHERE "MigrationId" = '([^'\n]+)'\) THEN\n'''
    + HISTORY.pattern
    + r'''\n +END IF;\nEND \$EF\$; *$''',
    re.MULTILINE,
)


def normalize(data):
    return data.decode("utf-8-sig").replace("\r\n", "\n")


def verify(artifact, reference, model, migrations):
    if not isinstance(model, list) or not model:
        raise ValueError("empty migration list")
    ids = [row.get("id") for row in model if isinstance(row, dict)]
    designers = sorted(p.name.removesuffix(".Designer.cs") for p in migrations.glob("*.Designer.cs"))
    if len(ids) != len(model) or ids != designers:
        raise ValueError("compiled migrations differ from source")
    # A missing designer can also remove that migration from the compiled EF list.
    sources = sorted(p.stem for p in migrations.glob("*.cs")
                     if p.is_file() and re.fullmatch(r"[0-9]{14}_.+", p.stem)
                     and not p.name.endswith(".Designer.cs"))
    if sources != ids:
        raise ValueError("missing or uncompiled migration source")
    sql = normalize(artifact)
    if sql != normalize(reference):
        raise ValueError("artifact differs from a fresh render")
    if not sql.rstrip().endswith("COMMIT;") or HISTORY.findall(sql) != ids:
        raise ValueError("incomplete or unexpected migration history")
    if GUARDED.findall(sql) != [(name, name) for name in ids]:
        raise ValueError("migration history insert lacks its matching guard")
    return len(ids)


def verify_row(index, total, row):
    services = ("auth", "category", "todo", "messaging", "collaboration", "realtime")
    if total != len(services) or not 0 <= index < total:
        raise ValueError("incomplete service matrix")
    name = services[index]
    role = name.title()
    prefix = f"Services/{role}Api/Planora.{role}"
    if row != {"name": name, "project": prefix + ".Infrastructure",
               "startup": prefix + ".Api", "context": role + "DbContext"}:
        raise ValueError("unexpected project, startup or context in matrix")


def main():
    try:
        if sys.argv[1:2] == ["--matrix"]:
            index, total, row = sys.argv[2:]
            verify_row(int(index), int(total), json.loads(row))
            return
        artifact, reference, manifest, migrations = map(Path, sys.argv[1:])
        count = verify(artifact.read_bytes(), reference.read_bytes(),
                       json.loads(manifest.read_text(encoding="utf-8-sig")), migrations)
    except (OSError, ValueError):
        sys.exit("::error::Migration matrix, artifact, EF manifest or source verification failed")
    print(f"Verified {count} migrations against EF and a second render.")


if __name__ == "__main__":
    main()
