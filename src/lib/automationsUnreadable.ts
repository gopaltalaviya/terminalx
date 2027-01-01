/**
 * Why the automations and the bots' duties, which are one list, could not be read, and what that means for the person.
 * The runtime says the first two in words of its own (`store/automations_backup.rs`), with the file on the next line.
 */
export type Unreadable = "damaged" | "unknownForm" | "noAnswer" | "other";

export function whyUnreadable(error: string): Unreadable {
  if (/^The file with your automations and duties is damaged\./.test(error)) return "damaged";
  if (/^Your automations and duties are saved in a form this TerminalX does not know\./.test(error)) return "unknownForm";
  if (/runtime (did not answer|closed the connection|is not answering)|work loop has been stuck/i.test(error)) return "noAnswer";
  return "other";
}

/** Reading it again can help by itself: nothing has to be repaired or updated first. */
export const mayPass = (error: string) => ["noAnswer", "other"].includes(whyUnreadable(error));

/** What is wrong and what is safe, in a sentence or two. */
export const UNREADABLE_WORDS: Record<Unreadable, string> = {
  damaged: "The file they are saved in is damaged. Nothing was deleted, but no automation or duty runs until this is solved.",
  unknownForm: "They are saved in a form this TerminalX does not know. A newer one may have saved them: update this one to use them. Nothing was changed.",
  noAnswer: "TerminalX's background part did not answer. Nothing was changed. It tries again by itself.",
  other: "Nothing was changed. TerminalX tries again by itself.",
};
