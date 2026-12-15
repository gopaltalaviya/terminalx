# One status mark everywhere, picker and AI Editor additions, swarm worktree safety and Windows fixes

Branch `ui/unified-status-picker-writing-and-swarm-fixes`, synced with `main` at `0534b8fd6`. Where `main` already had the same feature (the shared model picker, the Favourites store, the cross-agent switch dialog, the AI Editor, the swarm protocol and `WorkingIndicator`), `main`'s version is the base and this branch only adds what it lacked.

## 1. One status mark (status)

- **Problem:** loading, working and queued states were drawn about five different ways: spinning loaders, spinning refresh icons, pulsing dots, and an amber spinner that read as "needs you".
- **Fix:** one four-dot mark in every status and processing place. The dots light in turn, and nothing spins. Pace follows the state, colour follows meaning, and size follows the place. Reduced motion shows the still shape.
  - Every spinner, spinning icon and pulsing status dot is replaced (over 500 places), including the ones `main`'s newer screens added: Bots, cloud VMs, the computer panel, the command palette, tool cards, swarm, runs and the browser.
  - With the experimental matrix indicator on, every "working" mark draws the grid, not only the places built on `WorkingIndicator`.
  - A guard test blocks spinners and pulsing status dots from coming back. Skeletons, progress bars and the recording dot are allowed.
- **New signals:** Processing, Queued and Offline in the sidebar row and the chat.
- **Unread** is a bold title read out as "Unread.", not a coloured dot.
- **Clean-up markers:** the merged-workspace clean-up line and a kept merged workspace's tick are neutral, not the needs-you colour.
- **Window controls** show in a running session with the side panel open.
- **Running markers** use the mark everywhere: tab strip, floating window, dashboard, machine sessions, cloud agents, project rail, Latest, and the "N tasks running" button.

## 2. Model picker additions on the shared picker (picker)

`main`'s `AgentModelMenu`, Favourites store and `CrossAgentSwitchDialog` are used as they are. This branch adds:

- **F stars the focused row**, and F again unstars it. Star buttons stay off the arrow-key path.
- **The same picker in the forms:** bot, schedule, issue pipeline, run and "Chat with…". Another agent's favourites show in a form that keeps one agent but can't be picked there.
- **A refused model switch says why** (blocked or locked), instead of doing nothing.
- **A remote empty tab is replaced in place** when the agent changes.
- **A recovery retry keeps the chosen effort.**

## 3. AI Editor and composer (writing)

`main`'s AI Editor is used as it is. This branch adds:

- **The status mark while the AI Editor checks:** the four dots, not a spinner.
- **Copy goes through the app's clipboard helper.**
- **Shift+Tab offers Plan only where the agent supports it.**
- **"Send now" wording** on the follow-up menu, with no "Interrupt".

## 4. App consistency (app)

- **Copy:** every copy button uses the app's clipboard helper, with a guard test. This includes the skills code-block copy and the browser's copy-URL.
- **Labels:** one permission label table; Stop / Stop session / Send now; "session" wording, including "Sessions with ‹bot›" and "No sessions yet".
- **Windows paths:** shared basename and absolute-path checks, so sent Windows files preview and open, and folder names show correctly.
- **Smaller fixes:**
  - Cancel on a sending message.
  - Past-time "Once" automations.
  - Closing all tabs.
  - Edit-message rewind.
  - Undo file counts.
  - Toasts over the composer.
  - Settings search and Escape.
  - The side-question entry.
  - Turn links.
  - The footer Pull requests button.
  - The archived view.
  - Element notes.
  - Links opening in the right session's panel.
  - Editor highlighting for PowerShell, C#, Dockerfile, .env and ini.
  - The Jira, skill-install, proxy and cached-diff screens.

## 5. Backend: swarm worktree safety, attribution and Windows (backend)

These came from a security review, re-checked after the fixes. Every row has a test. Tests marked ✱ were run against the code before the fix and failed there.

| Risk | Fix | Test |
|---|---|---|
| Killing a swarm worker could delete uncommitted files when the user's git config hides untracked files | Removal happens only after a clean check that doesn't depend on git settings: all untracked and ignored files counted, fsmonitor and untracked cache off, assume-unchanged and skip-worktree counted as work. No forced remove. | `killing_a_branch_worker_keeps_its_files_whatever_the_repository_config_hides` ✱ |
| The worker could write after the clean check | The worker's turn is stopped first, then the folder is checked and removed | `killing_a_worker_stops_its_turn_before_its_worktree_is_checked` ✱ |
| Re-adding a member could force-remove an existing worktree | An existing folder is never removed | `reusing_a_killed_branch_workers_name_never_removes_the_work_it_left` |
| Killing in share mode could remove another worker's worktree | Only the worker's own `worktrees/‹name›` folder is touched | `killing_a_share_worker_never_removes_another_workers_worktree` |
| A spawn and a wake at the same time could exceed the member cap | The cap is counted under the board write lock, and a leased wake holds its slot | `a_spawn_counts_the_slot_of_a_wake_already_leased_to_a_finished_worker` ✱ |
| `swarm_wait` catch-up was unbounded | At most 100 messages per catch-up, with a `more` flag | `swarm_wait_hands_back_a_bounded_batch_and_keeps_the_rest_unread` ✱ |
| An agent could delete its own worktree and session | `worktrees.delete` knows the caller and refuses the agent's own session | `an_agent_never_deletes_the_worktree_its_own_session_works_in` ✱ |
| An agent could stop, close, delete or archive its own session through the runtime commands | An agent identified by its tab token can't stop, close, delete, reset or archive its own session through any runtime or control command, and can't run person-only commands | `a_tab_token_agent_cannot_stop_close_or_delete_its_own_session`, `a_tab_token_agent_cannot_run_person_only_commands` |
| A swarm root could be any folder, such as the home folder | The swarm root must exist and be the top of a git work tree, on every route that sets it | `a_swarm_root_must_be_the_top_of_a_git_work_tree` ✱ |
| A failed or unfinished stop still led to worktree removal | A killed worker is stopped and waited for, up to 10 s. If the stop fails or the process doesn't exit, the worktree is kept and reported as kept. | `a_worker_whose_stop_fails_keeps_its_worktree` ✱, `a_worker_still_running_after_its_stop_keeps_its_worktree` ✱ |
| The swarm pump could deadlock against a tab lock | The pump reads tab states before it takes the board lock | `the_pump_reads_tab_states_before_it_takes_the_board_lock` ✱ |
| `read_board` returned the whole board when no limit was given | At most 100 messages by default, with a `more` flag; explicit limits unchanged | `mcp_read_board_caps_messages_by_default_and_keeps_an_explicit_limit` ✱ |
| A non-ASCII swarm id crashed branch naming | Swarm ids are sliced by whole characters | `a_swarm_branch_name_takes_whole_characters_of_a_non_ascii_id` ✱ |
| Windows system tools could be found on PATH, or through a `SystemRoot` the environment controls | `cmd`, `clip`, `taskkill`, `powershell` and `schtasks` run from the OS's System32 only. The PATH search never reads the current folder or relative entries. | `system_tools_ignore_a_system_root_set_in_the_environment` ✱, `windows_provider_runs_powershell_by_its_full_system_path` ✱ |
| `manage_swarm` read a worker's `cwd` as the swarm's root | `cwd` names only the worker's folder, and `root_dir` the swarm's | `mcp_manage_swarm_cwd_names_a_workers_folder_never_the_swarms_root` ✱ |

Also:

- **Stale requests:** a new message no longer interrupts the provider while background tasks or subagents run. Stale requests are declined one by one, and nothing is cleared while steering a live turn.
- **MCP questions:** a closed turn tells a waiting MCP question it was cancelled at once. Question choices keep their labels.
- **Sidebar task counts:** sidebar rows count the background tasks the chat shows.
- **Stop logging:** a stop the user didn't ask for logs at warn level.
- **Windows:**
  - clipboard paste keeps non-ASCII names, and copy uses UTF-16
  - system tools start without a console window
  - Mac-only words are replaced with platform words
  - program matching ignores case, separators and `.exe`
  - found projects drop the `\\?\` prefix
- **Integrations:**
  - Slack wake refusals show on the bot.
  - File DMs wake duties.
  - Jira shows the real error.
  - A per-project forge override covers self-hosted GitLab.
  - Remote Dev Proxy sessions close with their session.
- **Phone:** a worker added from the phone works in the swarm's own folder.
- **Windows clippy:** two lints in code that recently landed on `main` failed Windows clippy: the pty resource-exhaustion check and the sidecar copy in `build_paths.rs`. Both are restructured here with the same behaviour on every platform.

## 6. Phone app (mobile)

- **Damaged credential:** the app keeps reconnecting after a damaged stored credential and asks to pair again.
- **Android 13+ notifications:** notification channels exist before the permission prompt, so the prompt appears.
- **Host-list backups:** a backup slot that can't be read is never written over.
- **Cleartext guard:**
  - It pins every raw network call to the reviewed modules, and pins the exact cleartext URL each vetted file may hold.
  - It catches `fetch` called through an object.
  - It catches a socket constructor chosen at run time.

## Before / After

Captured with the repo's Playwright WebKit suite (`scripts/webkit/pr-unified-status-picker.mjs`) on built `dist/` with mocked backend data. Before is untouched `main` `fb1bd360c` in capture-only mode; after is this branch with every assertion on. Same viewport, same data, Dark and Light.

| Scene | Theme | Before (main) | After (this branch) |
|---|---|---|---|
| Every state of the one status mark | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/01-status-mark-states-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/01-status-mark-states-dark.png" width="420"> |
| Every state of the one status mark | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/01-status-mark-states-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/01-status-mark-states-light.png" width="420"> |
| Loading and processing places | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/02-processing-places-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/02-processing-places-dark.png" width="420"> |
| Loading and processing places | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/02-processing-places-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/02-processing-places-light.png" width="420"> |
| Sidebar rows: working, queued, offline, unread, clean-up | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/03-sidebar-rows-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/03-sidebar-rows-dark.png" width="420"> |
| Sidebar rows: working, queued, offline, unread, clean-up | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/03-sidebar-rows-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/03-sidebar-rows-light.png" width="420"> |
| Tab strip running marks | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/04-tab-strip-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/04-tab-strip-dark.png" width="420"> |
| Tab strip running marks | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/04-tab-strip-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/04-tab-strip-light.png" width="420"> |
| N tasks running button | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/04-tasks-running-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/04-tasks-running-dark.png" width="420"> |
| N tasks running button | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/04-tasks-running-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/04-tasks-running-light.png" width="420"> |
| Window controls, running session, side panel open | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/05-window-controls-panel-open-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/05-window-controls-panel-open-dark.png" width="420"> |
| Window controls, running session, side panel open | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/05-window-controls-panel-open-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/05-window-controls-panel-open-light.png" width="420"> |
| Model picker in a running chat | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/06-picker-running-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/06-picker-running-dark.png" width="420"> |
| Model picker in a running chat | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/06-picker-running-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/06-picker-running-light.png" width="420"> |
| F stars the focused row | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/06-picker-running-f-starred-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/06-picker-running-f-starred-dark.png" width="420"> |
| F stars the focused row | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/06-picker-running-f-starred-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/06-picker-running-f-starred-light.png" width="420"> |
| Picking another agent's model | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/07-other-agent-choice-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/07-other-agent-choice-dark.png" width="420"> |
| Picking another agent's model | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/07-other-agent-choice-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/07-other-agent-choice-light.png" width="420"> |
| AI Editor while it checks | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/08-ai-editor-running-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/08-ai-editor-running-dark.png" width="420"> |
| AI Editor while it checks | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/08-ai-editor-running-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/08-ai-editor-running-light.png" width="420"> |
| AI Editor result with per-change Accept/Reject | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/08-ai-editor-result-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/08-ai-editor-result-dark.png" width="420"> |
| AI Editor result with per-change Accept/Reject | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/08-ai-editor-result-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/08-ai-editor-result-light.png" width="420"> |
| Follow-up menu: Send now | Dark | _not reachable on main_ | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/09-follow-up-send-now-picked-dark.png" width="420"> |
| Follow-up menu: Send now | Light | _not reachable on main_ | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/09-follow-up-send-now-picked-light.png" width="420"> |
| Toasts in a short window | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/10-toasts-short-window-380-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/10-toasts-short-window-380-dark.png" width="420"> |
| Toasts in a short window | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/10-toasts-short-window-380-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/10-toasts-short-window-380-light.png" width="420"> |
| Windows file paths in a sent message | Dark | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/11-windows-path-files-dark.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/11-windows-path-files-dark.png" width="420"> |
| Windows file paths in a sent message | Light | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/before/11-windows-path-files-light.png" width="420"> | <img src="https://raw.githubusercontent.com/gopaltalaviya/terminalx/606a0508044c9ef13f570df8804326011a232485/unified-status-picker-writing/after/11-windows-path-files-light.png" width="420"> |

## Same-pattern sweep

- **Spinners and pulses:** `grep -E "\b(Loader2|LoaderCircle)(Icon)?\b|animate-spin\b|animate-pulse"` over non-test `src/` finds no status use. The guard test enforces this, and skeletons, progress bars and the recording dot are allow-listed with reasons.
- **Direct clipboard writes:** none remain outside the helper, and a guard test enforces it.
- **Working marks:** every working mark follows the matrix experiment because `StatusPinwheel` handles it itself.
- **Clean-up and kept-workspace markers:** both are neutral; no other merged or clean-up marker uses the warning colour.
- **Windows tools:** System32 resolution is used in every place that started `cmd`, `clip`, `taskkill`, `powershell` or `schtasks`, including `win/fs.rs` and `harness/setup.rs`.

## How it was checked

All results below are on `19a83f273` (this branch synced with `main` `0534b8fd6`), on Windows 11. The screenshots come from `47e8524bc`; every commit after it changes only backend code or `main`'s cloud-desktop and browser screens, which no scene shows.

| Check | Command | Result |
|---|---|---|
| Types (desktop) | `tsc --noEmit -p .` | 0 errors |
| Types (phone) | `cd mobile && tsc --noEmit -p .` | 0 errors |
| Type scale | `pnpm lint:type-scale` | passed, 639 TSX files |
| Desktop tests | `vitest run` | 935 files: 11,295 passed, 19 skipped; 1 timed out under full load (`scripts/computer-macos-identity.test.mjs`, which also times out on `main` and passes alone in under a second) |
| Phone tests | `cd mobile && vitest run` | 2,644 passed, 2 skipped, 0 failed |
| Clippy | `cargo clippy --all-targets -- -D warnings` | clean |
| New Rust tests | `cargo test --lib -- <names>` | all pass; each ✱ test failed on the code before its fix |
| Rust lib tests | `cargo test --lib` | 4,406 + 32 passed (the 32 network-server tests run as their own group); 17 failed, all listed below |
| Build | `pnpm build` | passed |
| WebKit proof | `node scripts/webkit/pr-unified-status-picker.mjs` | 11 of 11 scenes passed, Dark and Light |

## Known failures that also fail on `main`

These fail on untouched `main` `fb1bd360c` too, or come from this machine's own setup. This branch doesn't touch them.

- **Fail on `main` too (10):** `attachments::…ephemeral_macos_screenshot_drop…`, `cloud_agent_client::s14_path_traversal_tests::valid_id_rejects…`, `harness::codex::home::…hooks_codex_calls_trusted`, `hooks::tests::a_frame_over_the_named_pipe_is_its_clients`, `hooks::tests::named_pipe_serves_authenticated_control_and_hook_frames`, `pairing::host_binding::…closed_control_channel…`, `phone::phase3_automations::…residents_list…`, three `phone::rpc::tests::…`.
- **New test on `main` that fails on Windows (1):** `session::watch_tests::codex_automation_opens_unapproved_worktrees_without_granting_folder_trust`. It writes a Windows path into a TOML key as a multi-line literal string, which TOML doesn't allow for keys.
- **This machine's setup (6):**
  - The three `transfer::git_bundle` tests expect `\n` line endings, but this machine's Git converts line endings (`core.autocrlf=true` system-wide).
  - `terminal_host::pty_wiring_tests::shell_pty_persists_encrypted_snapshot…` compares a working-folder path the shell reports.
  - `session::account_launch_tests::a_codex_tab_on_an_added_account…` and `session::watch_tests::session_watch_batch_6` fail the same way on `main` from before this branch.
- **Timing under full-suite load:** `automations::precheck::tests::automation_precheck_batch_1` and `LiveSwarmBoard`'s "Needs you" test passed every time they ran alone, on this branch and on `main`.

## Known limitation

- **Windows callers without a tab token:** on Windows, a process that calls the control channel without a tab token is treated as a person, so the app window and a person's own CLI can never be locked out. An agent that drops its tab token is therefore not held to the agent checks above on Windows. Unix already places such a caller by process. A reliable Windows equivalent needs an OS-level design, such as Windows job objects for agent processes, and is left for a follow-up.

## Notes for reviewers

- **Where it was checked:** every check here ran on Windows 11, so the unix-only code paths are compiled first by this PR's macOS and Linux CI. The real app (`pnpm tauri:dev`) and the phone app on a device haven't been clicked through yet. The screenshots come from the WebKit harness with mocked backend data.

- **Member cap:** a worker parked in the middle of a task keeps its slot, and a worker that reported `[done]` frees it. `main`'s cap test now posts `[done]` before parking.
- **Mobile commit wording:** the commit "fix(mobile): never write over a host-list backup slot…" describes its guard-test change loosely. The cleartext-guard bullet in section 6 above is the accurate description.
