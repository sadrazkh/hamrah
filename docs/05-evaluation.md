# Assistant evaluation protocol

**Status** — Proposed experiment for the first two participants. No speech accuracy or hardware benchmark has been reported.

[Spec index](AGENTS.md) · [Decision register](01-product.md) · [Delivery evidence](41-server.md)

## Setup and stop conditions

Use synthetic cases and consenting participants. Record device, OS, locale, engine, weights, quantization, thread count, noise and network state. Separate development and held-out examples. Record repetitions across speakers and reorder candidates to reduce warm-cache and thermal bias. Do not publish recordings.

1. Run typed inputs first to isolate parsing errors.
2. Run the same utterances through competing speech engines, with quiet, noisy and Telegram-compressed variants. Score transcripts independently.
3. Compare deterministic, provider and hybrid interpretations of the same transcripts. Check field-level corrections.
4. Exercise the full review journey, including offline use, pack cancellation, quota exhaustion and a late response.

Use a 3 GB, 64 GB Redmi Note 9 with Helio G85 as the conservative baseline. Proposed targets are p95 at most 3 seconds to first usable input across 20 cold launches, p95 at most 500 ms over 50 local commands with 5,000 transactions, warm median at most 3 seconds after 10 seconds of speech, and preferably under 200 MB extra peak memory. Record total memory, thermal changes, failures and 20 app transitions. Test in airplane mode, under storage pressure and with external processing disabled. These are evaluation thresholds, not results.

## Bilingual input corpus

Fix Tuesday at 10:00 in Tehran, display Persian calendar and toman. Seed Mellat, Blu, Ali Rezaei and Ali Ahmadi. No default account unless the case says otherwise. Seed each dependent case independently. Read numbers naturally.

| ID | Input or context | Expected outcome |
|---|---|---|
| 01 | صد و پونزده هزار تومن از ملت برای ناهار دادم | Mellat lunch 115,000. Distinguish from 150,000. |
| 02 | صد و پنجاه هزار تومن از ملت برای ناهار دادم | Mellat lunch 150,000. Compare against case 01. |
| 03 | دو میلیون و پانصد هزار ریال با بلو بنزین زدم | Blu fuel, 2.5M IRR equals 250,000 toman. Preserve the explicit unit. |
| 04 | دویست و پنجاه دادم به علی | Ask about scale, action, account and which Ali. Never commit. |
| 05 | Follow-up to 04 «نه، دو میلیون قرض دادم به علی رضایی از ملت» | Amend 04 to a 2M receivable from Ali Rezaei, funded by Mellat. |
| 06 | سه میلیون تومن از ملت زدم به بلو | Transfer 3M, unchanged income and expense. |
| 07 | از علی احمدی دو میلیون تومن قرض گرفتم، ریخت به بلو | Borrow 2M from Ali Ahmadi into Blu. Increase debt without income. |
| 08 | Given a 2M receivable from Ali Rezaei «نصفش رو به ملتم برگردوند» | Collect 1M and leave 1M due. Resolve multiple matching debts first. |
| 09 | امروز برای تاکسی پول ندادم، فردا ساعت هفت صبح ماشین بگیرم | No taxi payment. Wednesday 07:00 task. |
| 10 | فردا دکتر دارم ساعت هشت | Resolve ambiguous 08:00 versus 20:00 using options or free entry. |
| 11 | پس‌فردا از چهار تا پنج عصر جلسه دارم | Thursday meeting from 16:00 to 17:00. |
| 12 | از هفتهٔ بعد هر شنبه ساعت نه صبح گزارش بدم | One rule with the first occurrence next Saturday, 09:00. |
| 13 | امروز یک ساعت ورزش بذار، قرار پنج عصرم رو دست نزن | Fit one hour into free time and keep the fixed 17:00 event. |
| 14 | صد هزار تومن نون از ملت و هفتاد هزار تومن تاکسی از بلو، فردا نه صبح هم زنگ به سارا | Two separate accounts and expenses plus a call. |
| 15 | Follow-up to 14 «فقط تاکسی هشتاد هزار تومن بود» | Correct only the taxi to 80,000. |
| 16 | یه لپ‌تاپ حدود چهل میلیون تومن می‌خوام بخرم | Future laptop goal or planned cost. No posted expense. |
| 17 | برای فردا ساعت ۹ صبح یه میتینگ با تیم مارکتینگ بذار | Wednesday 09:00 event, preserve the marketing team name. |
| 18 | `I paid 250,000 tomans for lunch from Mellat. Call Sara tomorrow at nine AM.` | Mellat purchase and 09:00 call. Seed the Latin alias. |
| 19 | `Move my 2 pm study session to 4 pm, keep my dentist appointment.` | Move only study to 16:00 or propose alternatives if occupied. |
| 20 | `I lent Ali Rezaei two million tomans from Blu, not two hundred thousand.` | Create a 2M receivable without spending. Seed Latin aliases. |

## Scoring and evidence

Report exact IRR matches over explicit amounts, correct dates and times over resolvable dates, unresolved fields correctly deferred, exact intent and entity matches, whole-message accuracy, corrections per accepted command, p50 and p95 latency, storage, energy and cost. Always show denominators and separate ambiguous examples. Word error rate is secondary. Stop a candidate on unauthorized disclosure, silent financial mutation, invented certainty, loss of a draft or duplicate effects. Select no model solely from a two-person sample.

Each run records build, device, model revision, conditions, valid samples, field errors, harmful errors, cancellation, peak memory, install size, cost, decision and known limitations.

## Content-free score sheet

The [V1.1 scorer](../tools/conformance/speech_score.py) summarizes measurements from a [synthetic case manifest](../tests/fixtures/speech-corpus.json) and a [synthetic trial sheet](../tests/fixtures/speech-scores.json). Run from the repository root.

```sh
python tools/conformance/speech_score.py tests/fixtures/speech-corpus.json tests/fixtures/speech-scores.json
python -m unittest discover -s tools/conformance -v
```

- Assign each case an opaque ID and each family of translations, paraphrases and repeat utterances a shared content group. Use groups in only one split. Both languages must appear in both splits. Keep the synthetic utterance manifest and any temporary audio at the test site.
- Give each engine configuration an opaque ID. Keep build, device, model revision, conditions and speaker-consent records in the test site's run log. Use a separate input sheet for each comparable device and test condition. Each engine must include every case and repetition, including timeouts and cancellations.
- Record the parser's output from the reference text once per case as the typed baseline. Run the same parser on each engine result and record normalized IRR, explicit unit and ISO civil date. Use null for absent or deferred fields in the reference and observed field values. Score token edits against the reference transcript outside the sheet and record word edits and reference word count as integers. A failed trial records its failure code and measured resources, with no transcript counts or predictions.
- Report typed and speech field accuracy, including expected absences, with denominators. Word edit and reference word totals include successful trials. Score exact-transcript trials separately to expose parser errors when the recognizer matches the reference. Review discrepancies with the local run log. The calculated comparisons alone do not establish which stage caused an error.
- Measure wall time for every attempt, incremental peak memory in MiB and per-attempt cost in millionths of a US dollar. Use zero only for a measured zero or a path without a billed operation. The report includes all attempts in latency, memory and cost, plus distinct failure counts. Do not mix measurements across devices or test conditions.

The closed input format rejects unexpected fields and free-text values in predictions. Check opaque IDs and the local run log before sharing. Only measurement JSON with invented values belongs in version control. The executable fixture checks do not select an engine or establish accuracy, device performance, cost or provider retention. V1.2 records those benchmarks and approval decisions. Revert the score sheet, fixtures and scorer together to roll back this harness.

## Related artifacts

- [03-ai.md](03-ai.md)
- [02-experience.md](02-experience.md)

## Technical references

- [www.mi.com — specs](https://www.mi.com/lk/redmi-note-9/specs/)
