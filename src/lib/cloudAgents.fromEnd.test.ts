// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTabInfo, SessionSubscribeOptions, WorkspaceConnectionState, WorkspaceRpcClient } from "@terminalx/portable/workspace";
import type { AgentEvent, Payload } from "@/types/events";

// Nothing of a chat on another device may be asked of this computer.
const invoke = vi.hoisted(() => vi.fn(async (command: string) => { throw new Error(`unexpected ${command}`); }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { applyLiveTabs, attachCloudAgentTab, getCloudAgents, resetCloudAgents } from "./cloudAgents";
import { dropTabLog, getTabLog, loadAllOlderTabEvents, loadOlderTabEvents, subscribeTabLog } from "./agentEvents";

/** A paired computer: no organization. */
const scope = { organizationId: "", workspaceId: "studio" };
const tabInfo = (fields: Partial<AgentTabInfo> = {}): AgentTabInfo => ({
  sessionId: "s-1", tabId: "t-1", title: null, harness: "claude", model: "", effort: null, permissionMode: "manual", status: "idle", process: "running",
  pendingPermissions: [], followUps: [], lastSeq: 0, created: "2026-09-29T00:00:00Z", modified: "2026-09-29T00:00:00Z", ...fields,
});
/** Every third event is a question, so each piece of three holds one. */
const said = (seq: number, history = "", question = seq % 3 === 0): AgentEvent => ({
  id: `e${history}${seq}`, seq, sessionId: "s-1", tabId: "t-1", harness: "claude", ts: "2026-09-29T00:00:00Z",
  payload: (question ? { type: "user_message", text: `question ${seq}`, queued: false } : { type: "assistant_text", text: `line ${seq}` }) as Payload,
});
const upTo = (last: number, history = "") => Array.from({ length: last }, (_, at) => said(at + 1, history));
const seqs = () => getTabLog("s-1", "t-1").events.map((event) => event.seq);
const counted = (last: number) => Array.from({ length: last }, (_, at) => at + 1);

/** A device that keeps a chat and hands it out three events at a time from its end, or whole. */
function device(history: AgentEvent[], capabilities = ["session/1", "session-tail/1"]) {
  let on: (event: unknown) => void = () => {};
  let options: SessionSubscribeOptions = {};
  const states = new Set<(state: WorkspaceConnectionState) => void>();
  const state = { state: "connected", authority: "manage", capabilities } as unknown as WorkspaceConnectionState;
  const cursor = (seq: number) => `1:e:${seq}`;
  const replay = (since: number) => {
    options.onEvents?.(made.history.filter((event) => event.seq > since));
    options.onCursor?.(cursor(made.history[made.history.length - 1].seq));
    options.onReplayed?.({ seq: 0, blocks: [] });
  };
  const made = {
    history,
    /** Holds the older pieces until it is let go. */
    older: null as Promise<void> | null,
    says: (event: AgentEvent) => { made.history = [...made.history, event]; on(event); },
    /** The connection is back: what was said since `since` comes. */
    resumes: (since: number) => replay(since),
    /** Its app was started again: the cursor means nothing to it, and the chat comes from its first event. */
    startedAgain: () => { options.onCursor?.(undefined); replay(0); },
    client: {
      connection: state,
      hasCapability: (capability: string) => capabilities.includes(capability),
      onState: (listener: (now: WorkspaceConnectionState) => void) => { states.add(listener); listener(state); return () => void states.delete(listener); },
      onNotification: () => () => undefined,
      readSessionTail: vi.fn(async (_session: string, _tab: string, before?: number) => {
        if (before !== undefined) await made.older;
        const left = made.history.filter((event) => before === undefined || event.seq < before);
        const events = left.slice(-3);
        return { events, hasMoreOlder: left.length > events.length, oldestSeq: events[0]?.seq ?? null, leadingConversation: null, cursor: before === undefined && events.length ? cursor(events[events.length - 1].seq) : null };
      }),
      subscribeSession: vi.fn(async (_session: string, _tab: string, listener: (event: unknown) => void, given: SessionSubscribeOptions = {}) => {
        on = listener;
        options = given;
        replay(given.sinceCursor ? Number(given.sinceCursor.split(":")[2]) : 0);
        return () => undefined;
      }),
    },
  };
  return made;
}
const following: (() => void)[] = [];
async function follow(one: ReturnType<typeof device>) {
  const stop = await attachCloudAgentTab(scope, "t-1", one.client as unknown as WorkspaceRpcClient);
  following.push(stop);
  return stop;
}
/** What search, "Copy chat" and an earlier conversation ask for. */
const all = () => loadAllOlderTabEvents("s-1", "t-1");
/** Older pieces stay on their way until `arrive`. */
function held(one: ReturnType<typeof device>) {
  let arrive = () => {};
  one.older = new Promise((done) => { arrive = done; });
  return () => { one.older = null; arrive(); };
}

beforeEach(() => applyLiveTabs(scope, [tabInfo({ lastSeq: 10 })]));
afterEach(() => {
  for (const stop of following.splice(0)) stop();
  resetCloudAgents();
  dropTabLog("s-1", "t-1");
});

describe("a long chat on a paired computer", () => {
  it("shows its end at once and asks for no more, until somebody scrolls up", async () => {
    const studio = device(upTo(10));
    await follow(studio);
    await new Promise((done) => setTimeout(done));
    expect(seqs()).toEqual([8, 9, 10]);
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true });
    expect(studio.client.readSessionTail).toHaveBeenCalledTimes(1);
    await loadOlderTabEvents("s-1", "t-1");
    expect(seqs(), "one piece more").toEqual([5, 6, 7, 8, 9, 10]);
    expect(studio.client.readSessionTail).toHaveBeenCalledTimes(2);
  });

  it("has the whole last turn from its question on, though that is longer than one piece, and nothing before it", async () => {
    const long = Array.from({ length: 13 }, (_, at) => said(at + 1, "", at + 1 === 2 || at + 1 === 5));
    const studio = device(long);
    const answer = studio.client.readSessionTail.getMockImplementation()!;
    studio.client.readSessionTail.mockImplementation(async (session, tab, before) => {
      if (before === 8) throw new Error("The connection was lost.");
      return answer(session, tab, before);
    });
    await follow(studio);
    await vi.waitFor(() => expect(getTabLog("s-1", "t-1").olderLoadError).toBeTruthy());
    expect(seqs()).toEqual([8, 9, 10, 11, 12, 13]);
    // It broke off before the question: that is still missing when the connection is back.
    studio.client.readSessionTail.mockImplementation(answer);
    studio.resumes(13);
    await vi.waitFor(() => expect(seqs()).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13]));
    await new Promise((done) => setTimeout(done));
    expect(seqs(), "the turn before is not read").toHaveLength(9);
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true, loadingOlder: false, olderLoadError: undefined });
  });

  it("puts the rest in front in one go for whoever needs all of it", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    await follow(studio);
    void all();
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true, loadingOlder: true });
    expect(getCloudAgents(scope).tabs[0]).toMatchObject({ historyRead: true, live: true });
    expect(studio.client.subscribeSession.mock.calls[0]![3]).toMatchObject({ sinceCursor: "1:e:10" });

    const drawn = vi.fn();
    const stop = subscribeTabLog("s-1", "t-1", drawn);
    arrive();
    await vi.waitFor(() => expect(seqs()).toEqual(counted(10)));
    expect(studio.client.readSessionTail.mock.calls.map(([, , before]) => before)).toEqual([undefined, 8, 5, 2]);
    expect(drawn, "not once for each piece").toHaveBeenCalledTimes(1);
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: false, loadingOlder: false });
    stop();
  });

  it("has a new answer at once, and only once and in its place when the older turns come in front", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    await follow(studio);
    void all();
    studio.says(said(11));
    expect(seqs()).toEqual([8, 9, 10, 11]);
    arrive();
    studio.says(said(12));
    await vi.waitFor(() => expect(getTabLog("s-1", "t-1").hasMoreOlder).toBe(false));
    studio.says(said(13));
    expect(seqs()).toEqual(counted(13));
  });

  it("keeps what came when the connection breaks off, does not pass for whole, and goes on from there", async () => {
    const studio = device(upTo(10));
    const answer = studio.client.readSessionTail.getMockImplementation()!;
    studio.client.readSessionTail.mockImplementation(async (session, tab, before) => {
      if (before === 5) throw new Error("The connection was lost.");
      return answer(session, tab, before);
    });
    await follow(studio);
    await all();
    expect(getTabLog("s-1", "t-1").olderLoadError).toBe("The connection was lost.");
    expect(seqs()).toEqual([5, 6, 7, 8, 9, 10]);
    expect(getTabLog("s-1", "t-1").hasMoreOlder).toBe(true);

    studio.client.readSessionTail.mockImplementation(answer);
    studio.history = upTo(12);
    studio.resumes(10);
    await new Promise((done) => setTimeout(done));
    // Nothing is read by itself: whoever asked is still told of it, and offered to try again.
    expect(seqs()).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true, loadingOlder: false, olderLoadError: "The connection was lost." });
    await all();
    expect(seqs()).toEqual(counted(12));
  });

  it("reads no further once nobody follows it, and goes on when somebody does again", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    const stop = await follow(studio);
    void all();
    stop();
    arrive();
    await vi.waitFor(() => expect(getTabLog("s-1", "t-1").loadingOlder).toBe(false));
    expect(studio.client.readSessionTail).toHaveBeenCalledTimes(2);
    expect(getTabLog("s-1", "t-1").hasMoreOlder).toBe(true);
    // Whoever needs all of it meanwhile is told that it is not there.
    await all();
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true, olderLoadError: "The device this chat is on is not connected." });

    await follow(studio);
    await all();
    expect(seqs()).toEqual(counted(10));
    expect(studio.client.subscribeSession.mock.calls[1]![3]).toMatchObject({ sinceCursor: "1:e:10" });
  });

  it("knows which conversation its first event belongs to, also where a piece does not say it", async () => {
    const studio = device(upTo(10));
    const answer = studio.client.readSessionTail.getMockImplementation()!;
    // The third conversation runs to the end, the second changes to it at 6: the piece from 8 names its own, the one from 5 the one before.
    const named: Record<number, string> = { 8: "third", 5: "second" };
    const says = async (session: string, tab: string, before?: number) => {
      const { leadingConversation: _, ...page } = await answer(session, tab, before);
      const name = named[page.oldestSeq!];
      return (name ? { ...page, leadingConversation: name } : page) as Awaited<ReturnType<typeof answer>>;
    };
    let breaksAt = 5;
    studio.client.readSessionTail.mockImplementation(async (session, tab, before) => {
      if (before === breaksAt) throw new Error("The connection was lost.");
      return says(session, tab, before);
    });
    await follow(studio);
    await all();
    expect(getTabLog("s-1", "t-1")).toMatchObject({ oldestLoadedSeq: 5, leadingConversation: "second" });
    // The next one says nothing, and then it breaks off again.
    breaksAt = 2;
    await all();
    expect(getTabLog("s-1", "t-1").oldestLoadedSeq).toBe(2);
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: true, leadingConversation: "second" });
  });

  it("is there again when its events were dropped here meanwhile", async () => {
    const studio = device(upTo(10));
    const stop = await follow(studio);
    await all();
    stop();
    dropTabLog("s-1", "t-1");
    await follow(studio);
    expect(seqs()).toEqual([8, 9, 10]);
    await all();
    expect(seqs()).toEqual(counted(10));
  });

  it("goes on reading when one of two places that show it is closed", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    const first = await follow(studio);
    const second = await follow(studio);
    void all();
    first();
    arrive();
    await vi.waitFor(() => expect(seqs()).toEqual(counted(10)));
    second();
  });

  it("is whole when the other app was started again and it came from its first event", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    await follow(studio);
    void all();
    studio.history = upTo(11);
    studio.startedAgain();
    expect(seqs()).toEqual(counted(11));
    expect(getTabLog("s-1", "t-1")).toMatchObject({ hasMoreOlder: false, loadingOlder: false });
    arrive();
    await new Promise((done) => setTimeout(done));
    expect(seqs(), "what was still on its way is not put in front").toEqual(counted(11));
  });

  it("takes no older turns of another history after a reset", async () => {
    const studio = device(upTo(10));
    const arrive = held(studio);
    await follow(studio);
    void all();
    studio.history = upTo(2, "new-");
    applyLiveTabs(scope, [tabInfo({ lastSeq: 2, history: "generation-2" })]);
    await vi.waitFor(() => expect(getTabLog("s-1", "t-1").events.map((event) => event.id)).toEqual(["enew-1", "enew-2"]));
    arrive();
    await new Promise((done) => setTimeout(done));
    expect(getTabLog("s-1", "t-1").events.map((event) => event.id)).toEqual(["enew-1", "enew-2"]);
    expect(getTabLog("s-1", "t-1").hasMoreOlder).toBe(false);
  });

  it.each([
    ["from an older app, which has no such call", ["session/1"], false],
    ["when the call fails", ["session/1", "session-tail/1"], true],
  ])("comes whole, as before, %s", async (_, capabilities, fails) => {
    const studio = device(upTo(10), capabilities);
    if (fails) studio.client.readSessionTail.mockRejectedValue(new Error("no answer"));
    await follow(studio);
    expect(seqs()).toEqual(counted(10));
    expect(getTabLog("s-1", "t-1").hasMoreOlder ?? false).toBe(false);
    expect(studio.client.readSessionTail).toHaveBeenCalledTimes(fails ? 1 : 0);
    expect(studio.client.subscribeSession.mock.calls[0]![3]!.sinceCursor).toBeUndefined();
  });

  it("is read from its first event on a cloud VM, which keeps a copy of its own here", async () => {
    const cloud = { organizationId: "org-1", workspaceId: "ws-1" };
    applyLiveTabs(cloud, [tabInfo({ lastSeq: 10 })]);
    const vm = device(upTo(10));
    await attachCloudAgentTab(cloud, "t-1", vm.client as unknown as WorkspaceRpcClient).catch(() => undefined);
    expect(vm.client.readSessionTail).not.toHaveBeenCalled();
    expect(vm.client.subscribeSession).toHaveBeenCalledOnce();
  });
});
