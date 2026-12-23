"""Compare two complete worksheets under explicitly matched device conditions."""

from dataclasses import dataclass
from typing import TextIO

from measurement import validate


@dataclass(frozen=True)
class Conditions:
    device_kind: str
    device_class: str
    android_version: str
    ram_mib: int
    free_storage_mib: int
    locale: str
    power_state: str
    network_mode: str
    signing_profile: str
    workload: str


def require_conditions(conditions):
    if not isinstance(conditions, Conditions):
        raise ValueError("Explicit test conditions are required for both runs")
    if conditions.device_kind not in {"emulator", "hardware"}:
        raise ValueError("Device kind must be emulator or hardware")
    for field, value in vars(conditions).items():
        if field in {"ram_mib", "free_storage_mib"}:
            if type(value) is not int or value <= 0:
                raise ValueError(f"Invalid test condition {field}")
        elif not isinstance(value, str) or not value.strip():
            raise ValueError(f"Missing test condition {field}")


def compare(before: TextIO, after: TextIO, before_conditions: Conditions, after_conditions: Conditions):
    """Return matched group deltas, with latency suppressed if either run failed."""
    require_conditions(before_conditions)
    require_conditions(after_conditions)
    baseline = validate(before)
    candidate = validate(after)
    if before_conditions != after_conditions:
        return {"status": "conditions_differ", "groups": []}

    has_failures = any(group["failed"] or group["crash"] for group in baseline + candidate)
    groups = []
    for old, new in zip(baseline, candidate, strict=True):
        groups.append({
            "phase": old["phase"],
            "locale": old["locale"],
            "failed_delta": new["failed"] - old["failed"],
            "crash_delta": new["crash"] - old["crash"],
            "median_delta_ms": None if has_failures else new["median_ms"] - old["median_ms"],
            "p95_delta_ms": None if has_failures else new["p95_ms"] - old["p95_ms"],
        })
    return {"status": "failed_trials" if has_failures else "comparable", "groups": groups}
