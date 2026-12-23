"""Virtual-time, single-epoch reconnect drill with two synthetic clients."""
from dataclasses import dataclass

from hint_load_report import ClientFinal, HintReport, HintSample, Revision, summarize


@dataclass(frozen=True)
class Event:
    at_ms: int
    instance: str
    action: str
    value: int | None = None  # source time for delivery, next revision for a pull


@dataclass
class Replica:
    position: int = 0
    retries: int = 0
    online: bool = True
    revoked: bool = False
    exhausted: bool = False


def simulate(events, *, head: int, budget: int) -> HintReport:
    """Replay in input order at equal timestamps. Budget spans the whole run."""
    if any(type(value) is not int or value < 0 for value in (head, budget)):
        raise ValueError("Invalid scenario bounds")
    replicas = {"a": Replica(), "b": Replica()}
    samples = []
    findings = set()
    clock = 0
    for event in events:
        if type(event.at_ms) is not int or event.at_ms < clock or event.instance not in replicas:
            raise ValueError("Invalid clock or replica")
        clock = event.at_ms
        replica = replicas[event.instance]
        action = event.action
        value = event.value
        if action in ("deliver", "pull"):
            if type(value) is not int or value < 0:
                raise ValueError("Expected a nonnegative integer")
        elif value is not None:
            raise ValueError("Unexpected payload")

        if action == "revoke":
            replica.revoked = True
        elif action == "retry":
            replica.online = False
            if replica.retries >= budget:
                replica.exhausted = True
                findings.add("retry_exhausted")
            else:
                replica.retries += 1
        elif action == "reconnect":
            if not replica.revoked and not replica.exhausted:
                replica.online = True
                samples.append(HintSample(event.instance, "reconnect"))
        elif action == "pull":
            if value != replica.position + 1 or value > head:
                findings.add("unordered_pull")
            elif replica.online and not replica.revoked:
                replica.position = value
        elif action in ("deliver", "duplicate", "drop"):
            if action == "deliver" and value > clock:
                raise ValueError("Delivery precedes source time")
            kind = {"deliver": "delivered", "duplicate": "duplicate", "drop": "dropped"}[action]
            if not replica.online:
                kind = "dropped"
            delay = clock - value if kind == "delivered" else None
            samples.append(HintSample(event.instance, kind, delay, replica.revoked))
        else:
            raise ValueError("Unknown scripted event")

    finals = [ClientFinal(name, "client-" + name, Revision("fixture", head),
                          Revision("fixture", replica.position))
              for name, replica in replicas.items()]
    report = summarize(samples, finals)
    return HintReport(report.by_instance, tuple(sorted(findings.union(report.findings))))
