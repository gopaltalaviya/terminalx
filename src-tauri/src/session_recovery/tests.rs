use std::sync::{Arc, Mutex};

use anyhow::{anyhow, Result};

use super::*;
use crate::events::{Payload, TurnStatus};
use crate::sink::{EventSink, Handler, ListenerId};

#[derive(Default)]
pub(super) struct MockDispatcher {
    pub(super) sent: Mutex<Vec<(String, String, String, bool)>>,
    pub(super) fail_next: Mutex<bool>,
    /// What was said of the timers of cut-off turns, in order.
    pub(super) timers: Mutex<Vec<(AutoResumeStatus, Option<String>)>>,
}

impl AutoResumeDispatcher for MockDispatcher {
    fn dispatch_auto_resume(&self, entry: &AutoResumeEntry, prompt: &str) -> Result<()> {
        let mut fail = self.fail_next.lock().unwrap();
        if *fail {
            *fail = false;
            return Err(anyhow!("provider still cooling down"));
        }
        self.sent.lock().unwrap().push((
            entry.session_id.clone(),
            entry.tab_id.clone(),
            prompt.to_string(),
            entry.is_swarm_worker,
        ));
        Ok(())
    }

    fn cut_off_timer(&self, entry: &AutoResumeEntry) {
        self.timers.lock().unwrap().push((entry.status, entry.cancel_reason.clone()));
    }
}

#[derive(Default)]
pub(super) struct RecordingSink {
    events: Mutex<Vec<(String, String)>>,
}

impl EventSink for RecordingSink {
    fn emit_raw(&self, event: &str, payload: Box<serde_json::value::RawValue>) {
        self.events
            .lock()
            .unwrap()
            .push((event.to_string(), payload.get().to_string()));
    }

    fn listen(&self, _event: &str, _handler: Handler) -> ListenerId {
        ListenerId::Event(0)
    }

    fn unlisten(&self, _id: ListenerId) {}
}

pub(super) fn temp_store_path(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "tx-auto-resume-test-{label}-{}.json",
        uuid::Uuid::new_v4().simple()
    ))
}

#[test]
fn extracts_structured_rate_limit_reset_timestamps() {
    let now = 1_790_000_000_000i64;

    // Epoch seconds on RateLimited
    let p_sec = Payload::RateLimited {
        status: Some("rejected".into()),
        resets_at: Some(1_790_003_600),
        window: Some("five_hour".into()),
        message: None,
    };
    let extracted = extract_rate_limit_reset(&p_sec, now).expect("should extract seconds");
    assert_eq!(extracted.resets_at_ms, 1_790_003_600_000);
    assert_eq!(extracted.window.as_deref(), Some("five_hour"));

    // Warning status does not arm auto-resume
    let p_warn = Payload::RateLimited {
        status: Some("allowed_warning".into()),
        resets_at: Some(1_790_003_600_000),
        window: Some("five_hour".into()),
        message: None,
    };
    assert!(extract_rate_limit_reset(&p_warn, now).is_none());

    // Error payload with JSON resetAt ISO-8601
    let p_iso = Payload::Error {
        message: r#"usage_limit_reached {"resetAt":"2026-12-22T12:00:00Z"}"#.into(),
        fatal: true,
        detail: None,
    };
    let iso_extracted = extract_rate_limit_reset(&p_iso, now).expect("should extract ISO");
    assert_eq!(
        iso_extracted.resets_at_ms,
        DateTime::parse_from_rfc3339("2026-12-22T12:00:00Z")
            .unwrap()
            .timestamp_millis()
    );

    // TurnCompleted error with retry-after seconds
    let p_retry = Payload::TurnCompleted {
        status: TurnStatus::Error,
        final_text: Some("429 Too Many Requests: rate_limit exceeded".into()),
        detail: Some("retry-after: 180".into()),
        head: None,
        duration_ms: None,
        usage: None,
        auth_failed: false,
    };
    let retry_extracted =
        extract_rate_limit_reset(&p_retry, now).expect("should extract retry-after");
    assert_eq!(retry_extracted.resets_at_ms, now + 180_000);
}

#[test]
fn waits_for_a_far_reset_and_dispatches_exact_continue_prompt_for_session_and_swarm() {
    let now = 1_800_000_000_000i64;
    let worker = AutoResumeWorker::new(None);
    let sink = Arc::new(RecordingSink::default());
    let dispatcher = Arc::new(MockDispatcher::default());
    worker.attach_runtime(sink.clone(), dispatcher.clone());

    // A weekly limit, five days off.
    let reset = now + 5 * 24 * 3600 * 1000;
    let entry = worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-cap".into(),
                tab_id: "tab-cap".into(),
                resets_at_ms: reset,
                window: Some("seven_day".into()),
                is_swarm_worker: true,
                swarm_id: Some("swarm-1".into()),
                worker_name: Some("worker-a".into()),
            },
            now,
        )
        .unwrap();
    assert!(!entry.capped);
    assert_eq!(entry.resume_at_ms, reset + RESET_SKEW_BUFFER_MS);
    assert_eq!(entry.status, AutoResumeStatus::Armed);
    assert!(entry.is_swarm_worker);

    // Not tried after a day, nor at any time before the reset.
    assert_eq!(worker.process_due(now + MAX_WAIT_MS), 0);
    assert_eq!(worker.process_due(reset), 0);
    // Fires right after it
    assert_eq!(worker.process_due(reset + RESET_SKEW_BUFFER_MS), 1);

    let sent = dispatcher.sent.lock().unwrap();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].2, AUTO_RESUME_PROMPT);
    assert_eq!(sent[0].2, "Continue where you left off.");
    assert!(sent[0].3);

    let after = worker.get("sess-cap", "tab-cap").unwrap();
    assert_eq!(after.status, AutoResumeStatus::Dispatched);
    assert_eq!(after.attempts_used, 1);
}

#[test]
fn a_snooze_never_brings_a_far_reset_nearer_and_an_unlikely_one_sets_no_timer() {
    let now = 1_800_000_000_000i64;
    let day = 24 * 3600 * 1000;
    let worker = AutoResumeWorker::new(None);
    let ask = |tab: &str, resets_at_ms: i64| ArmAutoResumeRequest {
        session_id: "sess-far".into(), tab_id: tab.into(), resets_at_ms, window: Some("seven_day".into()),
        is_swarm_worker: false, swarm_id: None, worker_name: None,
    };
    let armed = worker.arm_at(ask("weekly", now + 5 * day), now).unwrap();
    let snoozed = worker.snooze_at("sess-far", "weekly", None, now + 1_000).unwrap().unwrap();
    assert_eq!(snoozed.resume_at_ms, armed.resume_at_ms + DEFAULT_SNOOZE_MS);

    assert!(worker.arm_at(ask("unlikely", now + 400 * day), now).is_err());
    assert!(worker.get("sess-far", "unlikely").is_none());

    // Said as a length of time, it counts in full as well.
    assert_eq!(parse_reset_timestamp_from_text("usage limit, retry-after: 432000", now), Some(now + 5 * day));
    assert_eq!(parse_reset_timestamp_from_text("usage limit, retry-after-ms: 432000000", now), Some(now + 5 * day));
}

#[test]
fn enforces_bounded_retry_budget_and_resets_after_clean_turn() {
    let now = 1_800_000_000_000i64;
    let worker = AutoResumeWorker::new(None);
    let dispatcher = Arc::new(MockDispatcher::default());
    worker.attach_runtime(Arc::new(RecordingSink::default()), dispatcher.clone());

    for attempt in 0..MAX_AUTO_RESUMES_PER_WINDOW {
        let base = now + (attempt as i64) * 120_000;
        let armed = worker
            .arm_at(
                ArmAutoResumeRequest {
                    session_id: "sess-budget".into(),
                    tab_id: "tab-budget".into(),
                    resets_at_ms: base + 10_000,
                    window: Some("five_hour".into()),
                    is_swarm_worker: false,
                    swarm_id: None,
                    worker_name: None,
                },
                base,
            )
            .unwrap();
        assert_eq!(armed.status, AutoResumeStatus::Armed);
        assert_eq!(worker.process_due(base + 15_000), 1);
    }

    // 4th attempt hits budget cap and transitions to Exhausted without dispatching.
    let fourth_now = now + 500_000;
    let exhausted = worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-budget".into(),
                tab_id: "tab-budget".into(),
                resets_at_ms: fourth_now + 10_000,
                window: Some("five_hour".into()),
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
            },
            fourth_now,
        )
        .unwrap();
    assert_eq!(exhausted.status, AutoResumeStatus::Exhausted);
    assert_eq!(exhausted.attempts_used, MAX_AUTO_RESUMES_PER_WINDOW);
    assert_eq!(worker.process_due(fourth_now + 60_000), 0);
    assert_eq!(dispatcher.sent.lock().unwrap().len(), 3);

    // Clean turn completion clears budget for future turns.
    worker.on_turn_succeeded_at("sess-budget", "tab-budget", fourth_now + 70_000);
    assert!(worker.get("sess-budget", "tab-budget").is_none());

    let fresh = worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-budget".into(),
                tab_id: "tab-budget".into(),
                resets_at_ms: fourth_now + 80_000,
                window: None,
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
            },
            fourth_now + 75_000,
        )
        .unwrap();
    assert_eq!(fresh.status, AutoResumeStatus::Armed);
    assert_eq!(fresh.attempts_used, 0);
}

#[test]
fn persistence_prevents_double_fire_across_restarts() {
    let path = temp_store_path("idempotent-restart");
    let now = 1_800_000_000_000i64;

    {
        let worker = AutoResumeWorker::new(Some(path.clone()));
        let dispatcher = Arc::new(MockDispatcher::default());
        worker.attach_runtime(Arc::new(RecordingSink::default()), dispatcher.clone());

        worker
            .arm_at(
                ArmAutoResumeRequest {
                    session_id: "sess-persist".into(),
                    tab_id: "tab-persist".into(),
                    resets_at_ms: now + 5_000,
                    window: Some("five_hour".into()),
                    is_swarm_worker: false,
                    swarm_id: None,
                    worker_name: None,
                },
                now,
            )
            .unwrap();
        assert_eq!(worker.process_due(now + 10_000), 1);
        assert_eq!(dispatcher.sent.lock().unwrap().len(), 1);
    }

    // Reload from disk and verify already-dispatched timer NEVER double-fires.
    {
        let reloaded = AutoResumeWorker::new(Some(path.clone()));
        let dispatcher2 = Arc::new(MockDispatcher::default());
        reloaded.attach_runtime(Arc::new(RecordingSink::default()), dispatcher2.clone());
        assert_eq!(reloaded.process_due(now + 20_000), 0);
        assert_eq!(dispatcher2.sent.lock().unwrap().len(), 0);
        let entry = reloaded.get("sess-persist", "tab-persist").unwrap();
        assert_eq!(entry.status, AutoResumeStatus::Dispatched);
    }

    // Also simulate a crash mid-dispatch (`Dispatching` on disk): reload marks it Dispatched.
    {
        let crashed_state = PersistedState {
            version: 1,
            entries: vec![AutoResumeEntry {
                session_id: "sess-crash".into(),
                tab_id: "tab-crash".into(),
                dispatch_id: "ar-crashed-1".into(),
                status: AutoResumeStatus::Dispatching,
                resets_at_ms: now + 5_000,
                resume_at_ms: now + 7_000,
                armed_at_ms: now,
                updated_at_ms: now + 7_000,
                window: None,
                capped: false,
                attempts_used: 0,
                max_attempts: MAX_AUTO_RESUMES_PER_WINDOW,
                snooze_count: 0,
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
                cancel_reason: None,
                last_error: None,
                cut_off: None,
            }],
            dispatched_ids: vec!["ar-crashed-1".into()],
            own_turns: Default::default(),
        };
        write_persisted_atomic(&path, &crashed_state).unwrap();

        let recovered = AutoResumeWorker::new(Some(path.clone()));
        let dispatcher3 = Arc::new(MockDispatcher::default());
        recovered.attach_runtime(Arc::new(RecordingSink::default()), dispatcher3.clone());
        assert_eq!(recovered.process_due(now + 30_000), 0);
        assert_eq!(dispatcher3.sent.lock().unwrap().len(), 0);
        assert_eq!(
            recovered.get("sess-crash", "tab-crash").unwrap().status,
            AutoResumeStatus::Dispatched
        );
    }

    let _ = std::fs::remove_file(&path);
}

#[test]
fn snooze_cancel_manual_resume_and_account_switch_prevent_fire() {
    let now = 1_800_000_000_000i64;
    let worker = AutoResumeWorker::new(None);
    let dispatcher = Arc::new(MockDispatcher::default());
    worker.attach_runtime(Arc::new(RecordingSink::default()), dispatcher.clone());

    // Snooze pushes fire time forward and survives duplicate rate-limit event for same window
    let armed = worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-snooze".into(),
                tab_id: "tab-1".into(),
                resets_at_ms: now + 60_000,
                window: Some("five_hour".into()),
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
            },
            now,
        )
        .unwrap();
    let snoozed = worker
        .snooze_at("sess-snooze", "tab-1", Some(10 * 60_000), now + 1_000)
        .unwrap()
        .unwrap();
    assert_eq!(snoozed.status, AutoResumeStatus::Snoozed);
    assert_eq!(snoozed.snooze_count, 1);
    assert_eq!(snoozed.resume_at_ms, armed.resume_at_ms + 10 * 60_000);

    // Duplicate event for same window preserves snooze state & dispatch_id
    let rearmed = worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-snooze".into(),
                tab_id: "tab-1".into(),
                resets_at_ms: now + 60_000,
                window: Some("five_hour".into()),
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
            },
            now + 2_000,
        )
        .unwrap();
    assert_eq!(rearmed.dispatch_id, snoozed.dispatch_id);
    assert_eq!(rearmed.status, AutoResumeStatus::Snoozed);

    // Does not fire at original reset time
    assert_eq!(worker.process_due(armed.resume_at_ms + 1_000), 0);

    // Account switch cancels it cleanly
    worker.on_account_switched("sess-snooze", "tab-1");
    assert_eq!(
        worker.get("sess-snooze", "tab-1").unwrap().status,
        AutoResumeStatus::Cancelled
    );
    assert_eq!(worker.process_due(snoozed.resume_at_ms + 1_000), 0);

    // Manual resume cancels another armed tab
    worker
        .arm_at(
            ArmAutoResumeRequest {
                session_id: "sess-manual".into(),
                tab_id: "tab-2".into(),
                resets_at_ms: now + 30_000,
                window: None,
                is_swarm_worker: false,
                swarm_id: None,
                worker_name: None,
            },
            now,
        )
        .unwrap();
    worker.on_manual_resume_at("sess-manual", "tab-2", now + 5_000);
    let manual = worker.get("sess-manual", "tab-2").unwrap();
    assert_eq!(manual.status, AutoResumeStatus::Cancelled);
    assert_eq!(manual.cancel_reason.as_deref(), Some("manual_resume"));
    assert_eq!(worker.process_due(now + 60_000), 0);
    assert_eq!(dispatcher.sent.lock().unwrap().len(), 0);
}

/// A chat's events, one a second from `at`.
fn said(at: &str, payloads: Vec<Payload>) -> Vec<AgentEvent> {
    let at = DateTime::parse_from_rfc3339(at).unwrap();
    payloads.into_iter().enumerate().map(|(index, payload)| AgentEvent {
        id: format!("event-{index}"), session_id: "s".into(), tab_id: "t".into(), harness: "claude".into(), seq: index as u64 + 1,
        ts: (at + chrono::Duration::seconds(index as i64)).to_rfc3339(), message_ts: None, prompt_request_id: None, subagent: None, payload,
    }).collect()
}
fn asked() -> Payload {
    serde_json::from_value(serde_json::json!({ "type": "user_message", "text": "Go on" })).unwrap()
}
fn refused(resets_at: Option<i64>, message: Option<&str>) -> Payload {
    Payload::RateLimited { status: Some("rejected".into()), resets_at: resets_at.map(|at| at as u64), window: None, message: message.map(String::from) }
}
fn ended(status: TurnStatus) -> Payload {
    Payload::TurnCompleted { status, final_text: None, usage: None, duration_ms: None, head: None, auth_failed: false, detail: None }
}

#[test]
fn a_chat_stands_at_its_limit_until_the_reset_it_named() {
    let at = "2026-12-31T12:00:00Z";
    let start = DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis();
    let reset = start + 3 * 60 * 60 * 1000;
    let limit = Some(StandingLimit { seq: 2, ends_at_ms: reset + RESET_SKEW_BUFFER_MS });
    assert_eq!(standing_limit(&said(at, vec![asked(), refused(Some(reset), None), ended(TurnStatus::Error)]), "claude"), limit);

    // Its agent was stopped since: the recovery it showed is gone, the limit is not.
    let closed = Payload::Status { text: crate::recovery::SESSION_CLOSED_MESSAGE.into(), handoff: None };
    let stopped = said(at, vec![asked(), refused(Some(reset), None), ended(TurnStatus::Error), Payload::Recovery { kind: None }, closed]);
    assert_eq!(crate::recovery::from_history(&stopped), None);
    assert_eq!(standing_limit(&stopped, "claude"), limit);

    // Said in words: the time counts from when it was said, a second after the start.
    let words = said(at, vec![asked(), refused(None, Some("Usage limit reached. Retry-After: 10800")), ended(TurnStatus::Error)]);
    assert_eq!(standing_limit(&words, "claude"), Some(StandingLimit { seq: 2, ends_at_ms: reset + 1_000 + RESET_SKEW_BUFFER_MS }));
}

#[test]
fn nothing_waits_for_a_limit_that_is_over_or_has_no_end() {
    let at = "2026-12-31T12:00:00Z";
    let start = DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis();
    let soon = start + 60 * 60 * 1000;
    let stands = |payloads: Vec<Payload>| standing_limit(&said(at, payloads), "claude");
    assert_eq!(stands(vec![asked(), refused(None, None), ended(TurnStatus::Error)]), None, "no reset named");
    assert_eq!(stands(vec![asked(), refused(Some(soon), None), ended(TurnStatus::Error), asked()]), None, "a turn runs again");
    assert_eq!(stands(vec![asked(), refused(Some(soon), None), ended(TurnStatus::Error), asked(), ended(TurnStatus::Ok)]), None, "the agent has worked since");
    assert_eq!(stands(vec![asked(), refused(Some(start + 400 * 24 * 60 * 60 * 1000), None), ended(TurnStatus::Error)]), None, "a year away is no reset");
    assert_eq!(stands(vec![asked(), ended(TurnStatus::Error)]), None, "it failed for another reason");
    let warned = Payload::RateLimited { status: Some("allowed_warning".into()), resets_at: Some(soon as u64), window: None, message: None };
    assert_eq!(stands(vec![asked(), warned.clone(), ended(TurnStatus::Error)]), None, "a warning refuses nothing");
    assert_eq!(stands([vec![asked()], logged(vec![warned, ended(TurnStatus::Error)])].concat()), None, "nor as the log keeps it");
    let lost = Payload::Error { message: "Connection closed".into(), fatal: false, detail: Some("retry-after: 180".into()) };
    assert_eq!(stands([vec![asked()], logged(vec![lost, ended(TurnStatus::Error)])].concat()), None, "a time, but no limit");
    let events = said(at, vec![asked(), refused(Some(soon), None), ended(TurnStatus::Error)]);
    assert_eq!(standing_limit(&events, "codex"), None, "another agent in the same tab has limits of its own");
}

/// What the log keeps of `payloads`.
fn logged(mut payloads: Vec<Payload>) -> Vec<Payload> {
    payloads.iter_mut().for_each(crate::recovery::sanitize);
    payloads
}
/// What the log keeps of a turn that ended with `message`, for every agent the
/// app runs without a terminal: Claude, Codex, and those that speak ACP.
fn failed(message: &str) -> Vec<Payload> {
    logged(crate::structured_chat::structured_event_to_payloads(&crate::structured_chat::provider::StructuredEvent::TurnFailed {
        turn_id: None, message: message.into(), recoverable: true,
    }))
}

/// Two events as they stood in a log: the first says that it was a limit, and
/// only the second says until when.
#[test]
fn the_limit_is_found_in_the_two_events_a_failed_turn_leaves_in_the_log() {
    let error: Payload = serde_json::from_value(serde_json::json!({
        "type": "error", "message": "Your plan's usage limit is reached. Wait for it to reset, or continue on another model.", "fatal": false,
    })).unwrap();
    let end: Payload = serde_json::from_value(serde_json::json!({
        "type": "turn_completed", "status": "error", "finalText": "The agent encountered an error. Review the conversation before continuing.",
        "durationMs": 9, "authFailed": false, "detail": "You've hit your usage limit. resets_at: 1798788402",
    })).unwrap();
    let limit = Some(StandingLimit { seq: 3, ends_at_ms: 1_798_788_402_000 + RESET_SKEW_BUFFER_MS });
    let events = said("2027-01-01T07:25:25Z", vec![asked(), error.clone(), end.clone()]);
    assert_eq!(standing_limit(&events, "claude"), limit);
    // The turn's checkpoint is written in the background, and can come after them.
    let late = Payload::TurnCheckpoint { seq: 3, base: "a".into(), head: "b".into() };
    assert_eq!(standing_limit(&said("2027-01-01T07:25:25Z", vec![asked(), error.clone(), end.clone(), late]), "claude"), limit);
    // The next message went out: what it meets is not known yet.
    assert_eq!(standing_limit(&said("2027-01-01T07:25:25Z", vec![asked(), error, end, asked()]), "claude"), None);
}

/// What Claude says at its limit without a terminal, line by line: the plan's
/// event, the refusal and the turn's end.
#[test]
fn a_claude_chat_without_a_terminal_stands_at_the_limit_its_plan_names() {
    let mut claude = crate::structured_chat::claude_stdio::ClaudeStreamParser::new("s:t");
    claude.begin_prompt();
    let mut log = vec![asked()];
    for line in [
        r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1771606800,"rateLimitType":"five_hour","isUsingOverage":false,"overageStatus":"rejected"},"uuid":"u-1","session_id":"c-1"}"#,
        r#"{"type":"assistant","error":"rate_limit","session_id":"c-1","message":{"content":[{"type":"text","text":"You've hit your session limit"}]}}"#,
        r#"{"type":"result","subtype":"success","is_error":true,"result":"You've hit your session limit","session_id":"c-1"}"#,
    ] {
        for event in claude.parse_line(line, 1).events { log.extend(logged(crate::structured_chat::structured_event_to_payloads(&event))); }
    }
    let [_, Payload::RateLimited { message: Some(limit), .. }, Payload::Error { message: error, .. }, Payload::TurnCompleted { final_text: Some(end), detail: Some(detail), .. }] = log.as_slice() else { panic!("{log:?}") };
    // The same words three times, which the chat shows as one card, with the agent's own under them.
    assert_eq!((limit, error, end, detail.as_str()), (error, end, limit, "You've hit your session limit"));
    assert_eq!(limit, crate::recovery::RecoveryKind::UsageLimit.message());
    assert_eq!(standing_limit(&said("2026-02-20T15:00:00Z", log), "claude"), Some(StandingLimit { seq: 2, ends_at_ms: 1_771_606_800_000 + RESET_SKEW_BUFFER_MS }));
}

#[test]
fn a_limit_is_found_in_the_log_however_the_agent_names_its_reset() {
    let at = "2026-12-31T12:00:00Z";
    let start = DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis();
    let stands = |message: &str| standing_limit(&said(at, [vec![asked()], failed(message)].concat()), "claude").map(|limit| limit.ends_at_ms - RESET_SKEW_BUFFER_MS - start);
    assert_eq!(stands(r#"usage_limit_reached {"resetAt":"2026-12-31T15:00:00Z"}"#), Some(3 * 60 * 60 * 1000));
    assert_eq!(stands("You've hit your usage limit. resets_at: 1798729200"), Some(3 * 60 * 60 * 1000));
    // The log keeps the last line alone: the limit is in the one event, and the time in the other, a second later.
    assert_eq!(stands("429 Too Many Requests: rate_limit exceeded\nretry-after: 180"), Some(182_000));
    assert_eq!(stands("You've hit your usage limit.\nresets_at: 1798729200"), Some(3 * 60 * 60 * 1000));
    // No time a program can read: nothing waits, for it would not be known until when.
    for message in ["You've hit your usage limit.", "RESOURCE_EXHAUSTED (code 429): rate limited", "You've hit your weekly limit · resets Oct 11", "rate_limit"] {
        assert_eq!(stands(message), None, "{message}");
    }
}

/// Two clocks can differ. The next message then waits a minute, so that a
/// queue is not used up within seconds, and not for ever either.
#[test]
fn refused_after_its_reset_a_chat_waits_a_minute() {
    let at = "2026-12-31T12:00:00Z";
    let start = DateTime::parse_from_rfc3339(at).unwrap().timestamp_millis();
    let events = said(at, vec![asked(), refused(Some(start - 30_000), None), ended(TurnStatus::Error)]);
    assert_eq!(standing_limit(&events, "claude").map(|limit| limit.ends_at_ms), Some(start + 1_000 + 60_000));
}
