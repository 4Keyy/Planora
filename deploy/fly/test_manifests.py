"""Offline contract checks. Run with Python 3.11+ and -I -B."""
import re
import tomllib
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
APIS = ("Auth", "Category", "Todo", "Messaging", "Collaboration", "Realtime")
ROLES = (*APIS, "Gateway", "Migrator")


def manifest(role):
    return tomllib.loads((HERE / f"{role.lower()}.fly.toml").read_text(encoding="utf-8"))


def source(path):
    return (ROOT / path).read_text(encoding="utf-8-sig")


class FlyContracts(unittest.TestCase):
    def test_active_set(self):
        names = {role.lower() for role in ROLES}
        self.assertEqual({f.name for f in HERE.glob("*.fly.toml")}, {f"{r}.fly.toml" for r in names})
        cd = source(".github/workflows/cd.yml")
        self.assertEqual(set(re.findall(r"(?m)^\s*(?:- app:|--app) planora-([\w-]+)", cd)), names)
        for role in ROLES:
            data = manifest(role)
            self.assertEqual(data["app"], "planora-" + role.lower())
            self.assertTrue((HERE / data["build"]["dockerfile"]).is_file())
        reserved = tomllib.loads((HERE / "outbox-worker.fly.toml.example").read_text(encoding="utf-8"))
        self.assertEqual(reserved["app"], "planora-outbox-worker")

    def test_databases_and_rpc(self):
        example = source("deploy/fly/.env.fly.example")
        keys = set(re.findall(r"(?m)^(\w+)=", example))
        databases = set(re.findall(r'new\("\w+",\s+"(\w+Database)"', source("tools/Planora.Migrator/Program.cs")))
        self.assertEqual(databases, {role + "Database" for role in APIS})
        defaults = {}
        for role in APIS:
            with self.subTest(role=role):
                code = source(f"Services/{role}Api/Planora.{role}.Infrastructure/DependencyInjection.cs")
                self.assertIn(f'GetConnectionString("{role}Database")', code)
                self.assertIn(f"ConnectionStrings__{role}Database", keys)
                required = {"GrpcServices__" + name for name in re.findall(r'"GrpcServices:(\w+)"', code)}
                env = manifest(role)["env"]
                self.assertEqual({k for k in env if k.startswith("GrpcServices__")}, required)
                for key in required:
                    target = key.removeprefix("GrpcServices__").removesuffix("Api")
                    self.assertIn(key, keys)
                    self.assertIn('MapGrpcService<', source(f"Services/{target}Api/Planora.{target}.Api/Program.cs"))
                    self.assertEqual(env[key], f"https://{manifest(target)['app']}.internal:443")
                    self.assertEqual(defaults.setdefault(key, env[key]), env[key])

    def test_http_contract(self):
        health = source("BuildingBlocks/Planora.BuildingBlocks.Infrastructure/Extensions/HealthCheckExtensions.cs")
        for path in ("/health", "/health/live", "/health/ready"):
            self.assertIn(f'MapHealthChecks("{path}"', health)
        for role in (*APIS, "Gateway"):
            with self.subTest(role=role):
                data = manifest(role)
                docker = (HERE / data["build"]["dockerfile"]).resolve()
                self.assertIn("MapPlanoraHealthEndpoints()", (docker.parent / "Program.cs").read_text(encoding="utf-8-sig"))
                container = docker.read_text(encoding="utf-8")
                port = int(re.search(r"CMD curl -f http://localhost:(\d+)/health ", container)[1])
                self.assertIn(f"EXPOSE {port}\n", container)
                http, env = data["http_service"], data["env"]
                self.assertEqual(http["internal_port"], port)
                endpoint = "Rest" if role in ("Category", "Todo", "Collaboration") else "Http"
                for key in ("ASPNETCORE_URLS", f"Kestrel__Endpoints__{endpoint}__Url"):
                    self.assertEqual(env[key], f"http://+:{port}")
                self.assertCountEqual([(x["method"], x["path"]) for x in http["checks"]],
                                      [("GET", "/health/live"), ("GET", "/health/ready")])
        self.assertNotIn("http_service", manifest("Migrator"))
        self.assertIn("HEALTHCHECK NONE", source("tools/Planora.Migrator/Dockerfile"))


if __name__ == "__main__":
    unittest.main()
