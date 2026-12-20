"""Summarize content-free measurements for the bilingual speech protocol."""
import argparse
from collections import Counter, defaultdict
from datetime import date
import json
from pathlib import Path
import re
from statistics import median


LOCALES = {"en", "fa-IR"}
FIELDS = ("amountIrr", "unit", "date")
FAILURES = {"timeout", "unavailable", "cancelled", "invalidResult"}
ID = re.compile(r"[a-z][a-z0-9-]{0,23}")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fields(obj, names):
    require(isinstance(obj, dict) and set(obj) == set(names.split()),
            "Unexpected or missing fields in score sheet")


def nonnegative(value):
    return type(value) is int and value >= 0


def identify(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None


def date_value(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value, re.ASCII):
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def compare(expected, actual):
    fields(actual, "amountIrr unit date")
    require(actual["amountIrr"] is None or nonnegative(actual["amountIrr"]), "Invalid IRR")
    require(actual["unit"] is None or actual["unit"] in ("rial", "toman"), "Invalid unit")
    require(actual["date"] is None or date_value(actual["date"]), "Invalid date")
    return [(expected[key] is not None, actual[key] == expected[key]) for key in FIELDS]


def coverage(trial_field_scores):
    report = {}
    for i, key in enumerate(FIELDS):
        attempts = [scores[i] for scores in trial_field_scores]
        report[key] = {
            label: {"correct": sum(match for explicit, match in attempts if explicit == present),
                    "total": sum(explicit == present for explicit, _ in attempts)}
            for label, present in (("explicit", True), ("expectedAbsent", False))
        }
    return report


def measurements(values):
    seq = sorted(values)
    return {
        "n": len(seq),
        "p50": median(seq),
        "p95": seq[(95 * len(seq) + 99) // 100 - 1],
    }


def score(corpus, sheet):
    fields(corpus, "cases")
    fields(sheet, "engines repetitions trials typed")
    for value in (corpus["cases"], sheet["engines"], sheet["trials"], sheet["typed"]):
        require(isinstance(value, list) and value, "Expected nonempty lists")
    engines = sheet["engines"]
    require(all(map(identify, engines)) and len(set(engines)) == len(engines), "Invalid engine list")
    reps = sheet["repetitions"]
    require(type(reps) is int and 1 <= reps <= 100, "Invalid repetition count")
    cases = {}
    groups = {}
    for case in corpus["cases"]:
        fields(case, "id locale split contentGroup expected")
        key = case["id"]
        group = case["contentGroup"]
        split = case["split"]
        require(identify(key) and key not in cases and identify(group), "Invalid corpus ID")
        require(case["locale"] in ("en", "fa-IR") and split in ("development", "held-out"), "Invalid corpus partition")
        require(groups.setdefault(group, split) == split, "Development and held-out content overlap")
        compare(case["expected"], case["expected"])
        cases[key] = case
    for locale in LOCALES:
        require({c["split"] for c in cases.values() if c["locale"] == locale} ==
                {"development", "held-out"}, "Both partitions must cover both languages")

    typed = {}
    for row in sheet["typed"]:
        fields(row, "case prediction")
        key = row["case"]
        require(key in cases and key not in typed, "Unknown or repeated typed baseline")
        typed[key] = compare(cases[key]["expected"], row["prediction"])
    require(typed.keys() == cases.keys(), "Missing typed baseline")

    observations = defaultdict(list)
    seen = set()
    for trial in sheet["trials"]:
        fields(trial, "engine case repetition status latencyMs peakExtraMiB costMicrousd wordErrors referenceWords prediction")
        engine, key, repetition = (trial[k] for k in ("engine", "case", "repetition"))
        require(engine in engines and key in cases and type(repetition) is int
                and 1 <= repetition <= reps, "Unexpected trial")
        trial_id = (engine, key, repetition)
        require(trial_id not in seen, "Duplicate trial")
        seen.add(trial_id)
        for metric in ("latencyMs", "peakExtraMiB", "costMicrousd"):
            require(nonnegative(trial[metric]), "Invalid observation")
        case = cases[key]
        status = trial["status"]
        if status == "ok":
            require(nonnegative(trial["wordErrors"]) and nonnegative(trial["referenceWords"])
                    and trial["referenceWords"] > 0, "Invalid transcript counts")
            prediction = compare(case["expected"], trial["prediction"])
        else:
            require(isinstance(status, str) and status in FAILURES and all(trial[k] is None for k in
                    ("prediction", "wordErrors", "referenceWords")), "Invalid failed trial")
            prediction = None
        observations[(engine, case["locale"], case["split"])].append((trial, prediction, typed[key]))
    require(len(seen) == len(cases) * len(engines) * reps, "Missing trials")

    output = []
    for (engine, locale, split), rows in sorted(observations.items()):
        ok = [(row, prediction, baseline) for row, prediction, baseline in rows if prediction is not None]
        output.append({
            "engine": engine,
            "locale": locale,
            "split": split,
            "trials": len(rows),
            "successfulTrials": len(ok),
            "failures": dict(Counter(row["status"] for row, prediction, _ in rows if prediction is None)),
            "transcript": {"wordErrors": sum(row["wordErrors"] for row, _, _ in ok),
                           "referenceWords": sum(row["referenceWords"] for row, _, _ in ok)},
            "typedFields": coverage([baseline for _, _, baseline in rows]),
            "speechFields": coverage([prediction for _, prediction, _ in ok]),
            "speechFieldsOnExactTranscript": coverage(
                [prediction for row, prediction, _ in ok if row["wordErrors"] == 0]),
            "latencyMs": measurements([row["latencyMs"] for row, _, _ in rows]),
            "peakExtraMiB": max(row["peakExtraMiB"] for row, _, _ in rows),
            "costMicrousd": sum(row["costMicrousd"] for row, _, _ in rows),
        })
    return output


def load_json(path):
    def unique(pairs):
        obj = {}
        for key, value in pairs:
            require(key not in obj, "Repeated JSON property")
            obj[key] = value
        return obj
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("corpus", type=Path)
    cli.add_argument("sheet", type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(score(load_json(args.corpus), load_json(args.sheet)), indent=2))
    except (ValueError, TypeError, OSError):
        cli.exit(1, "Invalid measurement input. Use the documented content-free score sheet.\n")
