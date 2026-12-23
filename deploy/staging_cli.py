"""Prepare a blank staging worksheet or check one against a known revision."""

import json
import re
import sys
from pathlib import Path

from staging_report import ACTIONS, CHANNELS, EXPECTED, validate


MAX_REPORT_BYTES = 4096


def main(args):
    if args == ["template"]:
        report = dict.fromkeys(EXPECTED)
        report.update(commit=None, readiness=None, channels={
            channel: dict.fromkeys(ACTIONS) for channel in CHANNELS
        })
        print(json.dumps(report, indent=2, sort_keys=True))
        return 0

    if len(args) != 3 or args[0] != "check":
        print("Usage: staging_cli.py template | check FILE EXPECTED_REVISION", file=sys.stderr)
        return 2

    _, filename, revision = args
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        print("Invalid expected revision.", file=sys.stderr)
        return 2

    try:
        path = Path(filename)
        if not path.is_file():
            raise ValueError("Report must be a file")
        with path.open("rb") as stream:
            raw = stream.read(MAX_REPORT_BYTES + 1)
        if len(raw) > MAX_REPORT_BYTES:
            raise ValueError("Report too large")
        report = raw.decode("utf-8")
        if not validate(report):
            raise ValueError("Report failed validation")
    except (OSError, ValueError):
        print("Invalid staging report.", file=sys.stderr)
        return 1

    if json.loads(report)["commit"] != revision:
        print("Staging revision mismatch.", file=sys.stderr)
        return 1

    print("Staging report checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
