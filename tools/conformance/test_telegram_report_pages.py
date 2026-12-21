"""Render bounded synthetic Today pages with no network or private records."""
from datetime import datetime
import json
from pathlib import Path
import unittest
from zoneinfo import ZoneInfo


FIXTURE = Path(__file__).resolve().parents[2] / "tests/fixtures/telegram_report_pages.json"
COPY = {
    "en": ("Today", "Expenses", "Open tasks", "Payments due",
           "Nothing is scheduled today.", "toman"),
    "fa-IR": ("امروز", "هزینه‌ها", "کارهای باز", "پرداخت‌های سررسیدشده",
              "برای امروز کاری برنامه‌ریزی نشده است.", "تومان"),
}
TASK_CAP = 8
DUE_CAP = 6


def toman(rial, unit):
    whole, tenths = divmod(abs(rial), 10)
    fraction = f".{tenths}" if tenths else ""
    sign = "-" if rial < 0 else ""
    return f"{sign}{whole:,}{fraction} {unit}"


def render(fixture, case):
    locale = case["locale"]
    today, expenses, open_tasks, due_label, empty, currency = COPY[locale]
    day = datetime.fromisoformat(case["instant"]).astimezone(ZoneInfo(fixture["zone"])).date().isoformat()
    eligible = [row for row in fixture["rows"]
                if row["kind"] in {"task", "due"} and row["day"] == day and row["state"] == "open"]
    tasks = sorted((row for row in eligible if row["kind"] == "task"),
                   key=lambda row: (row.get("time", "99:99"), row["id"]))
    dues = sorted((row for row in eligible if row["kind"] == "due"), key=lambda row: row["id"])
    total = sum(int(row["expenseIrr"]) for row in fixture["sealedExpenseMovements"]
                if row["businessDate"] == day)
    summary = [f"{today} {day}", f"{expenses} {toman(total, currency)}",
               f"{open_tasks} {len(tasks)}", f"{due_label} {len(dues)}"]
    pages = []
    count = max(1, (len(tasks) + TASK_CAP - 1) // TASK_CAP, (len(dues) + DUE_CAP - 1) // DUE_CAP)
    for index in range(count):
        task_page = tasks[index * TASK_CAP:(index + 1) * TASK_CAP]
        due_page = dues[index * DUE_CAP:(index + 1) * DUE_CAP]
        lines = []
        for row in task_page:
            time = row["time"] + " " if "time" in row else ""
            lines.append(f'• {time}{row["title"][locale][:100]}')
        for row in due_page:
            lines.append(f'• {row["title"][locale][:100]} · {toman(int(row["amountIrr"]), currency)}')
        # IDs help the test compare page boundaries and never appear in display text.
        pages.append({
            "tasks": [row["id"] for row in task_page],
            "dues": [row["id"] for row in due_page],
            "lines": lines or [empty],
        })
    return {"day": day, "summary": summary, "pages": pages}


class TelegramReportPagesTests(unittest.TestCase):
    def setUp(self):
        self.fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))

    def test_calendar_boundary_and_pages(self):
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                actual = render(self.fixture, case)
                self.assertEqual(actual, case["expected"])
                for key, limit in (("tasks", TASK_CAP), ("dues", DUE_CAP)):
                    ids = [row_id for page in actual["pages"] for row_id in page[key]]
                    self.assertEqual(len(ids), len(set(ids)))
                    self.assertTrue(all(len(page[key]) <= limit for page in actual["pages"]))

    def test_display_omits_private_fields_and_money_details(self):
        for case in self.fixture["cases"]:
            with self.subTest(case=case["id"]):
                actual = render(self.fixture, case)
                output = "\n".join(actual["summary"] +
                                   [line for page in actual["pages"] for line in page["lines"]])
                for hidden in ("PRIVATE-SENTINEL", "occurrence-", "due-", "entry-", "journal-"):
                    self.assertNotIn(hidden, output)
                if case["id"].endswith("-at-midnight"):
                    self.assertEqual(output.count("13,750.1"), 1)
                    self.assertNotIn("12,500", output)
