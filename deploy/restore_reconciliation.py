"""Compare two synthetic recovery journals without emitting their identifiers."""
from dataclasses import dataclass

from restore_evidence import TARGETS, assess


@dataclass(frozen=True)
class Entry:
    principal: str
    operation: str
    phase: str
    outcome: str = ""


def _index(entries):
    phases = {}
    for entry in entries:
        if not isinstance(entry, Entry) or any(
            not isinstance(value, str) or not value.strip()
            for value in (entry.principal, entry.operation)
        ):
            raise ValueError
        operation = phases.setdefault(entry.operation, {})
        if entry.phase == "prepare":
            if entry.outcome != "":
                raise ValueError
        elif entry.phase == "outcome":
            if (not isinstance(entry.outcome, str) or not entry.outcome.strip()
                    or "prepare" not in operation
                    or entry.principal != operation["prepare"].principal):
                raise ValueError
        else:
            raise ValueError
        if operation.setdefault(entry.phase, entry) != entry:
            raise ValueError
    if any("outcome" not in operation for operation in phases.values()):
        raise ValueError
    return phases


def reconcile(reports, expected, applied):
    """Return stable diagnostic codes. Counts refer to distinct completed operations."""
    try:
        assessment = assess(reports)
    except (ValueError, TypeError):
        return ("invalid_reports",)
    findings = set()
    paired = all(isinstance(group, dict) and set(group) == set(TARGETS)
                 for group in (expected, applied))
    if not paired:
        findings.add("invalid_targets")
    counts = {report["kind"]: report for report in reports}
    for result in assessment.targets:
        kind = result.kind
        codes = set(result.blockers)
        if not result.rto_met:
            codes.add("rto")
        if not result.rpo_met:
            codes.add("rpo")
        if result.archive_alert:
            codes.add("archive_breach" if result.archive_breach else "archive_alert")
        if paired:
            try:
                planned = _index(expected[kind])
                actual = _index(applied[kind])
                if planned != actual:
                    codes.add("identity")
                if (len(planned) != counts[kind]["reconciliation_expected"]
                        or len(actual) != counts[kind]["reconciliation_applied"]):
                    codes.add("count")
            except (TypeError, ValueError):
                codes.add("invalid_sequence")
        findings.update(f"{kind}.{code}" for code in codes)
    return tuple(sorted(findings))
