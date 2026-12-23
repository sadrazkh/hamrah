"""Offline regression checks for installed-client reminder observations."""

import argparse
import csv
from datetime import datetime
import json
import re
import sys


FIELDS = ("gate", "client", "locale", "scope", "scenario", "expected",
          "scheduled_utc", "observed_utc", "result", "private_detail", "duplicate",
          "before", "after_open", "confirmed", "after_sync")


def cases(gate, client):
    android = client == "android"
    if gate == "D1.3":
        # A visible in-app prompt is not a background notification.
        normal = "generic" if android else "foreground"
        for scenario in ("baseline", "idle_return", "restart_return", "moved_new"):
            yield "connected", scenario, normal
        for scenario in ("moved_old", "completed", "logout", "expired", "date_only"):
            yield "connected", scenario, "silent"
        if android:
            for scenario in ("permission_denied", "permission_revoked", "opt_out"):
                yield "connected", scenario, "silent"
            yield "connected", "locked", "generic"
        else:
            yield "connected", "two_tabs", "foreground"
            yield "connected", "locked", "silent"
            yield "connected", "closed", "silent"
        return
    for scope in ("guest", "connected"):
        if android and scope == "guest":
            # Guest Android supports manual review only.
            yield scope, "manual_review", "manual"
        else:
            for scenario in ("cold", "resumed", "offline_return", "restricted"):
                yield scope, scenario, "generic"
            yield scope, "revoked", "silent"
            yield scope, "locked", "generic" if android else "silent"
            if not android:
                yield scope, "permission_fallback", "foreground"
                yield scope, "closed", "best_effort"
        yield scope, "paid", "silent"
        yield scope, "cancelled", "silent"


def matrix(gate, client):
    return [(gate, client, locale, *case) for locale in ("fa-IR", "en")
            for case in cases(gate, client)]


def template(gate, client, output):
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(FIELDS)
    for case in matrix(gate, client):
        writer.writerow((*case, *([""] * (len(FIELDS) - len(case)))))


def instant(text):
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", text):
        raise ValueError("UTC timestamp required")
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ")


def count(text):
    if not re.fullmatch(r"0|[1-9][0-9]{0,8}", text):
        raise ValueError("nonnegative ledger count required")
    return int(text)


def assess(row):
    gate, client, locale, scope, scenario, expected = row[:6]
    scheduled, observed, result, detail, duplicate, before, opened, confirmed, synced = row[6:]
    report = {"locale": locale, "scope": scope, "scenario": scenario, "result": result, "issues": []}
    issues = report["issues"]
    if result in ("crash", "not_run"):
        if any((scheduled, observed, detail, duplicate, before, opened, confirmed, synced)):
            raise ValueError("leave measurements empty on incomplete attempts")
        issues.append(result)
        return report
    if result not in ("generic", "foreground", "manual", "silent", "missed"):
        raise ValueError("unknown result")
    if detail not in ("yes", "no") or duplicate not in ("yes", "no"):
        raise ValueError("record both privacy and duplicate checks")
    if detail == "yes":
        issues.append("private_content")
    if duplicate == "yes":
        issues.append("duplicate")
    if result != expected and not (expected == "best_effort" and result == "generic"):
        issues.append("delivery")
    if result in ("silent", "missed") and (observed or duplicate == "yes"):
        raise ValueError("absent delivery cannot carry a timestamp or a repeat")
    if scenario == "manual_review":
        if observed or scheduled:
            raise ValueError("manual review has no trigger")
    else:
        trigger = instant(scheduled)
        if result not in ("silent", "missed"):
            delay = int((instant(observed) - trigger).total_seconds())
            report["delay_seconds"] = delay
            if delay < 0:
                issues.append("early")
            if gate == "D1.3" and client == "android":
                outside = delay > 1800
            else:
                outside = delay >= 900 and (gate == "D1.3" or result == "generic")
            if outside:
                issues.append("outside_window")
    if gate == "D1.3":
        if any((before, opened, confirmed, synced)):
            raise ValueError("leave payment fields blank for task reminders")
    else:
        if confirmed not in ("yes", "no"):
            raise ValueError("record whether payment was explicitly confirmed")
        initial = count(before)
        if count(opened) != initial:
            issues.append("write_before_confirmation")
        if count(synced) != initial + int(confirmed == "yes"):
            issues.append("ledger_delta")
        if confirmed == "yes" and (scenario in ("paid", "cancelled") or result in ("missed", "silent")):
            issues.append("unexpected_confirmation")
    return report


def validate(gate, client, source):
    rows = csv.reader(source, strict=True)
    if tuple(next(rows, ())) != FIELDS:
        raise ValueError("use the generated header")
    remaining = set(matrix(gate, client))
    observations = []
    payments = set()
    for row in rows:
        case = tuple(row[:6])
        if len(row) != len(FIELDS) or case not in remaining:
            raise ValueError(f"unknown or duplicate observation on line {rows.line_num}")
        remaining.remove(case)
        try:
            record = assess(row)
        except ValueError:
            raise ValueError(f"invalid measurements on line {rows.line_num}") from None
        observations.append(record)
        if gate == "F1.4" and not record["issues"] and row[-2] == "yes":
            if record["result"] in ("generic", "manual"):
                payments.add(record["scope"])
    if remaining:
        raise ValueError(f"{len(remaining)} missing observations")
    required = {"guest", "connected"} if gate == "F1.4" else set()
    flagged = sum(bool(o["issues"]) for o in observations)
    return {"gate": gate, "client": client, "observations": observations,
            "flagged_rows": flagged, "missing_payment_checks": sorted(required - payments),
            "hardware_review_required": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gate", choices=("D1.3", "F1.4"))
    parser.add_argument("client", choices=("android", "pwa"))
    parser.add_argument("sheet", nargs="?")
    args = parser.parse_args()
    if not args.sheet:
        template(args.gate, args.client, sys.stdout)
        return 0
    try:
        with open(args.sheet, encoding="utf-8-sig", newline="") as stream:
            report = validate(args.gate, args.client, stream)
    except (UnicodeError, csv.Error, OSError):
        print("Cannot read the CSV. Check file access and UTF-8 encoding.", file=sys.stderr)
        return 2
    except ValueError as exc:
        print(exc, file=sys.stderr)
        print("Invalid worksheet. Check the columns, measurements and required rows.", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2))
    return int(bool(report["flagged_rows"] or report["missing_payment_checks"]))


if __name__ == "__main__":
    sys.exit(main())
