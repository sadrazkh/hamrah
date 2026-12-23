"""Check the execution graph and refresh both offline views."""
import argparse
from collections import Counter
from graphlib import TopologicalSorter
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs"
FILES = ["93-access-tasks.json", "94-channel-tasks.json", "95-domain-tasks.json"]
MODELS = ("Sol", "Astra 6.3")
FIRST = ("S2.4", "A4.4", "V2.6")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate(parents, tasks):
    graph = {k: list(row["requires"]) for k, row in parents.items()}
    require({k.split(".")[0] for k in tasks} == parents.keys(), "Incomplete coverage")
    owned = set()
    for key, task in tasks.items():
        require(re.fullmatch(r"[A-Z]\d+\.[1-9]\d*", key), key)
        require(task["model"] in MODELS and isinstance(task["gate"], str), key)
        for field in ("title", "baseline", "verify", "rollback"):
            require(task[field].strip(), f"{key} missing {field}")
        for field in ("paths", "refs", "accept", "needs"):
            require(isinstance(task[field], list) and all(v.strip() for v in task[field]), key)
        require(len(task["accept"]) >= 2 and task["paths"] and task["refs"], key)
        for name in task["refs"]:
            path = ROOT / name
            require(not Path(name).is_absolute() and path.resolve().is_relative_to(ROOT)
                    and path.exists(), f"{key} invalid reference {name}")
        scoped = "avoid" in task or "stop" in task
        if scoped:
            lane = task["model"].split()[0].lower()
            require(all(isinstance(task.get(k), str) and task[k].strip()
                    for k in ("avoid", "stop")), f"{key} missing {lane} boundaries")
            require(f"docs/{lane}/{key}.md" in task["paths"], f"{key} missing delivery note")
            require(any(n.endswith((".test.ts", ".spec.ts", "Test.kt")) or
                        (lane == "astra" and n.endswith("Tests.cs")) or
                        (Path(n).name.startswith("test_") and n.endswith(".py")) for n in task["paths"]),
                    f"{key} missing focused test")
        for name in task["paths"]:
            path = ROOT / name
            require(re.fullmatch(r"[a-zA-Z0-9._/-]+", name) and not Path(name).is_absolute()
                    and path.resolve().is_relative_to(ROOT) and not {"", ".", "..", ".git"}.intersection(name.split("/")),
                    f"{key} invalid path {name}")
            if scoped:
                astra_cs = lane == "astra" and name.endswith(".cs") and name.startswith((
                    "server/src/Hamrah.Workflows/Queries/", "server/tests/Hamrah.Integration.Tests/"))
                require(astra_cs or name == f"docs/{lane}/{key}.md" or name.startswith((
                    "web/src/", "web/tests/", "web/e2e/", "android/app/src/main/kotlin/hamrah/",
                    "android/app/src/test/kotlin/hamrah/", "android/app/src/main/res/values/",
                    "android/app/src/main/res/values-fa/", "deploy/", "reports/device/",
                    "tools/conformance/", "tests/fixtures/")), f"{key} outside isolated roots {name}")
                require((astra_cs or path.suffix in {".ts", ".tsx", ".kt", ".xml", ".py", ".json", ".md"})
                        and not path.is_dir() and path.resolve() == path,
                        f"{key} expected exact regular file {name}")
                require(name.casefold() not in owned, f"{key} duplicate {task['model']} path {name}")
                owned.add(name.casefold())
                if task.get("evidence"):
                    require(path.is_file(), f"{key} missing deliverable {name}")
            else:
                require(path.exists(), f"{key} invalid path {name}")
        graph[key.split(".")[0]].append(key)
        graph[key] = task["needs"]
    complete = set()
    for key in TopologicalSorter(graph).static_order():
        require(key in graph, f"Unknown prerequisite {key}")
        met = set(graph[key]) <= complete
        if key in parents:
            if met or not parents[key]["points"]:
                complete.add(key)
            continue
        task = tasks[key]
        if task.get("evidence", "").strip():
            require(met and not task["gate"], f"Unresolved gate for {key}")
            complete.add(key)
            task["state"] = "done"
        elif not parents[key.split(".")[0]]["points"]:
            task["state"] = "optional"
        elif task["gate"]:
            task["state"] = "external"
        else:
            task["state"] = "ready" if met else "waiting"


def check_execution(refresh=False):
    planner = DOCS / "68-phases.html"
    page = planner.read_text(encoding="utf-8")
    rows = json.loads(page.split('id="backlog">')[1].split('</script>')[0])
    tasks = {}
    for name in FILES:
        for t in json.loads((DOCS / name).read_text(encoding="utf-8")):
            require(t["id"] not in tasks, "Duplicate slice")
            tasks[t["id"]] = dict(t, file=name)
    validate({row["id"]: row for row in rows}, tasks)
    counts = Counter(t["state"] for t in tasks.values())
    lines = [
        "# Next tasks for Hamrah", "",
        "Generated by `python tools/specs/check.py --refresh`. Read [HANDOFF](HANDOFF.md) first.",
        "Use `python tools/specs/execution.py --ready Sol` or "
        '`python tools/specs/execution.py --ready "Astra 6.3"` for a shortlist. '
        "Use the guarded worker commands below for isolated work. The generic --task view is informational.", "",
        "Ready means implementation can start within the brief. External indicates a decision, "
        "device or operator step. Waiting requires other work. Optional is outside the estimate. "
        "Completion of a parent also requires every parent gate in the [plan](docs/67-phase-planning.md).",
        "", " · ".join(f"{n} {state}" for state, n in sorted(counts.items())), "",
    ]
    for model in MODELS:
        lane = model.split()[0]
        lines += [
            f"## Isolated {lane} assignments", "",
            "Pick one row per clean worktree. Read the [worker instructions](HANDOFF.md#" + lane.lower() +
            "-worker) before editing. Only the integrator updates the queue. Preserve all external gates.", "",
            "| Start command | Deliverable | Review or integration follows in |", "|---|---|---|",
        ]
        ready = sorted(isolated(tasks, model), key=lambda t: (t["id"] not in FIRST, t["id"]))
        for task in ready:
            key = task["id"]
            downstream = ", ".join(x["id"] for x in tasks.values() if key in x["needs"])
            lines.append(f"| `python tools/specs/execution.py --{lane.lower()} {key}` | "
                         f"{task['title']} | {downstream or 'Independent'} |")
        if not ready:
            lines.append("| No isolated assignments ready | Check prerequisites | See full queue |")
        lines.append("")
    lines += [
        "## Full queue", "",
        "Only the rows above have an exact file scope. A ready integration row still requires its own brief and review.", "",
        "| ID | Model | State | Start after | Task |",
        "|---|---|---|---|---|",
    ]
    assignments = {}
    for row in sorted(rows, key=lambda x: x["priority"]):
        group = [k for k in tasks if k.startswith(row["id"] + ".")]
        labels = []
        for model in MODELS:
            ids = [k for k in group if tasks[k]["model"] == model
                   and tasks[k]["state"] not in ("done", "optional")]
            if ids:
                labels.append(model + " · " + ", ".join(ids))
        assignments[row["id"]] = " / ".join(labels)
        for key in group:
            t = tasks[key]
            title = t["title"].replace("|", r"\|")
            lines.append(f"| {key} | {t['model']} | {t['state']} | {', '.join(t['needs']) or '—'} "
                         f"| [{title}](docs/{t['file']}) |")
    data = json.dumps(assignments, ensure_ascii=False, separators=(",", ":"))
    updated, count = re.subn(r"(?m)^const assignments=.*$", lambda _: "const assignments=" + data, page)
    require(count == 1, "Missing planner assignments")
    for path, content in ((planner, updated), (ROOT / "NEXT_TASKS.md", "\n".join(lines) + "\n")):
        if refresh:
            path.write_bytes(content.encode())
        require(content == path.read_text(encoding="utf-8"),
                f"Run python tools/specs/check.py --refresh for {path.name}")
    return tasks


def isolated(tasks, model="Sol"):
    return [t for t in tasks.values() if t["model"] == model and t["state"] == "ready" and "avoid" in t]


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode("utf-8")


def worker_scope(tasks, key, staged=False, model="Sol"):
    """New-file workers never edit tracking metadata. Check before the integrator adds evidence."""
    require(key in {t["id"] for t in isolated(tasks, model)}, f"{key} is not an isolated ready {model} task")
    task = tasks[key]
    allowed = set(task["paths"])
    require(not git("ls-tree", "-r", "--name-only", "HEAD", "--", *sorted(allowed)),
            "A target already exists in HEAD. Stop for integration review.")
    require(not git("ls-files", "--others", "--exclude-standard", "-z") and not git("diff", "--name-only", "-z"),
            "Untracked or unstaged work present. Preserve it and isolate this task.")
    changes = set(git("diff", "--cached", "--no-renames", "--name-only", "-z", "HEAD").split("\0")) - {""}
    expected = allowed if staged else set()
    require(changes == expected, f"Missing {sorted(expected - changes)}, unexpected {sorted(changes - expected)}")
    if staged:
        require(not git("diff", "--cached", "--no-renames", "--diff-filter=a", "--name-only", "HEAD"),
                "Only additions are allowed")
        for name in allowed:
            path = ROOT / name
            require(path.is_file() and not path.is_symlink() and path.stat().st_size,
                    f"Missing, empty or linked file {name}")
        git("diff", "--cached", "--check")
    else:
        require(all(not (ROOT / name).exists() for name in allowed), "Existing local target. Do not overwrite.")
    return task


def sol_scope(tasks, key, staged=False):
    return worker_scope(tasks, key, staged)


def worker_brief(task):
    lane = task["model"].split()[0].lower()
    key = task["id"]
    print(f"# {key} | {task['title']}")
    print("Read AGENTS.md and HANDOFF.md. Work on this one slice only. Use synthetic data.")
    print("Baseline", task["baseline"])
    print("Completed prerequisites", ", ".join(task["needs"]) or "none")
    print("Never change the task definition. Report failures without deleting work or trying a wider scope.")
    print("Read", *task["refs"], sep="\n- ")
    print("Create only", *task["paths"], sep="\n- ")
    print("Write a failing case first. Acceptance", *task["accept"], sep="\n- ")
    print("Forbidden", task["avoid"])
    print("Stop and report", task["stop"])
    print("Keep runtime wiring, permissions, dependencies, storage and public contracts unchanged.")
    if task.get("activation"):
        print("Keep disabled", task["activation"])
    print("Verification requirements", task["verify"])
    print("Focused commands from the repository root. Run one line at a time and stop on failure.")
    for name in task["paths"]:
        path = Path(name)
        if name.endswith(".test.ts"):
            print("cd web")
            print("node --import tsx --test", name.removeprefix("web/"))
            print("npm test")
            print("npm run build")
            print("cd ..")
        elif name.endswith(".spec.ts"):
            print("cd web")
            print("npm run build")
            print("npm run test:e2e --", path.name)
            print("npm run test:e2e")
            print("cd ..")
        elif name.endswith("Test.kt"):
            wrapper = r".\gradlew.bat" if sys.platform == "win32" else "./gradlew"
            print("cd android")
            print(wrapper, ":app:testDebugUnitTest --tests hamrah." + path.stem)
            print(wrapper, ":app:testDebugUnitTest :app:assembleDebug :app:lintDebug")
            print("cd ..")
        elif name.endswith("Tests.cs"):
            print("cd server")
            print("dotnet restore --locked-mode")
            print("dotnet test tests/Hamrah.Integration.Tests --no-restore --filter FullyQualifiedName~" + path.stem)
            print("dotnet test tests/Hamrah.Architecture.Tests --no-restore")
            print("cd ..")
        elif path.name.startswith("test_") and path.suffix == ".py":
            print("python -m unittest discover -s", path.parent.as_posix(), "-p", path.name, "-v")
    print("Run from the root after the focused checks")
    print("python tools/specs/check.py")
    print("python -m unittest discover -s tools/conformance -v")
    print("Require nonzero matching tests. Do not edit existing tests or weaken assertions.")
    print("Rollback", task["rollback"])
    print(f"Record tests, gaps and next owner in docs/{lane}/{key}.md. Stage only after review.")
    print("git add --", *task["paths"])
    print(f"python tools/specs/execution.py --check-{lane} {key}")
    print("Return the staged diff and evidence to the integrator. Do not edit the queue, commit or push.")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument("--task")
    mode.add_argument("--sol", metavar="ID", help="Preflight and print one isolated Sol brief")
    mode.add_argument("--check-sol", metavar="ID", help="Verify staged deliverables before integration")
    mode.add_argument("--astra", metavar="ID", help="Preflight one isolated Astra brief")
    mode.add_argument("--check-astra", metavar="ID", help="Verify staged Astra additions")
    mode.add_argument("--ready", choices=MODELS)
    args = cli.parse_args()
    items = check_execution()
    if args.sol or args.check_sol or args.astra or args.check_astra:
        try:
            task = worker_scope(items, args.sol or args.check_sol or args.astra or args.check_astra,
                                bool(args.check_sol or args.check_astra),
                                "Astra 6.3" if args.astra or args.check_astra else "Sol")
        except (ValueError, subprocess.CalledProcessError) as error:
            cli.error(str(error))
        if args.sol or args.astra:
            worker_brief(task)
        else:
            print("Staged scope verified. Review content and test results separately.")
    elif args.task:
        if args.task not in items:
            cli.error("Unknown slice")
        print(json.dumps(items[args.task], indent=2))
    else:
        for t in items.values():
            if t["model"] == args.ready and t["state"] == "ready":
                print(t["id"], t["title"])
