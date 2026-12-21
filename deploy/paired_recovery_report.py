"""Validate structured, redacted observations for the synthetic R3.5 payment case."""

PAYMENT_IRR = 2_500_000


def fields(value, **shape):
    """Require the complete closed object with exact Python primitive types."""
    return isinstance(value, dict) and value.keys() == shape.keys() and all(
        type(value[key]) is kind for key, kind in shape.items()
    )


def evidence_complete(trace):
    scope, payment, restore = (trace[key] for key in ("scope", "payment", "restore"))
    edit, backup, ledger = (trace[key] for key in ("offlineEdit", "guestBackup", "ledger"))
    return (
        fields(scope, account=str, workspace=str)
        and fields(payment, operation=str, entry=str, amountIrr=int, initialResponse=str, receipt=str)
        and fields(restore, fromEpoch=str, toEpoch=str, snapshotComplete=bool)
        and fields(edit, operation=str, epoch=str, receipt=str, state=str, reviewRequired=bool, replays=int)
        and fields(backup, beforeCursor=str, afterCursor=str)
        and fields(ledger, openingIrr=int, finalIrr=int, effects=list)
        and all(fields(effect, operation=str, entry=str, amountIrr=int) for effect in ledger["effects"])
        and all(value.strip() for section in (scope, payment, restore, edit, backup)
                for value in section.values() if isinstance(value, str))
    )


def findings(trace):
    payment, restore, edit, backup, ledger = (
        trace[key] for key in ("payment", "restore", "offlineEdit", "guestBackup", "ledger")
    )
    if payment["initialResponse"] != "lost" or payment["receipt"] != "accepted" or payment["amountIrr"] != PAYMENT_IRR:
        yield "payment"
    expected_effect = {key: payment[key] for key in ("operation", "entry", "amountIrr")}
    if ledger["effects"] != [expected_effect]:
        yield "payment-effects"
    if not restore["snapshotComplete"] or restore["fromEpoch"] == restore["toEpoch"]:
        yield "restore"
    if (edit["operation"] == payment["operation"] or edit["epoch"] != restore["fromEpoch"]
            or edit["receipt"] != "missing" or edit["state"] != "pending"
            or not edit["reviewRequired"] or edit["replays"] != 0):
        yield "pending-review"
    if trace["staleSession"] != "rejected":
        yield "stale-session"
    if backup["beforeCursor"] != backup["afterCursor"]:
        yield "guest-cursor"
    if ledger["finalIrr"] != ledger["openingIrr"] - PAYMENT_IRR:
        yield "ledger"


def validate(observations):
    """Return fixed finding codes. An empty tuple means the synthetic pair is consistent."""
    if not isinstance(observations, (list, tuple)) or len(observations) != 2:
        return ("pair-incomplete",)
    if not all(isinstance(trace, dict) and isinstance(trace.get("client"), str) for trace in observations):
        return ("pair-incomplete",)
    if {trace["client"] for trace in observations} != {"web", "android"}:
        return ("pair-incomplete",)
    if not all(fields(trace, client=str, scope=dict, payment=dict, restore=dict, offlineEdit=dict,
                      staleSession=str, guestBackup=dict, ledger=dict) and evidence_complete(trace)
               for trace in observations):
        return ("evidence-incomplete",)

    issues = {finding for trace in observations for finding in findings(trace)}
    left, right = observations
    for field, code in (("scope", "scope-mismatch"), ("payment", "payment-mismatch"),
                        ("restore", "restore-mismatch"), ("offlineEdit", "pending-mismatch"),
                        ("ledger", "ledger-mismatch")):
        if left[field] != right[field]:
            issues.add(code)
    return tuple(sorted(issues))
