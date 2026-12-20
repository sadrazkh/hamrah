"""Check the engineering spec graph and refresh the offline agent brief data."""
import argparse
import json
import re
import subprocess
from collections import Counter
from graphlib import TopologicalSorter
from pathlib import Path

from execution import check_execution
from dictionary import DOCS, render

ROOT = DOCS.parent
PERSIAN = re.compile(r"[\u0600-\u06ff]")
ROW = re.compile(r"^\| (D|AC)-(\d{3}) \|", re.MULTILINE)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(number):
    path = next(DOCS.glob(f"{number}-*.json"))
    return json.loads(path.read_text(encoding="utf-8-sig"))


def check_text():
    ids = Counter()
    files = subprocess.check_output(["git", "ls-files", "-z", "*.md"], cwd=ROOT).decode().split("\0")
    for name in filter(None, files):
        path = ROOT / name
        text = path.read_text(encoding="utf-8-sig")
        for link in re.findall(r"\]\(([^ )]+)\)", text):
            if link.startswith(("http://", "https://", "#", "mailto:")):
                continue
            target = (path.parent / link.split("#")[0]).resolve()
            require(target.is_relative_to(ROOT) and target.is_file(), f"{name} missing {link}")
        if path.name == "README.md":
            continue
        ids.update((kind, int(index)) for kind, index in ROW.findall(text))
        for block in re.findall(r"```json\n(.*?)\n```", text, re.S):
            json.loads(block)
        prose = re.sub(r"```[\s\S]*?```", "", text)
        for i, line in enumerate(prose.splitlines(), 1):
            # Input examples are language-sensitive test data.
            if path.name == "05-evaluation.md" and re.match(r"^\| \d\d \|", line):
                line = line.split("|")[-2]
            if path.name in {"34-first-flow.md", "40-local.md"}:
                line = re.sub(r"«[^»]+»", "", line)
            require(not PERSIAN.search(line), f"{name}:{i} localized text outside an example")
    for kind, last in [("D", 67), ("AC", 148)]:
        for index in range(1, last + 1):
            require(ids[kind, index] == 1, f"Missing or duplicate {kind}-{index:03}")
    require(all(v == 1 for v in ids.values()), "Duplicate spec ID")
    return ids


def check_schema():
    require(render() == (DOCS / "12-dictionary.md").read_text(encoding="utf-8"),
            "Regenerate with python tools/specs/dictionary.py")
    logical, owners, physical = load(14), load(17), load(31)
    for model in (logical, owners, physical):
        require(not PERSIAN.search(json.dumps(model, ensure_ascii=False)), "Translate schema metadata")
    tables = logical["tables"]
    mapped = Counter()
    for module in owners["modules"].values():
        for table in module["tables"]:
            require(table in tables, f"Unknown table {table}")
            require(module["schema"] + "." + table in physical["tables"], f"Missing mapping for {table}")
            mapped[table] += 1
    for name, table in tables.items():
        local = table["scope"] == "L"
        require(local == (name in owners["clientOnly"]), f"Local scope mismatch for {name}")
        require(mapped[name] == (0 if local else 1), f"Invalid owner count for {name}")
        for link in table["links"]:
            target = tables[link["to"]]
            require(set(link["fromFields"]) <= table["columns"].keys(), f"Missing FK source {name}")
            require(set(link["toFields"]) <= target["columns"].keys(), f"Missing FK target {name}")
            require(len(link["fromFields"]) == len(link["toFields"]), f"FK arity mismatch {name}")


def check_work(ids, refresh):
    data = load(37)
    items = {x["id"]: x for x in data["items"]}
    require(len(items) == len(data["items"]), "Duplicate work ID")
    for key, item in items.items():
        require(set(item["requires"]) <= items.keys(), f"Missing prerequisite for {key}")
        require(all(("AC", t) in ids for t in item["tests"]), f"Unknown acceptance ID for {key}")
        for field in ("title", "accept", "rollback"):
            require(item[field].strip() and not PERSIAN.search(item[field]), f"Invalid {key}.{field}")
        for path in item["read"]:
            require((ROOT / path).is_file(), f"Missing work reference {path}")
    list(TopologicalSorter({k: v["requires"] for k, v in items.items()}).static_order())
    browser = DOCS / "38-work.html"
    page = browser.read_text(encoding="utf-8")
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
    pattern = r"(?m)^const briefs=.*;$"
    expected, count = re.subn(pattern, lambda _: f"const briefs={payload};", page)
    require(count == 1, "Missing offline brief data")
    if refresh:
        browser.write_bytes(expected.encode("utf-8"))
    require(expected == browser.read_text(encoding="utf-8"),
            "Run python tools/specs/check.py --refresh to sync the agent prompt browser")
    print(f"Verified {ids.total()} decision and acceptance IDs and {len(items)} work items.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--refresh", action="store_true", help="Update the offline agent prompt data")
    args = cli.parse_args()
    check_schema()
    check_execution(args.refresh)
    check_work(check_text(), args.refresh)
