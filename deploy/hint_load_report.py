"""Summarize synthetic hint observations without transport or deployment access."""

from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from math import isfinite
from typing import Literal


@dataclass(frozen=True)
class Revision:
    epoch: str
    number: int


@dataclass(frozen=True)
class HintSample:
    instance: str
    kind: Literal["delivered", "dropped", "duplicate", "reconnect"]
    delay_ms: float | None = None
    revoked: bool = False


@dataclass(frozen=True)
class ClientFinal:
    instance: str
    client: str
    expected: Revision
    observed: Revision | None


@dataclass(frozen=True)
class InstanceReport:
    delivered: int
    dropped: int
    duplicates: int
    reconnects: int
    p95_ms: float | None
    converged: int
    divergent: int
    missing: int
    revoked_deliveries: int


@dataclass(frozen=True)
class HintReport:
    by_instance: dict[str, InstanceReport]
    findings: tuple[str, ...]


def _p95(delays: list[float]) -> float | None:
    if not delays:
        return None
    rank = (95 * len(delays) + 99) // 100
    return sorted(delays)[rank - 1]


def summarize(samples: Iterable[HintSample], finals: Iterable[ClientFinal]) -> HintReport:
    """Count events and compare each synthetic client's final replica position.

    Input samples classify first deliveries separately from duplicate deliveries.
    Only first deliveries contribute latency. Caller supplies expected revisions
    from the scenario rather than inferring them from delivered hints.
    """
    delays: dict[str, list[float]] = defaultdict(list)
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for sample in samples:
        if not sample.instance or sample.kind not in {"delivered", "dropped", "duplicate", "reconnect"}:
            raise ValueError("Invalid sample instance or event kind")
        if sample.kind == "delivered":
            if sample.delay_ms is None or not isfinite(sample.delay_ms) or sample.delay_ms < 0:
                raise ValueError("First delivery requires a finite nonnegative delay")
            delays[sample.instance].append(sample.delay_ms)
        elif sample.delay_ms is not None:
            raise ValueError("Only first deliveries carry latency")
        counts[sample.instance][sample.kind] += 1
        if sample.revoked and sample.kind in {"delivered", "duplicate"}:
            counts[sample.instance]["revoked"] += 1

    seen: set[tuple[str, str]] = set()
    for final in finals:
        key = (final.instance, final.client)
        if not all(key) or key in seen:
            raise ValueError("Each instance and client needs one final observation")
        seen.add(key)
        if final.observed is None:
            outcome = "missing"
        elif final.observed == final.expected:
            outcome = "converged"
        else:
            outcome = "divergent"
        counts[final.instance][outcome] += 1

    by_instance = {
        instance: InstanceReport(
            delivered=count["delivered"],
            dropped=count["dropped"],
            duplicates=count["duplicate"],
            reconnects=count["reconnect"],
            p95_ms=_p95(delays[instance]),
            converged=count["converged"],
            divergent=count["divergent"],
            missing=count["missing"],
            revoked_deliveries=count["revoked"],
        )
        for instance, count in sorted(counts.items())
    }

    findings = []
    if any(row.divergent for row in by_instance.values()):
        findings.append("client_divergence")
    if any(row.revoked_deliveries for row in by_instance.values()):
        findings.append("revoked_delivery")
    return HintReport(by_instance, tuple(findings))
