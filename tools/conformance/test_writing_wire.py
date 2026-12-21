"""Check the P1.1 wire vectors independently of the C# lifecycle oracle."""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]


class WritingWireTests(unittest.TestCase):
    def test_commands_match_capability_and_schema(self):
        schema = json.loads((ROOT / "docs/100-writing.schema.json").read_bytes())
        replay = json.loads((ROOT / "tests/fixtures/writing.json").read_bytes())
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema, format_checker=FormatChecker())
        capability = replay["capability"]
        self.assertEqual(capability["writingVersion"], 1)
        self.assertCountEqual(capability["supportedCommands"],
                              [item["properties"]["type"]["const"] for item in schema["oneOf"]])
        covered = set()
        for case in replay["scenarios"]:
            for index, step in enumerate(case["steps"]):
                if "command" not in step:
                    continue
                command = step["command"]
                with self.subTest(case=case["name"], step=index):
                    validator.validate(command)
                    covered.add(command["type"])
                    self.assertFalse(validator.is_valid({**command, "operationId": "invalid"}))
                    self.assertFalse(validator.is_valid({**command, "privateBody": "unexpected"}))
        self.assertSetEqual(covered, set(capability["supportedCommands"]))

    def test_push_opt_in_and_private_projection(self):
        from test_contracts import read, validator
        fixture = read("tests/fixtures/writing.json")
        commands = {step["command"]["type"]: step["command"]
                    for case in fixture["scenarios"] for step in case["steps"] if "command" in step}
        identifier = commands["writing.create"]["entityId"]
        envelope = dict(schemaVersion=1, workspaceId=identifier, epoch=identifier,
                        commands=list(commands.values()))
        push = validator("Push")
        push.validate(dict(envelope, writingVersion=1))
        self.assertFalse(push.is_valid(envelope))
        self.assertFalse(push.is_valid(dict(envelope, writingVersion=2)))
        page = validator("WritingPage")
        record = dict(id=identifier, version="3", state="purged", deletedAt="2026-03-21T00:00:00Z",
                      heads=None, items=None)
        result = dict(epoch=identifier, revision="7", items=[record], nextAfter=None)
        page.validate(result)
        record["heads"] = [commands["writing.create"]["payload"]["content"]]
        self.assertFalse(page.is_valid(result))
        record.update(state="active", deletedAt=None, items=[])
        page.validate(result)
