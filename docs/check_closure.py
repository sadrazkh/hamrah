"""Synthetic single-principal closure traces. Never connects to a database."""
import json
import re
import unittest
from pathlib import Path

DOCS = Path(__file__).resolve().parent
POLICY = json.loads((DOCS / "closure.json").read_text(encoding="utf-8"))


def replay(case):
    # A restored image predates every journal decision in this trace.
    rows = {"personal", "other", "guest"}
    state, count, now, passes = "fresh-login", 0, 0, 0
    deadline = POLICY["cancelBeforeSeconds"]
    for event in case["events"]:
        if event is None:
            return "quarantine", rows
        if event == "deadline":
            now = deadline
        elif event in ("login", "bad-proof"):
            continue
        elif event == "prepare":
            state = "pending"
            count += 1
        elif event == "revoke":
            count += 1
        elif event == "close":
            state = "blocked"
            count += 1
            now = deadline - 1
        elif event == "cancel":
            if state == "blocked" and now < deadline:
                state = "fresh-login"
                count += 1
        elif event == "purge":
            if state == "blocked" and now >= deadline:
                state = "purging"
                count += 1
        elif event == "purged" and state == "purging":
            state = "absent"
            count += 1
            passes += 1
        elif event == "retry" and state == "absent":
            passes += 1
        else:
            raise ValueError(event)
    if count != case["head"]:
        return "quarantine", rows
    if state in ("pending", "purging"):
        return "quarantine", rows
    for _ in range(passes):
        rows.discard("personal")
    return state, rows


class Closure(unittest.TestCase):
    def test_inventory(self):
        declared = set()
        for policy in ("deleteByOwner", "preserve"):
            for schema, names in POLICY[policy].items():
                for name in names.split():
                    key = f"{schema}.{name}"
                    self.assertNotIn(key, declared)
                    declared.add(key)
        expected = set(json.loads((DOCS / "31-physical-map.json").read_text(encoding="utf-8"))["tables"])
        for path in (DOCS.parent / "server/src/Modules").glob("*/Migrations/*Snapshot.cs"):
            for name, schema in re.findall(r'ToTable\("(\w+)", "(\w+)"', path.read_text(encoding="utf-8")):
                expected.add(f"{schema}.{name}")
        self.assertEqual(expected, declared)
        self.assertEqual(set(POLICY["preserve"]), {"billing", "local"})
        self.assertEqual(POLICY["cancelBeforeSeconds"], 30 * 86400)
        self.assertEqual(POLICY["recoveryWindowDays"], 14)

    def test_restore(self):
        for case in POLICY["cases"]:
            with self.subTest(case=case["name"]):
                state, rows = replay(case)
                self.assertEqual(state, case["expect"])
                self.assertEqual(rows, {"guest", "other"} |
                                 (set() if case["expect"] == "absent" else {"personal"}))


if __name__ == "__main__":
    unittest.main()
