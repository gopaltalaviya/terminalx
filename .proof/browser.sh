#!/usr/bin/env bash
pnpm exec vitest run scripts/tauri-commands-contract.test.mjs scripts/settings-preference-enums.test.mjs 2>&1 | grep -aE "FAIL  |Tests  " | sort -u
for c in issue-session intro-slides; do node scripts/webkit/run-all.mjs $c > "$RUNNER_TEMP/w.log" 2>&1 && echo "BROWSER $c ok" || echo "BROWSER $c failed"; done
