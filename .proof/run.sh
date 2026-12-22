#!/usr/bin/env bash
# One build; every new test with all fixes on, then each with only its own fix off.
set -u
cd src-tauri
A="$RUNNER_TEMP/lib.tar.zst"
mkdir -p "$RUNNER_TEMP/x"
run() { cargo nextest run --archive-file "$A" --workspace-remap . --extract-to "$RUNNER_TEMP/x" --extract-overwrite --no-fail-fast --retries 0 -E "$1" > "$RUNNER_TEMP/out.log" 2>&1; }
T='test(a_chats_live_agent_is) | test(a_model_or_effort_picked_for) | test(a_model_picked_during_a_claude) | test(what_a_chats_agent_had_said) | test(a_workspace_serves_) | test(a_codex_chat_starts_its_next) | test(taking_the_wheel_again_does_not) | test(the_machines_own_services) | test(an_agent_whose_tab_is_stopped) | test(a_claude_chat_resumes_only) | test(a_chat_with_a_background_task) | test(listing_the_tabs_never) | test(stopping_a_chat_settles) | test(ending_an_idle_chats) | test(the_default_model_written)'
bad=0
run "$T"; code=$?; grep -E "Summary|PASS|FAIL" "$RUNNER_TEMP/out.log" | sort -u
echo "ALL FIXES ON: exit $code"; [ $code -eq 0 ] || { bad=1; tail -40 "$RUNNER_TEMP/out.log"; }
# Nothing below means anything unless the tests ran at all.
[ $code -eq 0 ] || [ $code -eq 100 ] || exit 1
while read -r off test; do
  PROOF_OFF=$off run "test($test)"; code=$?
  why=$(grep -A1 "panicked at" "$RUNNER_TEMP/out.log" | tail -1 | cut -c1-170)
  if [ $code -eq 100 ]; then echo "PROVED  $off off -> $test fails: $why"; else echo "NOT PROVED  $off off -> $test exit $code"; bad=1; fi
done <<'LIST'
running a_chats_live_agent_is
outdated a_model_or_effort_picked_for
waits a_model_picked_during_a_claude
partial what_a_chats_agent_had_said
worktree a_workspace_serves_the_worktree
codex a_codex_chat_starts_its_next
lease taking_the_wheel_again_does_not
ports the_machines_own_services
leak an_agent_whose_tab_is_stopped
resume a_claude_chat_resumes_only
background a_chat_with_a_background_task
tab-list listing_the_tabs_never
tab-lease listing_the_tabs_never
stop-settles stopping_a_chat_settles
unread ending_an_idle_chats
default-model the_default_model_written
LIST
exit $bad
