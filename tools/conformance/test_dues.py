from datetime import date, timedelta
import json
from pathlib import Path
import unittest

from test_contracts import validator
from test_ledger import command, uid

FIXTURE = json.loads((Path(__file__).resolve().parents[2] / "tests/fixtures/monthly-dues.json").read_bytes())
# Independent of every client: the published new year table alone gives all Persian month lengths.
NOWRUZ = {FIXTURE["nowruzFrom"] + i: date.fromisoformat(day) for i, day in enumerate(FIXTURE["nowruz"])}


def persian(day):
    day = date.fromisoformat(day)
    year = day.year - 621 if day >= NOWRUZ[day.year - 621] else day.year - 622
    index = (day - NOWRUZ[year]).days
    month, number = divmod(index, 31) if index < 186 else divmod(index - 6, 30)
    return f"{year}-{month + 1:02}-{number + 1:02}"


class DuesContract(unittest.TestCase):
    def test_calendar_fixture_and_optional_field(self):
        check = validator("Command")
        years = list(NOWRUZ.values())
        self.assertEqual({365, 366}, {(b - a).days for a, b in zip(years, years[1:])})
        for case in FIXTURE["cases"]:
            with self.subTest(case=case["name"]):
                self.assertEqual(case["first"], case["days"][0])
                self.assertEqual(sorted(set(case["days"])), case["days"])
                if "persian" in case:
                    self.assertEqual(case["persian"], [persian(day) for day in case["days"]])
                plan = dict(kind="rent", title="Home", amount="100", currency="IRR", first=case["first"],
                            count=str(len(case["days"])), missing=case["missing"])
                if "calendar" in case:
                    plan["calendar"] = case["calendar"]
                check.validate(command("ScheduleDues", plan))
        self.assertFalse(check.is_valid(command("ScheduleDues", dict(plan, calendar="islamic"))))
        item = validator("ImportDuePlan")
        for row in FIXTURE["imports"]:
            item.validate(command("ImportDuePlan", row["payload"]))
            self.assertFalse(item.is_valid(command("ImportDuePlan", dict(row["payload"], calendar="gregorian"))))

    def test_schedule_and_settlement(self):
        check = validator("Command")
        plan = dict(kind="check", title="Example", amount="100", currency="IRR",
                    first="2028-02-29", count="1", missing="last")
        check.validate(command("ScheduleDues", plan))
        self.assertFalse(check.is_valid(command("ScheduleDues", dict(plan, count="2"))))
        check.validate(command("CancelDue", {}, "1"))
        payment = dict(accountId=uid(3), categoryId=uid(4), amount="100",
                       currency="IRR", occurredAt="2028-01-03T11:00:00Z", timeZone="Asia/Tehran")
        check.validate(command("SettleDue", payment, "1"))
        self.assertFalse(check.is_valid(command("SettleDue", payment)))
        self.assertFalse(check.is_valid(command("SettleDue", dict(payment, amount="0"), "1")))
