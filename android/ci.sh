#!/usr/bin/env bash
# Runs Gradle and names the cause of a failure as a CI annotation. Full logs of a public run need a GitHub login.
set -uo pipefail
cd "$(dirname "$0")"
log="${RUNNER_TEMP:-/tmp}/gradle.log"
# A download can fail for a moment. Only that is tried again, never a compile error or a failed test.
offline='was not found in any of the following sources|Could not (resolve|GET|HEAD|download) '
# The pause grows, because an outage can outlast a short one.
for attempt in 1 2 3 4 5; do
  rm -rf app/build/test-results
  ./gradlew --no-daemon "$@" 2>&1 | tee "$log"
  code=${PIPESTATUS[0]}
  if [[ $code == 0 || $attempt == 5 || -d app/build/test-results ]] || ! grep -qE "$offline" "$log"; then break; fi
  echo "::warning title=Gradle::A download failed. Trying again."
  sleep "$((${RETRY_SECONDS:-30} * attempt))"
done
if [[ $code != 0 ]]; then
  python3 - "$log" <<'PY'
import pathlib
import sys
import xml.etree.ElementTree as xml

def report(title, text):
    text = text[:1500].replace("%", "%25").replace("\r", "").replace("\n", "%0A")
    print(f"::error title={title.replace(':', ' ').replace(',', ' ')}::{text}")

failed = [(case, node) for file in pathlib.Path("app/build/test-results").rglob("*.xml")
          for case in xml.parse(file).iter("testcase") for node in case if node.tag in ("failure", "error")]
for case, node in failed[:8]:
    report(f"{case.get('classname')} {case.get('name')}", node.text or node.get("message") or "")
if not failed:
    log = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8", errors="replace")
    report("Gradle", log[max(log.find("* What went wrong"), 0):] if "* What went wrong" in log else log[-1500:])
PY
fi
exit "$code"
