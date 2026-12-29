"""Verify the service, database binding and generated OpenAPI document for one CI job."""
import json
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


SERVICES = ("auth", "category", "todo", "messaging", "realtime", "collaboration")
METHODS = {"get", "put", "post", "delete", "patch", "head", "options", "trace"}


def verify_row(index, total, row):
    if total != len(SERVICES) or not 0 <= index < total:
        raise ValueError("incomplete API matrix")
    service = SERVICES[index]
    role = service.title()
    assembly = f"Planora.{role}.Api"
    project = f"Services/{role}Api/{assembly}"
    database = "planora_auth_db" if service == "auth" else "planora_" + service
    if row != {"service": service, "project": project, "dll": assembly + ".dll",
               "db": database, "db_key": role + "Database"}:
        raise ValueError("unexpected API project or database binding")


def verify_project(row):
    project = Path(row["project"])
    if not (project / (project.name + ".csproj")).is_file():
        raise ValueError("missing API project")
    tools = json.loads(Path(".config/dotnet-tools.json").read_text(encoding="utf-8-sig"))
    tool = tools["tools"]["swashbuckle.aspnetcore.cli"]
    package = ET.parse("Directory.Packages.props").find(".//PackageVersion[@Include='Swashbuckle.AspNetCore']")
    if package is None or "swagger" not in tool["commands"] or tool["version"] != package.attrib["Version"]:
        raise ValueError("Swagger CLI and Swashbuckle package must match")


def has_response(operation):
    responses = operation.get("responses") if isinstance(operation, dict) else None
    if not isinstance(responses, dict):
        return False
    # Vendor extensions alone cannot stand in for an operation's response.
    return any(
        re.fullmatch(r"default|[1-5](?:[0-9]{2}|XX)", key) and isinstance(response, dict)
        and any(isinstance(response.get(field), str) and response[field].strip() for field in ("description", "$ref"))
        for key, response in responses.items()
    )


def verify_document(service, doc):
    version = "v1.0.0" if service == "auth" else "v1"
    if (service not in SERVICES or not re.fullmatch(r"3\.0\.\d+", doc["openapi"])
            or doc["info"]["title"] != f"Planora {service.title()} API"
            or doc["info"]["version"] != version
            or not isinstance(doc["paths"], dict)
            or not any(path.startswith("/") and isinstance(item, dict)
                       and any(has_response(item.get(m)) for m in METHODS)
                       for path, item in doc["paths"].items())):
        raise ValueError("wrong or empty OpenAPI document")


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--matrix"]:
            row = json.loads(os.environ["ROW"])
            verify_row(int(os.environ["INDEX"]), int(os.environ["TOTAL"]), row)
            verify_project(row)
        elif sys.argv[1:] == ["--document"]:
            service = os.environ["SERVICE"]
            if service not in SERVICES:
                raise ValueError("unknown service")
            verify_document(service, json.loads(Path("openapi", service + ".json").read_text(encoding="utf-8-sig")))
        else:
            raise ValueError("unexpected arguments")
    except (OSError, ValueError, TypeError, KeyError, ET.ParseError):
        sys.exit("::error::OpenAPI matrix, Swagger tool manifest or generated document verification failed")
