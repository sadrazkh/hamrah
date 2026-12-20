"""Check the planning overlay against its English index and remaining effort."""
from collections import Counter
from graphlib import TopologicalSorter
import json
from pathlib import Path
import re
import unittest


class PhasePlan(unittest.TestCase):
    def test_planner_graph(self):
        docs = Path(__file__).resolve().parents[2] / "docs"
        page = (docs / "68-phases.html").read_text(encoding="utf-8")
        rows = json.loads(page.split('id="backlog">', 1)[1].split('</script>', 1)[0])
        summary = (docs / "67-phase-planning.md").read_text(encoding="utf-8")
        matrix = [line.strip('|').strip().split(' | ') for line in summary.splitlines()
                  if re.match(r'^\| [A-Z]\d+ \|', line)]
        self.assertEqual(len(matrix), len(rows))
        ids = {row["id"] for row in rows}
        self.assertEqual(len(rows), len(ids))
        totals = Counter()
        for row, fields in zip(rows, matrix):
            self.assertEqual([fields[0], fields[1], *fields[3:]],
                             [row["id"], row["title"], str(row["priority"]), str(row["difficulty"]),
                              str(row["points"]), ", ".join(row["requires"]) or "—"])
            self.assertLessEqual(set(row["requires"]), ids)
            self.assertIn(row["difficulty"], range(1, 6))
            self.assertIn(row["priority"], range(4))
            self.assertTrue(row["titleFa"] and row["doneFa"])
            totals[row["group"]] += row["points"]
        order = TopologicalSorter({r["id"]: r["requires"] for r in rows}).static_order()
        self.assertEqual(set(order), ids)
        report = (docs / "45-progress.md").read_text(encoding="utf-8")
        credits = dict(re.findall(r"^\| ([A-Z]\d) \| ([\d.]+) \|", report, re.M))
        self.assertLessEqual(credits.keys(), ids)
        original = {"QA": 4, "REC": 6, "AUTH": 2, "PLAN": 7, "AI": 3,
                    "VOICE": 4, "SMS": 3, "TG": 8, "FIN": 5, "EXTRA": 5}
        for row in rows:
            self.assertGreaterEqual(row["points"], 0)
            original[row["group"]] -= float(credits.get(row["id"], 0))
        self.assertEqual(totals, original)
        remaining = sum(totals.values())
        self.assertIn(f"{100-remaining}% delivered and {remaining}% outstanding", report)
        self.assertIn(f"width:{100-remaining}%", page)
