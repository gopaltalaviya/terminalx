import { emit, listen } from "@tauri-apps/api/event";
import { clearedDrafts, getDraft, setDraft, snapshotDrafts, subscribeDrafts } from "./drafts";
import { getSessionStore, subscribeSessionStore } from "./sessions";

/**
 * Unsent text follows between the app's windows: typed in one, it stands in the other a moment later, and sent from
 * one it is gone in both. A window takes another's text over only while its own is still the one both had, so nothing
 * typed is ever lost: two different texts for one chat both stay where they were typed, until both are empty again.
 *
 * Only for chats on this computer, as its own list has them. A cloud chat, or one on a paired computer, is open in the
 * main window alone, and its text belongs to whoever is signed in: it never leaves its window.
 */
const EVENT = "chat-drafts-told";
interface Told {
  from: string;
  /** Only for the window that asked. */
  to?: string;
  /** A window that just opened, or just learned of a chat, asks the others what stands in theirs. */
  asks?: boolean;
  /** Only about these chats: an answer about another could come just as something is typed in it or sent. */
  about?: string[];
  /** `before`: what both had, as far as the teller knows. Without it, the text stands in for what was read from the disk. */
  drafts?: { tabId: string; text: string; before?: string }[];
}

const here = `${Date.now()}-${Math.random()}`;
/** By chat, the text this window and the others last had in common. */
const both = new Map<string, string>();
/** By chat, the last text any window told of, this one included, taken over or not: it is the one on the disk. */
const latest = new Map<string, string>();
/** A chat just made may be written in, or told of, before the list here has it. */
const early = { toTell: new Set<string>(), toAsk: new Set<string>() };
/** One after the other: a text must not overtake the one before it. */
let telling: Promise<unknown> = Promise.resolve();

const isHere = (tabId: string) => getSessionStore().sessions.some((session) => session.tabs.some((tab) => tab.id === tabId));

function tell(told: Omit<Told, "from">) {
  // No other window to tell where there is no app around the page.
  telling = telling.then(() => emit(EVENT, { ...told, from: here } satisfies Told)).catch(() => {});
}

/** Tell the other windows what stands in a chat now. */
export function shareDraft(tabId: string) {
  const text = getDraft(tabId);
  const before = both.get(tabId) ?? "";
  if (text === before) return;
  if (!isHere(tabId)) {
    early.toTell.add(tabId);
    return;
  }
  both.set(tabId, text);
  latest.set(tabId, text);
  tell({ drafts: [{ tabId, text, before }] });
}

/** Whether this window and another know of a text for this chat already, which is then newer than what the disk has. */
export function draftToldOf(tabId: string): boolean {
  return both.has(tabId);
}

/** Whether another window wrote a different text here last. It is that window's to show again, should it be opened anew. */
function isAnothers(tabId: string): boolean {
  const text = latest.get(tabId);
  return !!text && text !== both.get(tabId);
}

function hear({ from, to, asks, about, drafts = [] }: Told) {
  if (from === here || (to && to !== here)) return;
  for (const { tabId, text, before } of drafts) {
    // While this window opens its list is empty yet, and the teller has looked into its own.
    if (getSessionStore().loaded && !isHere(tabId)) {
      early.toAsk.add(tabId);
      continue;
    }
    latest.set(tabId, text);
    const own = getDraft(tabId);
    if (own !== text && own !== (before ?? both.get(tabId) ?? "")) continue;
    both.set(tabId, text);
    if (own !== text) setDraft(tabId, text, "told");
  }
  if (!asks) return;
  const chats = [...new Set([...latest.keys(), ...snapshotDrafts().keys()])].filter((tabId) => isHere(tabId) && (!about || about.includes(tabId)));
  const ours = chats.filter((tabId) => !isAnothers(tabId));
  // To all first, so that every window has the same text to go on from.
  chats.forEach(shareDraft);
  if (ours.length) tell({ to: from, drafts: ours.map((tabId) => ({ tabId, text: getDraft(tabId) })) });
}

/** Listen to the other windows. To be called before what the disk has is read, so that nothing said meanwhile is missed. */
export async function listenForDrafts(): Promise<void> {
  subscribeDrafts((tabId, text, from) => {
    if (from === "kept" && !both.has(tabId)) both.set(tabId, text);
  });
  clearedDrafts((tabId) => { both.delete(tabId); latest.delete(tabId); early.toTell.delete(tabId); early.toAsk.delete(tabId); });
  let listed = getSessionStore().sessions;
  subscribeSessionStore(() => {
    const { sessions } = getSessionStore();
    if (sessions === listed) return;
    listed = sessions;
    for (const tabId of early.toTell) if (isHere(tabId)) { early.toTell.delete(tabId); shareDraft(tabId); }
    const missed = [...early.toAsk].filter(isHere);
    for (const tabId of missed) early.toAsk.delete(tabId);
    if (missed.length) tell({ asks: true, about: missed });
  });
  await listen<Told>(EVENT, ({ payload }) => hear(payload)).catch(() => {});
}

/** Ask the windows that were open before this one: what they hold may not be on the disk yet. */
export function askForDrafts() {
  tell({ asks: true });
}
