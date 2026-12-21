"""Validate synthetic installed-PWA reports without querying a browser."""

LANGUAGES = {"fa-IR", "en"}
EXPECTED = {
    "offline_capture": "saved",
    "reconnect": "applied",
    "assistive_technology": "passed",
    "folder_revoked": "blocked",
    "notifications_denied": "in-app",
    "restart": "reopened",
    "storage_failure": "reported",
}
LABELS = {"os_class", "browser_class", "worker_before", "worker_after"}
FIELDS = EXPECTED.keys() | LABELS | {
    "language", "standalone", "pending_before", "pending_after_restart",
}


def valid_observation(row):
    if not isinstance(row, dict) or set(row) != FIELDS:
        return False
    if row["standalone"] is not True:
        return False
    if not all(isinstance(row[key], str) and row[key].strip() for key in LABELS):
        return False
    if row["worker_before"] == row["worker_after"]:
        return False

    before, after = row["pending_before"], row["pending_after_restart"]
    return (
        type(before) is int and before > 0 and type(after) is int and before == after
        and all(row[key] == expected for key, expected in EXPECTED.items())
    )


def valid_matrix(rows):
    """Require one complete report in each language and return only a boolean."""
    if not isinstance(rows, (list, tuple)) or len(rows) != len(LANGUAGES):
        return False
    if not all(valid_observation(row) and isinstance(row["language"], str) for row in rows):
        return False
    return {row["language"] for row in rows} == LANGUAGES
