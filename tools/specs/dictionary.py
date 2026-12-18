"""Regenerate the logical dictionary from its versioned JSON source."""
import argparse
import json
from pathlib import Path

DOCS = Path(__file__).resolve().parents[2] / "docs"


def keys(groups):
    return ", ".join("`(" + ", ".join(group) + ")`" for group in groups) or "None"


def render():
    model = json.loads((DOCS / "14-schema.json").read_text(encoding="utf-8"))
    tables = model["tables"]
    count = sum(len(t["links"]) for t in tables.values())
    lines = [
        "# Logical data dictionary",
        "",
        "**Status** — Design model. Generate with `python tools/specs/dictionary.py` from the repository root.",
        "",
        "[Logical schema](14-schema.json) · [ERD](13-erd.html) · [Physical map](31-physical-map.json) · [Owners](17-module-map.json)",
        "",
        f"This model contains {len(tables)} entities and {count} explicit relationships, including workspace roots. "
        "It combines installation and server concepts. See [delivery evidence](41-server.md) for implemented tables.",
        "",
        "Scope foreign keys to the same workspace. Require the declared parent when a nullable reference is present. "
        "Validate polymorphic targets by kind and workspace within the command. Composite uniqueness follows database "
        "null semantics. Indexes are candidates pending query plans. Preserve exact integer money, identifiers and timestamps "
        "when mapping to local stores. Never put secrets, raw SMS or permanent public file links in flexible payloads.",
    ]
    for n, title in enumerate(model["domains"], 1):
        lines.extend(["", f"## {n}. {title}", "", model["summaries"][n - 1]])
        for name, table in tables.items():
            if table["domain"] != n:
                continue
            scope = model["scopes"][table["scope"]]
            phase = model["phases"][table["phase"]]
            lines.extend([
                "", f"### {table['title']} · `{name}`", "",
                f"{scope} · {phase} · Primary key {keys([table['pk']])}", "", table["rule"], "",
                "| Column | Type | Required | Referenced key | Parents | Children per parent |",
                "|---|---|---|---|---|---|",
            ])
            by_field = {link["field"]: link for link in table["links"]}
            for field, column in table["columns"].items():
                link = by_field.get(field)
                target = parents = children = "—"
                if link:
                    target = link["to"] + " " + keys([link["toFields"]])
                    parents, children = link["parentCount"], link["childCount"]
                required = "Yes" if column["required"] else "No"
                lines.append(f"| `{field}` | `{column['type']}` | {required} | {target} | {parents} | {children} |")
            for label, key in [("Additional unique keys", "unique"), ("Candidate indexes", "indexes")]:
                if table[key]:
                    lines.extend(["", f"{label} {keys(table[key])}"])
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    target = DOCS / "12-dictionary.md"
    content = render()
    if args.check:
        if content != target.read_text(encoding="utf-8"):
            raise SystemExit("Stale dictionary. Run python tools/specs/dictionary.py")
    else:
        target.write_bytes(content.encode("utf-8"))
