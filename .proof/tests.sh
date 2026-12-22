#!/usr/bin/env bash
cd src-tauri; mkdir -p "$RUNNER_TEMP/x"
for n in $(seq 10); do
  cargo nextest run --archive-file "$RUNNER_TEMP/lib.tar.zst" --workspace-remap . --extract-to "$RUNNER_TEMP/x" --extract-overwrite --retries 0 --no-fail-fast -E 'test(privacy_covers_identity_and_issue_entry_points)' > "$RUNNER_TEMP/o.log" 2>&1
  echo "RUN $n exit $? $(awk '/ (PASS|FAIL|TIMEOUT) \[/{print $1, $NF; exit}' "$RUNNER_TEMP/o.log")"
done
# As in CI: beside the rest of its part, which keeps every core busy.
for n in 1 2 3; do
  cargo nextest run --archive-file "$RUNNER_TEMP/lib.tar.zst" --workspace-remap . --extract-to "$RUNNER_TEMP/x" --extract-overwrite --retries 0 --no-fail-fast --profile ci --partition count:4/4 > "$RUNNER_TEMP/o.log" 2>&1
  echo "PART $n: $(grep -oE 'Summary \[.*' "$RUNNER_TEMP/o.log" | head -1) $(grep -E '(PASS|FAIL|TIMEOUT) +\[.*privacy_covers_identity' "$RUNNER_TEMP/o.log" | awk '{print $1; exit}')"
  grep -E '(FAIL|TIMEOUT) +\[' "$RUNNER_TEMP/o.log" | awk '{print "PART-FAIL", $NF}' | sort -u
done
echo RUST-DONE
