#!/usr/bin/env bash
set -euo pipefail

dir="${RUNNER_TEMP:?}/hamrah-robolectric"
artifact="android-all-instrumented-15-robolectric-12650502-i7.jar"
resource="org/robolectric/android-all-instrumented/15-robolectric-12650502-i7/$artifact"
sha512="87bdd0341838f5f630e1ff412ab29cb2f06e0f8cb7751f14679d11b4ee6084873001f8f6a8581ae6e139fa7c9a654b632412827430f984ebecc3c2588674f7e7"

verify() {
  printf '%s  %s\n' "$sha512" "$1" | sha512sum --check --status
}

mkdir -p "$dir"
if [[ ! -f "$dir/$artifact" ]] || ! verify "$dir/$artifact"; then
  temporary=$(mktemp "$dir/download.XXXXXX")
  trap 'rm -f -- "$temporary"' EXIT
  for repository in https://repo.maven.apache.org/maven2 https://repo1.maven.org/maven2; do
    if curl --fail --silent --show-error --location --retry 3 --retry-all-errors \
      --connect-timeout 10 --max-time 120 --retry-max-time 150 \
      --output "$temporary" "$repository/$resource" && verify "$temporary"; then
      mv -- "$temporary" "$dir/$artifact"
      break
    fi
  done
  if [[ ! -f "$dir/$artifact" ]] || ! verify "$dir/$artifact"; then
    echo "Could not retrieve the checksum-verified Robolectric SDK." >&2
    exit 1
  fi
fi

printf 'HAMRAH_ROBOLECTRIC_SDK=%s\n' "$dir" >> "${GITHUB_ENV:?}"
