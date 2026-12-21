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
