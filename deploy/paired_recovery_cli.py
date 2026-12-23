"""Offline operator worksheet for a quiescent, synthetic R3.4 restore trial."""

import json
from pathlib import Path
import re
import sys

from paired_recovery_report import fields, validate
from staging_report import unique_object


LIMIT = 16_384
CLIENTS = ("android", "web")
RECEIPTS = {"missing", "accepted", "rejected", "conflict"}


def blank(client):
    return {
        "revisionBefore": None, "revisionAfter": None,
        "revokedAccess": None, "unconfirmedImportAdvanced": None,
        "trace": {
            "client": client,
            "scope": {"account": None, "workspace": None},
            "payment": {"operation": None, "entry": None, "amountIrr": None,
                        "initialResponse": None, "receipt": None},
            "restore": {"fromEpoch": None, "toEpoch": None, "snapshotComplete": None},
            "offlineEdit": {"operation": None, "epoch": None, "receipt": None, "state": None,
                            "reviewRequired": None, "replays": None},
            "staleSession": None,
            "guestBackup": {"beforeCursor": None, "afterCursor": None},
            "ledger": {"openingIrr": None, "finalIrr": None,
                       "effects": [{"operation": None, "entry": None, "amountIrr": None}]},
        },
    }


def alias(value, kind):
    return re.fullmatch(kind + r"-[1-9][0-9]{0,2}", value) is not None


def redacted(trace):
    # validate() already checks all nested types and rejects additional fields.
    payment, edit = trace["payment"], trace["offlineEdit"]
    backup, restore = trace["guestBackup"], trace["restore"]
    return (
        alias(trace["scope"]["account"], "owner") and alias(trace["scope"]["workspace"], "space")
        and alias(payment["operation"], "op") and alias(payment["entry"], "entry")
        and payment["initialResponse"] in {"lost", "received"}
        and payment["receipt"] in RECEIPTS
        and alias(restore["fromEpoch"], "epoch") and alias(restore["toEpoch"], "epoch")
        and alias(edit["operation"], "op") and alias(edit["epoch"], "epoch")
        and edit["receipt"] in RECEIPTS and edit["state"] in {"pending", "cleared", "applied"}
        and edit["replays"] >= 0 and trace["staleSession"] in {"rejected", "accepted"}
        and alias(backup["beforeCursor"], "cursor") and alias(backup["afterCursor"], "cursor")
        and all(alias(effect["operation"], "op") and alias(effect["entry"], "entry")
                for effect in trace["ledger"]["effects"])
    )


def check(reports):
    for report in reports:
        if not (fields(report, revisionBefore=int, revisionAfter=int,
                       revokedAccess=str, unconfirmedImportAdvanced=bool, trace=dict)
                and report["revokedAccess"] in {"denied", "allowed"}
                and min(report["revisionBefore"], report["revisionAfter"]) >= 0):
            raise ValueError
    traces = [report["trace"] for report in reports]
    findings = set(validate(traces))
    if {"pair-incomplete", "evidence-incomplete"} & findings or not all(map(redacted, traces)):
        raise ValueError
    if any(report["revokedAccess"] != "denied" for report in reports):
        findings.add("revoked-access")
    if any(report["unconfirmedImportAdvanced"] for report in reports):
        findings.add("guest-import")
    # Only compare the same restored generation after both replicas have caught up.
    if len({report["revisionAfter"] for report in reports}) != 1:
        findings.add("revision-mismatch")
    return sorted(findings)


def read(filename):
    path = Path(filename)
    if not path.is_file():
        raise ValueError
    with path.open("rb") as stream:
        data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError
    return json.loads(data.decode("utf-8-sig"), object_pairs_hook=unique_object)


def main(argv):
    if len(argv) == 2 and argv[0] == "template" and argv[1] in CLIENTS:
        print(json.dumps(blank(argv[1]), indent=2))
        return 0
    if len(argv) != 3 or argv[0] != "check":
        print("Expected template android|web or check FILE FILE.", file=sys.stderr)
        return 2
    try:
        findings = check([read(path) for path in argv[1:]])
    except (OSError, ValueError, RecursionError):
        print("Invalid or unredacted worksheet pair.", file=sys.stderr)
        return 2
    print(json.dumps({"findings": findings, "operatorReviewRequired": True}))
    return int(bool(findings))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
