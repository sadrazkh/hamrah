# I2.3 · Prepare an offline hint load worksheet

This kit starts no processes on a server, opens no connections and changes no settings. The [I2.3 gate](../docs/93-access-tasks.json) stays open until the staging operator records and reviews actual observations after A1.2. Keep [workspace hints](../docs/workspace-hints.md) off in normal deployments.

## Prepare

1. Use the repository checkout and Python 3.11 or later. Create a fresh UTF-8 worksheet outside the repository. The template deliberately fails validation until filled in. In Windows PowerShell, pipe the template to `Set-Content -Encoding utf8` if shell redirection writes UTF-16.
2. Record the build, approved duration, change cadence, client mix, environment isolation, resource ceilings and retry budget in private operator notes. Use synthetic workspaces only. Never paste raw logs, tokens, URLs, account or workspace IDs into this worksheet.
3. Use one row per logical instance, in a fixed order for the entire run. Two rows are supplied. Copy blank rows for additional instances. Keep each client on one reporting row even when reconnecting through a replacement. Document assignment and any routing changes privately.
4. Fill in positive integers for actual `duration_seconds`, `committed_changes` and the predeclared `retry_limit_per_client` for the entire observation period. Record the maximum observed retry attempts per client on each row, separately from successful reconnects. Use whole-number peaks for CPU percent (100 per core), resident memory in MiB and database connections attributable to that instance. Round positive fractions up. Leave unmeasured fields null and treat the report as incomplete.

```sh
python deploy/hint_worksheet.py --template > ../hint-input.json
python deploy/hint_worksheet.py --report ../hint-input.json
```

## Collect sanitized observations

Count `authorized_clients` with final pull observations, including those whose final position is missing. Count separate revocation controls in `revoked_clients`. Keep at least one authorized client per instance. Put classified observations in `events`. A synthetic example follows.

```json
[
  {"phase":"fanout","kind":"delivered","delay_ms":2001,"revoked":false},
  {"phase":"fanout","kind":"duplicate","delay_ms":null,"revoked":false},
  {"phase":"disconnect","kind":"dropped","delay_ms":null,"revoked":false},
  {"phase":"rolling_restart","kind":"reconnect","delay_ms":null,"revoked":false},
  {"phase":"revocation","kind":"dropped","delay_ms":null,"revoked":true}
]
```

For each phase, record a separate operator timeline with the declared observation window, completion counts, termination reason and any crashes. Do not use a synthetic fixture as staging evidence.

1. **Fan-out.** For each first delivery, measure elapsed whole milliseconds from the corresponding committed change to the first matching hint using a common time base. Count subsequent copies as duplicates. Multiple writes may coalesce into a single latest head during the two-second sampling interval. Only mark an expected signal dropped if it remains absent after the declared window and no newer signal covers it.
2. **Disconnected transport.** Record missed signals for disconnected authorized clients. Observe the normal refresh path through interruption. A hint signals a pull and never advances the cursor itself.
3. **Rolling restart.** Track successful reconnects and total retry attempts separately. Confirm pull and durable application of intervening revisions. Record pressure on the service and database even if clients eventually recover.
4. **Revocation.** After the staging operator confirms revocation and accounts for any earlier in-flight deliveries, classify a withheld control signal as a revoked drop. Flag every delivered or duplicate signal for a revoked control with `revoked: true`. Report ambiguous ordering separately and withhold acceptance. A revoked client must not pull protected data.

The worksheet requires a first delivery in fan-out, an authorized drop during disconnection, a reconnect during rolling restart and a withheld signal in revocation across the run. These coverage checks flag gaps for operator review. They cannot prove the event classifications.

## Reconcile and review

Populate each row's `finals` with one entry per authorized client. Assign consecutive integer aliases from 1 on each instance. Use pairs of a positive synthetic epoch alias and a nonnegative revision. Map each epoch consistently across clients. Obtain expected positions from the scenario's committed heads, independently of hints. Compare with the durable position after the final pull. Record an unavailable position explicitly as null.

```json
[
  {"client":1,"expected":[1,84],"observed":[1,84]},
  {"client":2,"expected":[1,84],"observed":null}
]
```

The [CLI](hint_worksheet.py) reads at most 8 MiB of UTF-8 JSON. It rejects extra keys, duplicate keys and mismatched client counts. It emits aggregate resource values and the [I2.6 summary](../docs/sol/I2.6.md), including nearest-rank p95 per instance. A revoked delivery invalidates that run even if latency looks good. Exit 2 means invalid input, 1 means findings, and 0 means the worksheet checks found no issue. Review latency, resource limits, restart timing and load adequacy independently. Keep any findings alongside the operator record. Exit 0 grants no authorization and cannot establish staging acceptance.

Run `python -m unittest discover -s deploy -p test_hint_worksheet.py -v` for synthetic CLI cases. Removing these files withdraws the helper. For a failed staging exercise, the operator should disable hints and restart the host, preserving normal pulls, cursors and receipts. No migration.
