"""Evaluate synthetic PostgreSQL restore evidence in memory."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta


TARGETS = ("oldest", "recent")
CLOCK_FIELDS = ("target_at", "recovered_through", "started_at", "finished_at")
COUNT_FIELDS = (
    "archive_lag_seconds", "reconciliation_expected", "reconciliation_applied",
    "debit_total_irr", "credit_total_irr",
)
CHECK_FIELDS = ("chain_verified", "epoch_rotated", "stale_tickets_invalidated")
REQUIRED_FIELDS = {"kind", *CLOCK_FIELDS, *COUNT_FIELDS, *CHECK_FIELDS}
UTC = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:Z|\+00:00)")


@dataclass(frozen=True)
class TargetResult:
    kind: str
    elapsed_seconds: int
    loss_seconds: int
    rto_met: bool
    rpo_met: bool
    archive_alert: bool
    archive_breach: bool
    blockers: tuple[str, ...]


@dataclass(frozen=True)
class SimulationResult:
    targets: tuple[TargetResult, TargetResult]
    simulation_passed: bool


def _utc(value):
    if not isinstance(value, str) or not UTC.fullmatch(value):
        raise ValueError("Expected whole-second UTC timestamps.")
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("Invalid UTC date or time.") from None


def _validate_target(report):
    if not isinstance(report, Mapping) or not REQUIRED_FIELDS <= report.keys() or (
        report.keys() - REQUIRED_FIELDS - {"journal_verified"}
    ):
        raise ValueError("Unexpected restore evidence fields.")
    if report["kind"] not in TARGETS:
        raise ValueError("Expected the oldest or recent target.")
    if any(type(report[field]) is not int or report[field] < 0 for field in COUNT_FIELDS):
        raise ValueError("Expected nonnegative integer counts and totals.")
    if any(type(report[field]) is not bool for field in CHECK_FIELDS) or (
        "journal_verified" in report and type(report["journal_verified"]) is not bool
    ):
        raise ValueError("Expected verification flags.")
    return tuple(_utc(report[field]) for field in CLOCK_FIELDS)


def _assess_target(report, clocks):
    target, recovered, started, finished = clocks
    if not recovered <= target <= started <= finished:
        raise ValueError("Invalid recovery interval.")

    elapsed = (finished - started) // timedelta(seconds=1)
    loss = (target - recovered) // timedelta(seconds=1)
    archive_lag = report["archive_lag_seconds"]
    checks = {
        "chain": report["chain_verified"],
        "journal": report.get("journal_verified", False),
        "reconciliation": report["reconciliation_expected"] == report["reconciliation_applied"],
        "ledger": report["debit_total_irr"] == report["credit_total_irr"],
        "epoch": report["epoch_rotated"],
        "invalidation": report["stale_tickets_invalidated"],
    }
    return TargetResult(
        kind=report["kind"],
        elapsed_seconds=elapsed,
        loss_seconds=loss,
        rto_met=elapsed <= 14_400,
        rpo_met=loss <= 900,
        archive_alert=archive_lag >= 600,
        archive_breach=archive_lag >= 900,
        blockers=tuple(check for check, verified in checks.items() if not verified),
    )


def assess(reports: Sequence[Mapping]) -> SimulationResult:
    """Check isolated synthetic samples. No result authorizes reopening."""
    if len(reports) != 2:
        raise ValueError("Both restore targets are required exactly once.")
    verified = {}
    for report in reports:
        clocks = _validate_target(report)
        kind = report["kind"]
        if kind in verified:
            raise ValueError("Both restore targets are required exactly once.")
        verified[kind] = (report, clocks)

    oldest, old_clocks = verified["oldest"]
    recent, new_clocks = verified["recent"]
    if old_clocks[0] >= new_clocks[0]:
        raise ValueError("The oldest target must precede the recent one.")
    results = (_assess_target(oldest, old_clocks), _assess_target(recent, new_clocks))
    passed = all(x.rto_met and x.rpo_met and not x.archive_alert and not x.blockers for x in results)
    return SimulationResult(results, passed)
