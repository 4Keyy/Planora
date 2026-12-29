"""Offline matrix and artifact regressions. No Swagger host or databases."""
import unittest
from pathlib import Path

from check_openapi import verify_document, verify_row


class ApiTests(unittest.TestCase):
    def test_api_matrix_includes_the_database_and_connection_key(self):
        for index, name in enumerate(("auth", "category", "todo", "messaging", "realtime", "collaboration")):
            role = name.title()
            assembly = f"Planora.{role}.Api"
            row = dict(service=name, project=f"Services/{role}Api/{assembly}", dll=assembly + ".dll",
                       db="planora_auth_db" if name == "auth" else "planora_" + name, db_key=role + "Database")
            verify_row(index, 6, row)
            with self.subTest(service=name):
                self.assertRaises(ValueError, verify_row, index, 5, row)
                self.assertRaises(ValueError, verify_row, index - 6, 6, row)
                self.assertRaises(ValueError, verify_row, (index + 1) % 6, 6, row)
                for key in row:
                    self.assertRaises(ValueError, verify_row, index, 6, {**row, key: "wrong"})
                    self.assertRaises(ValueError, verify_row, index, 6, {k: v for k, v in row.items() if k != key})

    def test_at_least_one_http_response_or_reference_is_required(self):
        for service, version in (("auth", "v1.0.0"), ("todo", "v1")):
            info = {"title": f"Planora {service.title()} API", "version": version}
            doc = {"openapi": "3.0.1", "info": info}
            for responses in ({"200": {"description": "OK"}}, {"default": {"$ref": "#/components/responses/Error"}},
                              {"2XX": {"description": "Successful"}}):
                verify_document(service, {**doc, "paths": {"/items": {"get": {"responses": responses}}}})
            for responses in (None, {}, "ok", ["200"], {"200": None}, {"200": {}}, {"200": {"$ref": ""}},
                              {"x-example": {"description": "no HTTP status"}}):
                with self.subTest(responses=responses), self.assertRaises(ValueError):
                    verify_document(service, {**doc, "paths": {"/items": {"get": {"responses": responses}}}})
            valid = {**doc, "paths": {"/items": {"get": {"responses": {"200": {"description": "OK"}}}}}}
            for bad in ({"openapi": "3.1.0"}, {"info": {**info, "version": "wrong"}},
                        {"info": {**info, "title": "wrong"}}, {"paths": {}}, {"paths": []}):
                self.assertRaises(ValueError, verify_document, service, {**valid, **bad})

    def test_workflow_forwards_the_whole_row_and_propagates_psql_failure(self):
        workflow = (Path(__file__).resolve().parents[1] / "workflows/openapi.yml").read_text(encoding="utf-8")
        self.assertIn("ROW: ${{ toJSON(matrix) }}", workflow)
        self.assertIn("check_openapi.py --matrix", workflow)
        self.assertIn("check_openapi.py --document", workflow)
        command, = (line.strip() for line in workflow.splitlines() if line.strip().startswith("psql "))
        self.assertIn("ON_ERROR_STOP=1", command)
        self.assertNotIn("||", command)
