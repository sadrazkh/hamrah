"""Validate the shape and observations of an offline, sanitized staging report."""

import json
import re


EXPECTED = {
    "root_pwa": True,
    "trusted_proxy": True,
    "api_cached": False,
    "api_failure_html": False,
    "guest_upload": False,
    "external_integrations": False,
}
CHANNELS = {"android", "web"}
ACTIONS = {"login", "refresh", "edit", "logout"}


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate field")
        result[key] = value
    return result


def validate(source: str) -> bool:
    """Return a boolean and suppress all input values from diagnostics."""
    if len(source) > 4096:
        return False

    try:
        report = json.loads(source, object_pairs_hook=unique_object)
    except (ValueError, RecursionError):
        return False

    if not isinstance(report, dict) or set(report) != EXPECTED.keys() | {"commit", "readiness", "channels"}:
        return False
    if not isinstance(report["commit"], str) or not re.fullmatch(r"[a-f0-9]{40}", report["commit"]):
        return False
    if type(report["readiness"]) is not int or report["readiness"] != 204:
        return False
    if any(report[key] is not expected for key, expected in EXPECTED.items()):
        return False

    channels = report["channels"]
    return isinstance(channels, dict) and set(channels) == CHANNELS and all(
        isinstance(result, dict) and set(result) == ACTIONS
        and all(value is True for value in result.values())
        for result in channels.values()
    )
