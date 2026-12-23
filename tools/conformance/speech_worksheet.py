"""Generate content-free paired comparison worksheets for a synthetic corpus."""

import argparse
import json
from pathlib import Path

from speech_score import fields, identify, load_json, require


def make_sheet(case_ids, engine):
    return {
        "engines": [engine],
        "repetitions": 1,
        "typed": [{"case": case, "prediction": None} for case in case_ids],
        "trials": [
            {
                "case": case, "engine": engine, "repetition": 1, "status": None,
                "latencyMs": None, "peakExtraMiB": None, "costMicrousd": None,
                "wordErrors": None, "referenceWords": None, "prediction": None,
            }
            for case in case_ids
        ],
    }


def make_sheets(corpus):
    fields(corpus, "cases")
    require(isinstance(corpus["cases"], list) and corpus["cases"], "Expected nonempty cases")
    case_ids = set()
    for case in corpus["cases"]:
        fields(case, "id locale split contentGroup expected")
        key = case["id"]
        require(identify(key) and key not in case_ids, "Duplicate or invalid corpus case")
        case_ids.add(key)

    ids = sorted(case_ids)
    return {
        arm: {
            condition: make_sheet(ids, f"synthetic-{arm}")
            for condition in ("synthetic-quiet", "synthetic-noisy")
        }
        for arm in ("baseline", "candidate")
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("corpus", type=Path)
    args = cli.parse_args()
    try:
        print(json.dumps(make_sheets(load_json(args.corpus)), indent=2))
    except (ValueError, TypeError, OSError, RecursionError):
        cli.exit(1, "Invalid corpus. Use the synthetic speech corpus.\n")
