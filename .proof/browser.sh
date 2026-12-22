#!/usr/bin/env bash
for n in 1 2 3 4; do node scripts/webkit/run-all.mjs chat-controls > "$RUNNER_TEMP/w.log" 2>&1 && echo "CHAT-CONTROLS $n ok" || { echo "CHAT-CONTROLS $n failed"; grep -E "^FAIL " "$RUNNER_TEMP/w.log" | sort -u | cut -c1-160; }; done
