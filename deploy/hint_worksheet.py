"""Prepare a redacted I2.3 worksheet or summarize it offline. No transport or credential input."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys

from hint_load_report import ClientFinal, HintSample, Revision, summarize
from staging_report import unique_object


MAX_BYTES = 8 * 1024 * 1024
PHASES = ("fanout", "disconnect", "rolling_restart", "revocation")


def blank_instance():
    return {
        "authorized_clients": None, "revoked_clients": None,
        "peak_cpu_percent": None, "peak_rss_mib": None, "peak_db_connections": None,
        "max_retries_per_client": None, "events": [], "finals": [],
    }


def worksheet():
    return {
        "duration_seconds": None, "committed_changes": None, "retry_limit_per_client": None,
        "instances": [blank_instance(), blank_instance()],
    }


def require(condition):
    if not condition:
        raise ValueError("Invalid observation")


def integer(value, minimum=0):
    require(type(value) is int and minimum <= value <= 2**63 - 1)
    return value


def position(pair):
    require(isinstance(pair, list) and len(pair) == 2)
    return Revision(str(integer(pair[0], 1)), integer(pair[1]))


def report(source):
    data = json.loads(source, object_pairs_hook=unique_object)
    require(isinstance(data, dict) and data.keys() == worksheet().keys())
    result = {key: integer(value, 1) for key, value in data.items() if key != "instances"}
    instances = data["instances"]
    require(isinstance(instances, list) and len(instances) >= 2)
    resources, samples, finals = {}, [], []
    coverage, issues = set(), set()
    for index, row in enumerate(instances, 1):
        instance = f"instance-{index}"
        require(isinstance(row, dict) and row.keys() == blank_instance().keys())
        metrics = {k: integer(v) for k, v in row.items() if k not in ("events", "finals")}
        resources[instance] = metrics
        require(metrics["authorized_clients"] and metrics["peak_rss_mib"])
        if metrics["max_retries_per_client"] > result["retry_limit_per_client"]:
            issues.add("retry_limit_exceeded")
        require(isinstance(row["finals"], list) and len(row["finals"]) == metrics["authorized_clients"])
        for entry in row["finals"]:
            require(isinstance(entry, dict) and entry.keys() == {"client", "expected", "observed"})
            client = integer(entry["client"], 1)
            require(client <= metrics["authorized_clients"])
            observed = None if entry["observed"] is None else position(entry["observed"])
            finals.append(ClientFinal(instance, str(client), position(entry["expected"]), observed))
        require(isinstance(row["events"], list) and row["events"])
        for event in row["events"]:
            require(isinstance(event, dict) and event.keys() == {"phase", "kind", "delay_ms", "revoked"})
            phase, kind, revoked = event["phase"], event["kind"], event["revoked"]
            require(phase in PHASES and type(revoked) is bool and type(kind) is str)
            require(not revoked or (phase == "revocation" and metrics["revoked_clients"] > 0))
            coverage.add((phase, kind, revoked))
            delay = integer(event["delay_ms"]) if kind == "delivered" else event["delay_ms"]
            samples.append(HintSample(instance, kind, delay, revoked))

    summary = summarize(samples, finals)
    issues.update(summary.findings)
    for phase, kind, revoked in (("fanout", "delivered", False), ("disconnect", "dropped", False),
                                 ("rolling_restart", "reconnect", False), ("revocation", "dropped", True)):
        if (phase, kind, revoked) not in coverage:
            issues.add("incomplete_" + phase)
    for row in summary.by_instance.values():
        if row.missing:
            issues.add("missing_final")
        if not row.delivered:
            issues.add("no_latency")
    result["by_instance"] = {key: {**resources[key], **asdict(value)} for key, value in summary.by_instance.items()}
    result["findings"] = sorted(issues)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--template", action="store_true")
    group.add_argument("--report", type=Path)
    args = parser.parse_args(argv)
    if args.template:
        print(json.dumps(worksheet(), indent=2))
        return 0
    try:
        with args.report.open("rb") as stream:
            raw = stream.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES)
        summary = report(raw.decode("utf-8-sig"))
    except (ValueError, OSError, RecursionError, OverflowError):
        print("Invalid hint worksheet. Check the redacted format and required counts.", file=sys.stderr)
        return 2
    print(json.dumps(summary, indent=2))
    return int(bool(summary["findings"]))


if __name__ == "__main__":
    raise SystemExit(main())
