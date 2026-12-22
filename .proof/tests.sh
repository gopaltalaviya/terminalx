#!/usr/bin/env bash
cd src-tauri; mkdir -p "$RUNNER_TEMP/x"
for n in 1 2 3 4 5 6; do
  cargo nextest run --archive-file "$RUNNER_TEMP/lib.tar.zst" --workspace-remap . --extract-to "$RUNNER_TEMP/x" --extract-overwrite --retries 0 --no-fail-fast -E 'test(privacy_covers_identity_and_issue_entry_points) | test(codex_automation_fails_if_the_server_exits) | test(structured_stdio_attention_resolves)' > "$RUNNER_TEMP/o.log" 2>&1
  grep -oE "(PASS|FAIL) +\[[^]]*\] .*" "$RUNNER_TEMP/o.log" | sort -u | sed -E 'test(privacy_covers_identity_and_issue_entry_points) | test(codex_automation_fails_if_the_server_exits) | test(structured_stdio_attention_resolves)'$n' /'
done
echo RUST-DONE
