"""Offline checks for the disposable broker. No container or network access."""
from pathlib import Path
import re
import shlex
import unittest


WORKFLOWS = Path(__file__).resolve().parents[1] / "workflows"
IMAGE = "rabbitmq:3.13-management-alpine"


def workflow(name):
    return (WORKFLOWS / f"{name}.yml").read_text(encoding="utf-8")


class BrokerWorkflowTests(unittest.TestCase):
    def test_openapi_cold_start_uses_broker_user_and_amqp_listener(self):
        block = workflow("openapi").split("\n      rabbitmq:\n", 1)[1].split("\n\n", 1)[0]
        self.assertIn(f"image: {IMAGE}\n", block)
        self.assertIn("- 5672:5672\n", block)
        args = shlex.split(block.split("options: >-", 1)[1])
        options = dict(zip(args[::2], args[1::2], strict=True))
        command = shlex.split(options["--health-cmd"])
        probe = ["su-exec", "rabbitmq", "rabbitmq-diagnostics", "-q"]
        self.assertEqual(command, probe + ["ping", "&&"] + probe + ["check_port_listener", "5672"])
        self.assertEqual(options["--health-start-period"], "60s")
        self.assertEqual(options["--health-timeout"], "24s")
        self.assertEqual(options["--health-retries"], "5")

    def test_ci_start_and_restart_do_not_create_a_root_cookie(self):
        ci = workflow("ci")
        self.assertIn(f"127.0.0.1:5672:5672 {IMAGE}", ci)
        commands = re.findall(r"docker exec (.+?) > /dev/null", ci)
        prefix = "--user rabbitmq planora-ci-rabbit rabbitmq-diagnostics -q "
        self.assertEqual(commands, [prefix + "check_running", prefix + "check_port_listener 5672"] * 2)
        self.assertEqual(ci.count("capture(['exec', '--user', 'rabbitmq', container,"), 2)

    def test_e2e_delegates_broker_health_to_the_http_overlay(self):
        e2e = workflow("e2e")
        self.assertNotIn("rabbitmq-diagnostics", e2e)
        self.assertIn("-f docker-compose.yml -f frontend/e2e/docker-compose.http.yml up -d --build", e2e)
