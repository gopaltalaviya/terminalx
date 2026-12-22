"""Gives every fix its own off switch (PROOF_OFF=<name>), so one build shows each test with and without its fix."""
def sub(path, pairs):
    text = open(path, encoding="utf-8").read()
    for old, new in pairs:
        assert text.count(old) == 1, (path, text.count(old), old[:80])
        text = text.replace(old, new)
    open(path, "w", encoding="utf-8", newline="\n").write(text)
S = "src-tauri/src/"
off = lambda name: f'crate::proof_off("{name}")'
lib = open(S + "lib.rs", encoding="utf-8").read()
open(S + "lib.rs", "w", encoding="utf-8", newline="\n").write(lib + '\npub(crate) fn proof_off(name: &str) -> bool { std::env::var("PROOF_OFF").is_ok_and(|off| off == name) }\n')
sub(S + "session.rs", [
    ("        rt.child.is_some() || self.tab_process_alive(rt)\n", f'        rt.child.is_some() || if {off("running")} {{ matches!(&rt.engine, Engine::Cli(cli) if self.terminals.is_running(&cli.pane_id)) }} else {{ self.tab_process_alive(rt) }}\n'),
    ("                rt.status == TabStatus::InProgress || Self::structured_work_open(rt)\n", f'                !{off("waits")} && (rt.status == TabStatus::InProgress || Self::structured_work_open(rt))\n'),
    ("                if matches!(event, StructuredEvent::ProviderExited { .. }) {\n                    payloads.insert(0,", f'                if !{off("partial")} && matches!(event, StructuredEvent::ProviderExited {{ .. }}) {{\n                    payloads.insert(0,'),
    ("                        projects.as_deref().is_none_or(|root| found(", f'                        {off("resume")} || projects.as_deref().is_none_or(|root| found('),
    ("            || (matches!(rt.engine, Engine::StructuredStdio(_)) && Self::structured_work_open(rt))\n", f'            || (!{off("background")} && matches!(rt.engine, Engine::StructuredStdio(_)) && Self::structured_work_open(rt))\n'),
    ("                // What a changed model or effort waited for is over.\n                self.take_up_structured_settings(&mut rt);\n", f'                if !{off("stop-settles")} {{ self.take_up_structured_settings(&mut rt); }}\n'),
    ("        self.stop_with(session_id, tab_id, true)\n    }\n\n    /// [`Self::is_running`] without waiting", f'        self.stop_with(session_id, tab_id, !{off("unread")})\n    }}\n\n    /// [`Self::is_running`] without waiting'),
])
sub(S + "structured_chat/mod.rs", [
    ("        same(started_with) != same(wanted)\n    }\n", f'        if {off("default-model")} {{ return started_with != wanted; }}\n        !{off("outdated")} && same(started_with) != same(wanted)\n    }}\n'),
    ("            if entry.stopped.load(Ordering::SeqCst) {\n                Err(driver)", f'            if !{off("leak")} && entry.stopped.load(Ordering::SeqCst) {{\n                Err(driver)'),
])
sub(S + "structured_chat/codex_pool.rs", [("        self.protocol.lock().unwrap_or_else(|e| e.into_inner()).set_model(model);\n", f'        if !{off("codex")} {{ self.protocol.lock().unwrap_or_else(|e| e.into_inner()).set_model(model); }}\n')])
sub(S + "cloud_agents/mod.rs", [("        self.manager.busy_now(session_id, tab_id)\n", f'        if {off("tab-lease")} {{ self.busy(session_id, tab_id) }} else {{ self.manager.busy_now(session_id, tab_id) }}\n'), ("self.manager.pending_permissions_now();", f'if {off("tab-list")} {{ self.manager.pending_permissions() }} else {{ self.manager.pending_permissions_now() }};')])
sub(S + "remote/git.rs", [("    pub(super) fn workspace_worktree_of(&self, path: &Path) -> Option<String> {\n        if self.project {", f'    pub(super) fn workspace_worktree_of(&self, path: &Path) -> Option<String> {{\n        if self.project || {off("worktree")} {{')])
sub(S + "remote/collab.rs", [("        if !busy && !others {", f'        if !busy && !others && !{off("lease")} {{')])
sub(S + "remote/ports.rs", [("    listener.process.is_none() && VM_SERVICE_PORTS", f'    !{off("ports")} && listener.process.is_none() && VM_SERVICE_PORTS')])
print("switches in place")
