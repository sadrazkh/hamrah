"""Compare synthetic content-free speech score sheets by condition and partition."""
from collections import Counter
import argparse
import json
from pathlib import Path

from speech_score import compare, identify, load_json, require, score


def summary(corpus, sheet):
    rows = score(corpus, sheet)
    require(len(sheet["engines"]) == 1, "Use one engine per comparison sheet")
    cases = {case["id"]: case for case in corpus["cases"]}
    usable = Counter()
    for trial in sheet["trials"]:
        case = cases[trial["case"]]
        if trial["status"] == "ok" and all(
            matches for _, matches in compare(case["expected"], trial["prediction"])
        ):
            usable[case["locale"], case["split"]] += 1
    result = {}
    for row in rows:
        key = row["locale"], row["split"]
        count = usable[key]
        cost = row["costMicrousd"]
        result[key] = {
            "trials": row["trials"],
            "fields": row["speechFields"],
            "failures": dict(sorted(row["failures"].items())),
            "p95Ms": row["latencyMs"]["p95"],
            "peakExtraMiB": row["peakExtraMiB"],
            "usable": count,
            "costMicrousd": cost,
            "costPerUsableMicrousd": cost / count if count else None,
        }
    return result


def compare_conditions(corpus, baseline, candidate):
    """Match one baseline and candidate per condition against the same corpus."""
    require(isinstance(baseline, dict) and isinstance(candidate, dict) and baseline
            and baseline.keys() == candidate.keys() and all(map(identify, baseline)),
            "Missing or incompatible condition groups")
    result = []
    for condition in sorted(baseline):
        left, right = baseline[condition], candidate[condition]
        first, second = summary(corpus, left), summary(corpus, right)
        require(left["repetitions"] == right["repetitions"], "Incompatible repetition counts")
        require({row["case"]: row["prediction"] for row in left["typed"]} ==
                {row["case"]: row["prediction"] for row in right["typed"]}, "Incompatible typed baselines")
        for locale, split in sorted(first):
            key = locale, split
            result.append({"condition": condition, "locale": locale, "split": split,
                           "baseline": first[key], "candidate": second[key]})
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("corpus", type=Path)
    cli.add_argument("sheets", type=Path)
    args = cli.parse_args()
    try:
        sheets = load_json(args.sheets)
        require(isinstance(sheets, dict) and set(sheets) == {"baseline", "candidate"}, "Invalid comparison input")
        report = compare_conditions(load_json(args.corpus), sheets["baseline"], sheets["candidate"])
        print(json.dumps(report, indent=2, sort_keys=True))
    except (ValueError, TypeError, OSError):
        cli.exit(1, "Invalid comparison input. Use paired content-free score sheets.\n")
