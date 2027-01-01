import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { automationsApi, errorMessage } from "@/lib/api";
import { showAutomationsNotice } from "@/lib/automationsNotice";
import { mayPass } from "@/lib/automationsUnreadable";
import type { Automation, AutomationInput, AutomationIssueState, AutomationRun } from "@/types/automations";
import { couldNotStart, endedBadly, heldByPause } from "@/lib/automationOutcome";
import { noteAutomationFailure, noteAutomationWaits } from "@/lib/notify";
import {
  createMachineAutomation,
  deleteMachineAutomation,
  isMachineAutomationId,
  loadMachineAutomationRuns,
  runMachineAutomationNow,
  updateMachineAutomation,
} from "@/lib/machineAutomations";
import { isMachineKey } from "@/types/target";

interface State {
  loaded: boolean;
  /** Why the automations could not be read the last time; what was read before stays. */
  error: string | null;
  automations: Automation[];
  runs: Record<string, AutomationRun[]>;
  loadingRuns: Record<string, boolean>;
  issueStates: Record<string, AutomationIssueState>;
}

let state: State = { loaded: false, error: null, automations: [], runs: {}, loadingRuns: {}, issueStates: {} };
const listeners = new Set<() => void>();
const __subscribe_listeners = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const loading = new Map<string, Promise<AutomationRun[]>>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function upsertRun(run: AutomationRun) {
  const current = state.runs[run.automationId] ?? [];
  const previous = current.find((value) => value.runId === run.runId);
  const found = current.some((value) => value.runId === run.runId);
  const next = found ? current.map((value) => (value.runId === run.runId ? run : value)) : [run, ...current];
  next.sort((a, b) => b.runNumber - a.runNumber);
  set({ runs: { ...state.runs, [run.automationId]: next } });
  if (previous?.status !== run.status && endedBadly(run)) {
    const automation = state.automations.find((value) => value.id === run.automationId);
    // A bot's duty reports its own failure, within its bot's quiet hours (`bot_duty_report`, PRO-492).
    // An agent that is not there is told once, not again at each time that passes without it.
    if (automation && !automation.bot && !(couldNotStart(run) && withoutAgent.has(run.automationId))) noteAutomationFailure(automation.name, run);
  }
  if (heldByPause(run) && !toldToWait.has(run.runId)) {
    toldToWait.add(run.runId);
    const automation = state.automations.find((value) => value.id === run.automationId);
    if (automation) noteAutomationWaits(automation.name, run);
  }
  if (couldNotStart(run)) withoutAgent.add(run.automationId);
  else if (run.sessionId) withoutAgent.delete(run.automationId);
}

/** The runs whose wait behind a paused queue was told: once for each message. */
const toldToWait = new Set<string>();

/** The automations whose last run found no agent to start. */
const withoutAgent = new Set<string>();

/** Runs the backend took out of the history, so a late answer cannot bring one back. */
const removedRuns = new Set<string>();

/** A pending run whose first check's result was folded into an earlier record. */
export function removeRun(automationId: string, runId: string) {
  removedRuns.add(runId);
  const current = state.runs[automationId];
  if (!current?.some((value) => value.runId === runId)) return;
  set({ runs: { ...state.runs, [automationId]: current.filter((value) => value.runId !== runId) } });
}

let booted = false;
export async function bootAutomations() {
  if (booted) return;
  booted = true;
  try {
    await Promise.all([
      listen<Automation[]>("automations_changed", (event) => { readAtLast(); set({ automations: event.payload, loaded: true, error: null }); }),
      listen<AutomationRun>("automation_run", (event) => upsertRun(event.payload)),
      listen<{ automationId: string; runId: string }>("automation_run_removed", (event) => removeRun(event.payload.automationId, event.payload.runId)),
      listen<AutomationIssueState>("automation_issue_state", (event) => {
        const value = event.payload;
        set({ issueStates: { ...state.issueStates, [value.automationId]: value } });
      }),
      // Changes made while the live connection was down were not announced.
      listen("local_runtime_reattached", () => void listAutomations()),
    ]);
  } catch {
    /* outside a webview */
  }
  await listAutomations();
}

/** Read by the app itself: a first failure that may pass is tried again before anybody hears of it. */
async function listAutomations() {
  await read(true).catch(() => {});
}

/** When a list that could not be read is read again, as long as that can help; then once a minute. */
const AGAIN_AFTER_MS = [2_000, 5_000, 15_000];
const AGAIN_EVERY_MS = 60_000;
let failures = 0;
let again: ReturnType<typeof setTimeout> | undefined;

function readAtLast() {
  clearTimeout(again);
  failures = 0;
}

export function useAutomationStore(): State {
  return useSyncExternalStore(
    __subscribe_listeners,
    () => state,
    () => state,
  );
}

/** Hear of changes to it. Reading them starts nothing. */
export const subscribeAutomationStore = __subscribe_listeners;

export function getAutomationStore(): State {
  return state;
}

export function refreshAutomations() {
  return read(false);
}

async function read(unasked: boolean) {
  try {
    const [automations, issueStates] = await Promise.all([automationsApi.list(), automationsApi.issueStates()]);
    set({
      automations,
      issueStates: Object.fromEntries(issueStates.map((value) => [value.automationId, value])),
      loaded: true,
      error: null,
    });
    readAtLast();
    void showAutomationsNotice();
  } catch (cause) {
    const error = errorMessage(cause);
    clearTimeout(again);
    const passes = mayPass(error);
    if (passes) again = setTimeout(() => void listAutomations(), AGAIN_AFTER_MS[failures] ?? AGAIN_EVERY_MS);
    failures += 1;
    if (!(unasked && passes && failures === 1)) set({ loaded: true, error });
    throw cause;
  }
}

// Each of these takes a paired machine's automation too, and asks that machine: its id, or its project's key, says so.

export function loadAutomationRuns(automationId: string): Promise<AutomationRun[]> {
  if (isMachineAutomationId(automationId)) return loadMachineAutomationRuns(automationId);
  const pending = loading.get(automationId);
  if (pending) return pending;
  set({ loadingRuns: { ...state.loadingRuns, [automationId]: true } });
  const request = automationsApi
    .runs(automationId)
    .then((runs) => {
      // Do not resurrect a pending run that `automation_run_removed` dropped while this read was in flight.
      const visible = runs.filter((run) => !removedRuns.has(run.runId));
      set({ runs: { ...state.runs, [automationId]: visible } });
      return visible;
    })
    .finally(() => {
      loading.delete(automationId);
      set({ loadingRuns: { ...state.loadingRuns, [automationId]: false } });
    });
  loading.set(automationId, request);
  return request;
}

export async function createAutomation(input: AutomationInput) {
  if (isMachineKey(input.projectPath)) return createMachineAutomation(input);
  const automation = await automationsApi.create(input);
  const exists = state.automations.some((value) => value.id === automation.id);
  set({ automations: exists ? state.automations.map((value) => (value.id === automation.id ? automation : value)) : [...state.automations, automation] });
  return automation;
}

/** `from`: the revision a machine's automation was opened at, so that a change made there meanwhile is not lost. */
export async function updateAutomation(id: string, input: AutomationInput, from?: string) {
  if (isMachineAutomationId(id)) return updateMachineAutomation(id, input, from);
  const automation = await automationsApi.update(id, input);
  set({ automations: state.automations.map((value) => (value.id === id ? automation : value)) });
  return automation;
}

export async function deleteAutomation(id: string) {
  if (isMachineAutomationId(id)) return deleteMachineAutomation(id);
  await automationsApi.remove(id);
  const runs = { ...state.runs };
  const issueStates = { ...state.issueStates };
  delete runs[id];
  delete issueStates[id];
  set({ automations: state.automations.filter((value) => value.id !== id), runs, issueStates });
}

export async function runAutomationNow(id: string) {
  if (isMachineAutomationId(id)) return runMachineAutomationNow(id);
  const run = await automationsApi.runNow(id);
  // The run's own events may have arrived first (a quick first check): the
  // pending run returned here must not replace its outcome or come back.
  const known = state.runs[run.automationId]?.some((value) => value.runId === run.runId);
  if (!known && !removedRuns.has(run.runId)) upsertRun(run);
  return run;
}

if (import.meta.hot) import.meta.hot.accept(() => window.location.reload());
