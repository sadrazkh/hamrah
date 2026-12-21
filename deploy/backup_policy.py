"""R2.1 offline policy fixtures. No pruning or credentials."""
from dataclasses import dataclass

DAY = 86400


@dataclass(frozen=True)
class Base:
    finished: int
    start_segment: int
    key: str


def assess(now, bases, archive, keys, expected_end, archived_at):
    """Single timeline. Segment ordinals and timestamps come from independent evidence."""
    errors = set()
    oldest = now - 14 * DAY
    candidates = [b for b in bases if b.finished <= oldest]
    if not candidates:
        errors.add("no-anchor")
    else:
        anchor = max(candidates, key=lambda b: b.finished)
        chain = sorted((b for b in bases if b.finished >= anchor.finished), key=lambda b: b.finished)
        for previous, following in zip(chain, chain[1:]):
            if following.finished - previous.finished > DAY:
                errors.add("daily-gap")
            if previous.start_segment > following.start_segment:
                errors.add("invalid-order")
        if chain[-1].finished > now or now - chain[-1].finished > DAY:
            errors.add("daily-gap")
        if any(b.key not in keys for b in chain):
            errors.add("missing-key")
        if expected_end < chain[-1].start_segment:
            errors.add("wal-gap")
        for segment in range(anchor.start_segment, expected_end + 1):
            if segment not in archive:
                errors.add("wal-gap")
            elif archive[segment] not in keys:
                errors.add("missing-key")
    lag = now - archived_at
    if lag < 0:
        errors.add("invalid-clock")
    if lag >= 600:
        errors.add("lag-alert")
    if lag >= 900:
        errors.add("rpo-breach")
    return errors
