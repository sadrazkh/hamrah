"""Merge sanitized payloads and cold-launch attempts into a validated worksheet."""

import argparse
import csv
import io
import re
import sys
from pathlib import Path

from measurement import FIELDS, TRIALS, validate


ELAPSED = re.compile(r"[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")


def _payloads(lines, phase):
    for line_number, line in enumerate(lines, start=1):
        row = tuple(line.rstrip("\r\n").split(","))
        if len(row) != len(FIELDS) or row[0] != phase or any(
            '"' in field or "\r" in field or "\n" in field for field in row
        ):
            raise ValueError(f"Expected a five-column {phase} payload at input row {line_number}.")
        if row[3] == "ok" and not ELAPSED.fullmatch(row[4]):
            raise ValueError(f"Invalid elapsed time in {phase} input row {line_number}.")
        yield row


def merge_measurements(command_payloads, cold_launch_attempts):
    """Return one complete worksheet from two iterables of headerless payload lines."""
    order = {key: position for position, key in enumerate(TRIALS)}
    rows = [*_payloads(cold_launch_attempts, "cold_launch"),
            *_payloads(command_payloads, "offline_command")]
    rows.sort(key=lambda row: order.get(row[:2], len(order)))
    sheet = io.StringIO()
    writer = csv.writer(sheet, lineterminator="\n")
    writer.writerow(FIELDS)
    writer.writerows(rows)
    sheet.seek(0)
    validate(sheet)
    return sheet.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commands", required=True, type=Path, help="Headerless command payloads from one run")
    parser.add_argument("--launches", required=True, type=Path, help="Headerless cold-launch payloads")
    args = parser.parse_args()
    try:
        with args.commands.open(encoding="utf-8-sig") as command_source:
            with args.launches.open(encoding="utf-8-sig") as launch_source:
                worksheet = merge_measurements(command_source, launch_source)
    except (OSError, UnicodeError):
        parser.error("Cannot read both UTF-8 inputs.")
    except ValueError as exc:
        parser.error(str(exc))
    sys.stdout.write(worksheet)


if __name__ == "__main__":
    main()
