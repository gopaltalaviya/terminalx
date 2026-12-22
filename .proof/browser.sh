#!/usr/bin/env bash
node scripts/webkit/run-all.mjs attachment-preview attention-approvals changes-design changes-review chat-controls chat-tables diff-options editor-toolbar file-tab finished-toast helper-titles intro-slides notifications-off sidebar-scroll tab-strip  > "$RUNNER_TEMP/w.log" 2>&1
grep -E "^(FAIL |FAILED: )" "$RUNNER_TEMP/w.log" | sort -u | cut -c1-200
echo "BROWSER DONE"
