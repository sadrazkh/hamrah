"""Compare synthetic aggregate Android upgrade inventories offline."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Snapshot:
    package: str
    signer: str
    version: int
    counts: dict[str, int]
    flags: dict[str, bool]
    pending: tuple[str, ...]


def valid(snapshot: Snapshot) -> bool:
    return (
        bool(snapshot.package.strip()) and bool(snapshot.signer.strip())
        and type(snapshot.version) is int and snapshot.version > 0
        and all(type(value) is int and value >= 0 for value in snapshot.counts.values())
        and all(type(flag) is bool for flag in snapshot.flags.values())
        and all(operation.strip() for operation in snapshot.pending)
        and len(set(snapshot.pending)) == len(snapshot.pending)
    )


def compare(before: Snapshot, after: Snapshot) -> str:
    """Return a classification without echoing any source fields."""
    if not valid(before) or not valid(after):
        return "invalid"
    if before.package != after.package or before.signer != after.signer:
        return "separate-target-backup-check"
    if after.version <= before.version:
        return "invalid"
    if before.counts != after.counts or before.flags != after.flags or set(before.pending) != set(after.pending):
        return "inventory-changed"
    return "matched"
