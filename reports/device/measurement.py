"""Prepare and validate the low-memory Android measurement sheet."""

import argparse
import csv
import json
import math
import statistics
import sys
from collections import Counter


FIELDS = ("phase", "attempt", "locale", "status", "elapsed_ms")
TRIALS = {
    **{("cold_launch", str(i)): "" for i in range(1, 21)},
    **{("offline_command", str(i)): "fa-IR" if i % 2 else "en" for i in range(1, 51)},
}
STATUSES = ("ok", "failed", "crash")


def template():
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(FIELDS)
    for (phase, attempt), locale in TRIALS.items():
        writer.writerow((phase, attempt, locale, "", ""))


def validate(source):
    reader = csv.DictReader(source)
    if reader.fieldnames != list(FIELDS):
        raise ValueError("Unexpected columns. Use the template.")
    seen = set()
    phases = {}
    for row in reader:
        key = (row["phase"], row["attempt"])
        if None in row or key not in TRIALS or key in seen or row["locale"] != TRIALS[key]:
            raise ValueError(f"Invalid or repeated trial at row {reader.line_num}.")
        status = row["status"]
        if status not in STATUSES:
            raise ValueError(f"Missing or invalid result at row {reader.line_num}.")
        times, counts = phases.setdefault((key[0], row["locale"]), ([], Counter()))
        counts[status] += 1
        if status == "ok":
            elapsed = float(row["elapsed_ms"] or "nan")
            if not math.isfinite(elapsed) or elapsed <= 0:
                raise ValueError(f"Invalid elapsed time at row {reader.line_num}.")
            times.append(elapsed)
        elif row["elapsed_ms"] != "":
            raise ValueError(f"Leave elapsed time blank for failure or crash at row {reader.line_num}.")
        seen.add(key)
    if TRIALS.keys() != seen:
        raise ValueError(f"Missing {len(TRIALS.keys() - seen)} trials.")
    return [{
        "phase": phase,
        "locale": locale,
        **{status: counts[status] for status in STATUSES},
        "median_ms": statistics.median(times) if times else None,
        "p95_ms": sorted(times)[math.ceil(len(times) * .95) - 1] if times else None,
    } for (phase, locale), (times, counts) in sorted(phases.items())]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("sheet", type=argparse.FileType("r", encoding="utf-8-sig"), nargs="?")
    args = cli.parse_args()
    if args.sheet is None:
        template()
    else:
        with args.sheet:
            try:
                print(json.dumps(validate(args.sheet), indent=2))
            except ValueError as exc:
                cli.error(str(exc))
