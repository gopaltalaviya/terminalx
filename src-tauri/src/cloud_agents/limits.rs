//! What a paired computer's queue of follow-ups knows about the usage limits
//! its tabs stand at. Whether a tab stands at one is read from its events each
//! time (`session_recovery::standing_limit`); kept here is only what they do
//! not say: what was refused ([`RunsOn`]), what a person decided since, and
//! what the devices that show the tab were last told.
use std::collections::HashMap;
use std::sync::Mutex;

use crate::session_recovery::{RunsOn, StandingLimit};

#[derive(Default)]
struct Tab {
    /// The refusal (its event) and what the agent ran on.
    refused: Option<(u64, RunsOn)>,
    /// The limit (its event) that holds nothing any more: another model or
    /// another login may have room.
    passed: Option<u64>,
    /// The follow-up a person sends now, whatever the limit.
    sent_now: Option<String>,
    /// Until when the tab's follow-ups wait.
    until: Option<i64>,
}

#[derive(Default)]
pub struct Limits(Mutex<HashMap<String, Tab>>);

impl Limits {
    fn with<T>(&self, tab_id: &str, f: impl FnOnce(&mut Tab) -> T) -> T {
        f(self.0.lock().unwrap_or_else(|e| e.into_inner()).entry(tab_id.to_string()).or_default())
    }

    /// A tab was refused at a limit while it ran on `on`.
    pub fn refused(&self, tab_id: &str, seq: u64, on: RunsOn) {
        self.with(tab_id, |tab| tab.refused = Some((seq, on)));
    }

    /// Whether follow-ups wait at the limit the tab stands at, and whether that
    /// is news to those who show it. `on` is what the tab would run on now.
    pub fn waits(&self, tab_id: &str, limit: Option<StandingLimit>, on: RunsOn) -> (bool, bool) {
        self.with(tab_id, |tab| {
            let until = limit.and_then(|limit| {
                match &mut tab.refused {
                    Some((seq, refused)) if *seq == limit.seq => {
                        if refused.changed_to(&on) { tab.passed = Some(limit.seq); }
                        refused.learn(&on);
                    }
                    // Not seen as it happened, as before a start: what it runs on now is taken for it.
                    refused => *refused = Some((limit.seq, on)),
                }
                (tab.passed != Some(limit.seq)).then_some(limit.ends_at_ms)
            });
            let news = tab.until != until;
            tab.until = until;
            (until.is_some(), news)
        })
    }

    /// Until when the tab's follow-ups wait, as last looked at.
    pub fn until(&self, tab_id: &str) -> Option<i64> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).get(tab_id).and_then(|tab| tab.until)
    }

    pub fn send_now(&self, tab_id: &str, follow_up_id: &str) {
        self.with(tab_id, |tab| tab.sent_now = Some(follow_up_id.to_string()));
    }

    /// Whether a person sends the first of `waiting` now. One that was taken
    /// back is forgotten.
    pub fn sends_now<'a>(&self, tab_id: &str, mut waiting: impl Iterator<Item = &'a str>) -> bool {
        self.with(tab_id, |tab| {
            let Some(id) = tab.sent_now.as_deref() else { return false };
            if waiting.next() == Some(id) { return true; }
            if !waiting.any(|held| held == id) { tab.sent_now = None; }
            false
        })
    }

    /// It went, or nothing waits any more.
    pub fn sent(&self, tab_id: &str) {
        if let Some(tab) = self.0.lock().unwrap_or_else(|e| e.into_inner()).get_mut(tab_id) {
            tab.sent_now = None;
        }
    }

    /// Forget the tabs that are no longer there.
    pub fn keep(&self, tabs: &[String]) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).retain(|tab_id, _| tabs.contains(tab_id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AT: StandingLimit = StandingLimit { seq: 7, ends_at_ms: 1_000 };

    fn on(model: &str, account: Option<&str>, who: Option<&str>) -> RunsOn {
        RunsOn { model: model.into(), account: account.map(Into::into), who: who.map(Into::into) }
    }
    fn login(name: &str) -> RunsOn { on("", Some("local"), Some(name)) }

    #[test]
    fn another_login_ends_the_wait_and_its_own_limit_begins_a_new_one() {
        let limits = Limits::default();
        limits.refused("t", 7, login("one"));
        assert_eq!(limits.waits("t", Some(AT), login("one")), (true, true));
        assert_eq!(limits.waits("t", Some(AT), login("one")), (true, false), "told once");
        assert_eq!(limits.until("t"), Some(1_000));
        assert_eq!(limits.waits("t", Some(AT), login("two")), (false, true));
        assert_eq!(limits.until("t"), None);
        assert_eq!(limits.waits("t", Some(AT), login("one")), (false, false), "what was let go stays so");
        limits.refused("t", 9, login("two"));
        assert_eq!(limits.waits("t", Some(StandingLimit { seq: 9, ..AT }), login("two")), (true, true));
        assert_eq!(limits.waits("t", None, RunsOn::default()), (false, true));
    }

    #[test]
    fn another_account_or_model_ends_the_wait_too() {
        for other in [on("", Some("added"), Some("one")), on("haiku", Some("local"), Some("one")), on("", Some("added"), None)] {
            let limits = Limits::default();
            limits.refused("t", 7, login("one"));
            assert!(!limits.waits("t", Some(AT), other.clone()).0, "{other:?}");
        }
    }

    /// A file that is being written reads as nothing for a moment. Taken for
    /// another login, it would use up a message.
    #[test]
    fn a_login_that_cannot_be_read_for_a_moment_is_no_change() {
        let limits = Limits::default();
        limits.refused("t", 7, login("one"));
        for unread in [on("", Some("local"), None), on("", None, None), login("one")] {
            assert!(limits.waits("t", Some(AT), unread.clone()).0, "{unread:?}");
        }
        assert!(!limits.waits("t", Some(AT), login("two")).0, "the one before was kept");
        // Not readable as it was refused: known from the next look on.
        let limits = Limits::default();
        limits.refused("t", 7, on("", None, None));
        assert!(limits.waits("t", Some(AT), login("one")).0);
        assert!(!limits.waits("t", Some(AT), login("two")).0);
    }

    #[test]
    fn a_limit_from_before_a_start_takes_what_runs_now_for_the_refused_one() {
        let limits = Limits::default();
        assert!(limits.waits("t", Some(AT), login("one")).0);
        assert!(!limits.waits("t", Some(AT), login("two")).0);
    }

    #[test]
    fn a_message_taken_back_and_a_closed_tab_are_forgotten() {
        let limits = Limits::default();
        limits.send_now("t", "b");
        assert!(!limits.sends_now("t", ["a", "b"].into_iter()), "another one is first");
        assert!(limits.sends_now("t", ["b", "a"].into_iter()));
        assert!(!limits.sends_now("t", ["a"].into_iter()));
        assert!(!limits.sends_now("t", ["b"].into_iter()), "it was taken back");
        limits.waits("t", Some(AT), RunsOn::default());
        limits.keep(&["u".to_string()]);
        assert_eq!(limits.until("t"), None);
        assert!(limits.0.lock().unwrap().is_empty());
    }
}
