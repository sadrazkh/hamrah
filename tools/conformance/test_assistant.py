"""S06 assistant commands and replica projections, using the shared wire examples."""
import unittest

from test_contracts import REF, read, validator


PATH = read("docs/32-physical-path.json")
CAPTURE, REVISE = [step["push"]["commands"][0] for step in REF["common"][:2]]
GROUP = REF["branches"]["group"][1]["push"]["commands"][0]
TASK = REF["branches"]["separate"][0]["push"]["commands"][0]
INITIAL, REVISED, CONFIRMED = [batch["changes"] for batch in PATH["changes"]["batches"][:3]]


class AssistantContracts(unittest.TestCase):
    def test_capture_requires_explicit_consent_flag_and_context(self):
        schema = validator("Command")
        payload = CAPTURE["payload"]
        for consent in (False, True):
            schema.validate({**CAPTURE, "payload": {**payload, "allowExternalProcessing": consent}})
        for field in ("text", "locale", "capturedAt", "timeZone", "allowExternalProcessing"):
            with self.subTest(missing=field):
                incomplete = payload.copy()
                del incomplete[field]
                self.assertFalse(schema.is_valid({**CAPTURE, "payload": incomplete}))
        for invalid in ({"allowExternalProcessing": "false"}, {"locale": "fa"},
                        {"capturedAt": 0}, {"timeZone": ""},
                        {"text": "a" * 4001}, {"accountId": CAPTURE["entityId"]}):
            with self.subTest(field=next(iter(invalid))):
                self.assertFalse(schema.is_valid({**CAPTURE, "payload": {**payload, **invalid}}))

    def test_revision_and_dismissal_are_distinct_commands(self):
        schema = validator("Command")
        schema.validate(REVISE)
        payload = REVISE["payload"]
        schema.validate({**REVISE, "payload": {**payload, "mode": "freeText", "value": "۲۵۰ هزار تومان"}})
        dismiss = {**REVISE, "type": "DismissDraftItem"}
        for reason in ({}, {"reason": "Not a purchase"}):
            schema.validate({**dismiss, "payload": reason})
        for bad in (dismiss, {**dismiss, "payload": {"reason": "x" * 201}},
                    {**REVISE, "baseVersion": None}, {**REVISE, "payload": {**payload, "value": 2500000}},
                    {**REVISE, "payload": {**payload, "field": "state"}},
                    {**REVISE, "payload": {**payload, "mode": "auto"}}):
            with self.subTest(command=bad):
                self.assertFalse(schema.is_valid(bad))

    def test_confirm_requires_explicit_selection_and_versions(self):
        schema = validator("Command")
        self.assertFalse(schema.is_valid({**GROUP, "baseVersion": "2"}))
        self.assertFalse(schema.is_valid({**GROUP, "warnings": GROUP["warnings"] * 2}))
        for command in (GROUP, TASK):
            schema.validate(command)
            payload = command["payload"]
            item = payload["items"][0]
            for bad in ({"items": []}, {"items": [item, item]}, {"targets": payload["targets"] * 2},
                        {"items": [{"itemId": item["itemId"]}]},
                        {"items": [{**item, "version": 1}]}, {"targets": None}):
                with self.subTest(selection=payload["items"], mutation=bad):
                    self.assertFalse(schema.is_valid({**command, "payload": {**payload, **bad}}))

    def test_replica_rejects_source_text_and_invalid_intent_fields(self):
        schema = validator("Change")
        invalid = {
            "RecordExpense": [{"amount": 1}, {"amount": "0"}, {"currency": "USD"}, {"title": "x"}],
            "CreateTask": [{"dueTime": "24:00"}, {"dueDate": "2026-02-29"}, {"amount": "1"},
                           {"title": "x" * 241}],
        }
        for row in INITIAL + REVISED:
            schema.validate(row)
            value = row["value"]
            self.assertFalse(schema.is_valid({**row, "value": {**value, "text": CAPTURE["payload"]["text"]}}))
            if row["kind"] != "draft_item":
                continue
            for bad in invalid[value["intent"]]:
                with self.subTest(intent=value["intent"], mutation=bad):
                    modified = {**value, "payload": {**value["payload"], **bad}}
                    self.assertFalse(schema.is_valid({**row, "value": modified}))

    def test_wire_state_agrees_with_missing_fields(self):
        schema = validator("Change")
        for row in INITIAL + REVISED + CONFIRMED:
            if row["kind"] != "draft_item":
                continue
            value = row["value"]
            schema.validate(row)
            schema.validate({**row, "value": {**value, "state": "dismissed"}})
            wrong = [] if value["state"] == "incomplete" else [
                "amount" if value["intent"] == "RecordExpense" else "dueTime"
            ]
            for bad in ({"state": "erased"}, {"missing": wrong}):
                with self.subTest(state=value["state"], mutation=bad):
                    self.assertFalse(schema.is_valid({**row, "value": {**value, **bad}}))

    def test_group_consumes_each_approved_version_once_and_links_real_results(self):
        command = PATH["steps"][2]["push"]["commands"][0]
        self.assertEqual(command["payload"]["items"], GROUP["payload"]["items"])
        approved = {i["itemId"]: i["version"] for i in command["payload"]["items"]}
        ready = {r["id"]: r["version"] for r in INITIAL + REVISED
                 if r["kind"] == "draft_item" and r["value"]["state"] == "ready"}
        self.assertEqual(approved, ready)
        results = {(r["kind"], r["id"]) for r in CONFIRMED if r["kind"] in ("entry", "task")}
        history = [r["value"] for r in CONFIRMED if r["kind"] == "action_history"]
        self.assertCountEqual(
            [(h["operationId"], h["targetKind"], h["targetId"], h["effect"]) for h in history],
            [(command["operationId"], kind, key, "create") for kind, key in results],
        )
        schema = validator("Change")
        for row in CONFIRMED:
            if row["kind"] != "draft_use":
                continue
            schema.validate(row)
            value = row["value"]
            self.assertEqual(value["operationId"], command["operationId"])
            self.assertEqual(value["approvedVersion"], approved.pop(value["itemId"]))
            results.remove((value["resultKind"], value["resultId"]))
            self.assertFalse(schema.is_valid({**row, "value": {**value, "resultKind": "posting"}}))
            for field in ("approvedVersion", "resultId", "operationId"):
                broken = value.copy()
                del broken[field]
                self.assertFalse(schema.is_valid({**row, "value": broken}))
        self.assertFalse(approved)
        self.assertFalse(results)
