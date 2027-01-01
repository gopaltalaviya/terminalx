import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Separate module instances stand in for separate windows. Only the event bus and the disk are shared, as in the app.
const app = vi.hoisted(() => ({
  listeners: new Set<{ event: string; hear: (event: { payload: unknown }) => void }>(),
  disk: {} as Record<string, string>,
  /** Holds a read of the disk until it is let go. */
  reading: null as Promise<void> | null,
  sent: [] as unknown[],
  /** Holds the answers to a window that asked until it is let go. */
  answering: null as Promise<void> | null,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: { tabId: string; text: string }) => {
    if (command === "composer_drafts_load") {
      const read = { ...app.disk };
      await app.reading;
      return read;
    }
    // The app keeps nothing there of a chat this computer's list does not have.
    if (command === "composer_draft_save" && !args.tabId.startsWith("cloud")) {
      if (args.text) app.disk[args.tabId] = args.text;
      else delete app.disk[args.tabId];
    }
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async (event: string, payload: unknown) => {
    app.sent.push(payload);
    if ((payload as { to?: string }).to) await app.answering;
    for (const one of [...app.listeners]) if (one.event === event) one.hear({ payload: structuredClone(payload) });
  }),
  listen: vi.fn(async (event: string, hear: (event: { payload: unknown }) => void) => {
    const one = { event, hear };
    app.listeners.add(one);
    return () => app.listeners.delete(one);
  }),
}));

/** A window's own list of this computer's chats. */
function listOfChats() {
  const listed = (...tabIds: string[]) => [{ tabs: tabIds.map((id) => ({ id })) }];
  let state = { loaded: true, sessions: listed("chat", "other") };
  const followers = new Set<() => void>();
  const set = (next: typeof state) => { state = next; followers.forEach((follower) => follower()); };
  return {
    store: { getSessionStore: () => state, subscribeSessionStore: (follower: () => void) => { followers.add(follower); return () => followers.delete(follower); } },
    lists: (...tabIds: string[]) => set({ loaded: true, sessions: listed(...tabIds) }),
    unread: () => set({ loaded: false, sessions: [] }),
  };
}

async function windowOpens() {
  vi.resetModules();
  const { store, lists, unread } = listOfChats();
  vi.doMock("./sessions", () => store);
  const drafts = await import("./drafts");
  const { startDraftPersistence } = await import("./draftPersistence");
  const before = new Set(app.listeners);
  const opened = startDraftPersistence();
  const own = [...app.listeners].filter((one) => !before.has(one));
  return { ...drafts, lists, unread, opened, closes: () => own.forEach((one) => app.listeners.delete(one)), types: (text: string, tabId = "chat") => drafts.setDraft(tabId, text), shows: (tabId = "chat") => drafts.getDraft(tabId) };
}
async function twoWindows() {
  const main = await windowOpens();
  await main.opened;
  const second = await windowOpens();
  await second.opened;
  await rests();
  return { main, second };
}
/** The typing rests long enough for the other window to be told. */
const rests = () => vi.advanceTimersByTimeAsync(500);

beforeEach(() => {
  vi.useFakeTimers();
  app.listeners.clear();
  app.disk = {};
  app.reading = null;
  app.sent = [];
  app.answering = null;
});
afterEach(() => vi.useRealTimers());

describe("one chat open in two windows", () => {
  it("shows in the other window what is typed in one, back and forth", async () => {
    const { main, second } = await twoWindows();
    main.types("Round the");
    await rests();
    expect(second.shows()).toBe("Round the");
    second.types("Round the prices");
    await rests();
    expect(main.shows()).toBe("Round the prices");
    expect(app.disk).toEqual({ chat: "Round the prices" });
  });

  it("takes a message that was sent out of the other window at once, so it is not sent a second time", async () => {
    const { main, second } = await twoWindows();
    main.types("Ship it");
    await rests();
    expect(second.shows()).toBe("Ship it");
    main.types("");
    await vi.advanceTimersByTimeAsync(0);
    expect(second.shows()).toBe("");
  });

  it("brings a message that could not be sent back in both", async () => {
    const { main, second } = await twoWindows();
    main.types("Ship it");
    await rests();
    main.types("");
    main.types("Ship it");
    await rests();
    expect(second.shows()).toBe("Ship it");
  });

  it("never touches a different text, typed at the same moment or before", async () => {
    const { main, second } = await twoWindows();
    main.types("From the one");
    second.types("From the other");
    await rests();
    expect([main.shows(), second.shows()]).toEqual(["From the one", "From the other"]);
    main.types("From the one, and more");
    await rests();
    main.types("");
    await rests();
    expect([main.shows(), second.shows()]).toEqual(["", "From the other"]);
  });

  it("follows again once both are empty", async () => {
    const { main, second } = await twoWindows();
    main.types("One");
    second.types("Other");
    await rests();
    main.types("");
    second.types("");
    await rests();
    main.types("Together again");
    await rests();
    expect(second.shows()).toBe("Together again");
  });

  it("keeps what was typed here in the moment before the other window's text came", async () => {
    const { main, second } = await twoWindows();
    main.types("Draft");
    await rests();
    main.types("Draft one");
    await vi.advanceTimersByTimeAsync(390);
    second.types("Draft two");
    await rests();
    expect([main.shows(), second.shows()]).toEqual(["Draft one", "Draft two"]);
  });
});

describe("a window that opens while the chat is written in another", () => {
  it("shows what stands there now, not what the disk had", async () => {
    const main = await windowOpens();
    await main.opened;
    main.types("Half a sen");
    await rests();
    main.types("Half a sentence, and");
    const second = await windowOpens();
    await second.opened;
    await vi.advanceTimersByTimeAsync(0);
    expect(second.shows()).toBe("Half a sentence, and");
    main.types("Half a sentence, and the rest");
    await rests();
    expect(second.shows()).toBe("Half a sentence, and the rest");
  });

  it("does not bring back a message that was sent while it read the disk", async () => {
    const main = await windowOpens();
    await main.opened;
    main.types("Ship it");
    await rests();
    let read = () => {};
    app.reading = new Promise((done) => { read = done; });
    const second = await windowOpens();
    await vi.advanceTimersByTimeAsync(0);
    main.types("");
    await vi.advanceTimersByTimeAsync(0);
    read();
    await second.opened;
    await rests();
    expect([main.shows(), second.shows()]).toEqual(["", ""]);
  });

  it("keeps what was typed in it before the other window answered", async () => {
    const main = await windowOpens();
    await main.opened;
    main.types("In main");
    await rests();
    const second = await windowOpens();
    second.types("Typed at once");
    await second.opened;
    await rests();
    expect([main.shows(), second.shows()]).toEqual(["In main", "Typed at once"]);
  });
});

describe("a window that is opened again, while the other holds a different text", () => {
  /** Two different texts, the second window's saved last; then it is closed. */
  async function apart(sent: boolean) {
    const { main, second } = await twoWindows();
    main.types("From the one");
    second.types("From the other");
    await rests();
    if (sent) main.types("");
    second.types("From the other, to the end");
    await rests();
    second.closes();
    expect(app.disk).toEqual({ chat: "From the other, to the end" });
    return main;
  }

  it.each([["kept", false], ["sent", true]] as const)("shows its own text again when the other one was %s", async (_, sent) => {
    const main = await apart(sent);
    const again = await windowOpens();
    await again.opened;
    await rests();
    expect(again.shows()).toBe("From the other, to the end");
    expect(main.shows()).toBe(sent ? "" : "From the one");
    expect(app.disk).toEqual({ chat: "From the other, to the end" });
  });

  it("shows what the other window wrote since, which is the one saved last", async () => {
    const main = await apart(false);
    main.types("From the one, and more");
    await rests();
    main.types("From the one, and more still");
    const again = await windowOpens();
    await again.opened;
    await rests();
    expect(again.shows()).toBe("From the one, and more still");
  });

  it("shows the other window's text once its own was sent", async () => {
    const { main, second } = await twoWindows();
    main.types("From the one");
    second.types("From the other");
    await rests();
    second.types("");
    await rests();
    second.closes();
    const again = await windowOpens();
    await again.opened;
    await rests();
    expect([main.shows(), again.shows()]).toEqual(["From the one", "From the one"]);
  });
});

describe("a chat that this computer's list does not have", () => {
  const CLOUD = "cloud-chat";

  it("keeps its text in its window: typed, sent, and when another window opens", async () => {
    const { main, second } = await twoWindows();
    main.types("Here", "chat");
    main.types("In the cloud", CLOUD);
    main.types("A comment", "issue\nacme/shop#1");
    await rests();
    main.types("In the cloud, and more", CLOUD);
    window.dispatchEvent(new Event("blur"));
    const third = await windowOpens();
    await third.opened;
    await rests();
    main.types("", CLOUD);
    await rests();
    expect(JSON.stringify(app.sent)).not.toContain("cloud");
    expect(JSON.stringify(app.sent)).not.toContain("comment");
    for (const other of [second, third]) {
      expect(other.shows(CLOUD)).toBe("");
      expect(other.shows(), "a chat on this computer follows").toBe("Here");
    }
  });

  it("is not taken from another window, nor remembered", async () => {
    const { main, second } = await twoWindows();
    main.lists("chat", "other", CLOUD);
    main.types("Whose is this?", CLOUD);
    await rests();
    expect(second.shows(CLOUD)).toBe("");
    second.setDraft(CLOUD, "Its own", "kept");
    await rests();
    expect(second.shows(CLOUD)).toBe("Its own");
  });
});

describe("a chat that was just made", () => {
  it("is told of once the list has it", async () => {
    const { main, second } = await twoWindows();
    second.lists("chat", "other", "new");
    main.types("Typed early", "new");
    await rests();
    expect(second.shows("new")).toBe("");
    main.lists("chat", "other", "new");
    await rests();
    expect(second.shows("new")).toBe("Typed early");
    main.types("Typed early, and on", "new");
    await rests();
    expect(second.shows("new")).toBe("Typed early, and on");
  });

  it("is asked for once the list of the other window has it", async () => {
    const { main, second } = await twoWindows();
    main.lists("chat", "other", "new");
    main.types("Typed early", "new");
    await rests();
    app.sent = [];
    second.lists("chat", "other");
    await rests();
    expect(app.sent, "another change of the list asks for nothing").toEqual([]);
    second.lists("chat", "other", "new");
    await rests();
    expect(second.shows("new")).toBe("Typed early");
  });

  it.each([
    ["a sent message stays sent", ""],
    ["a text typed on stays", "Ship it, and the docs"],
  ])("does not stir the other chats when it is asked for: %s", async (_, next) => {
    const { main, second } = await twoWindows();
    main.types("Ship it");
    await rests();
    main.lists("chat", "other", "new");
    main.types("Typed early", "new");
    await rests();

    let answer = () => {};
    app.answering = new Promise((done) => { answer = done; });
    second.lists("chat", "other", "new");
    await vi.advanceTimersByTimeAsync(0);
    // The answer is on its way.
    second.types(next);
    window.dispatchEvent(new Event("blur"));
    answer();
    await rests();
    expect([main.shows(), second.shows()]).toEqual([next, next]);
    expect(second.shows("new")).toBe("Typed early");
    expect(app.disk.chat ?? "").toBe(next);
  });

  it("is taken from a window that knows it while this one has not read its list yet", async () => {
    const main = await windowOpens();
    await main.opened;
    main.types("Half a sentence");
    const second = await windowOpens();
    second.unread();
    await second.opened;
    await rests();
    expect(second.shows()).toBe("Half a sentence");
  });
});

it("forgets with the chat what another window wrote in it", async () => {
  const { main, second } = await twoWindows();
  main.types("Secret plans");
  await rests();
  second.clearDrafts((tabId) => tabId === "chat");
  second.setDraft("chat", "Mine", "kept");
  expect(second.shows()).toBe("Mine");
});
