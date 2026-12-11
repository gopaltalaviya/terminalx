import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

import { setPrefs } from "@/lib/prefs";
import { AI_EDITOR_MODELS, aiEditorModelLabel, applyChoices, englishFor, localAiEditor, trackedChanges, withSelection } from "./aiEdit";

beforeEach(() => {
  invoke.mockReset();
  localStorage.clear();
});

describe("AI Editor model and provider", () => {
  it("offers Claude Haiku first, with the provider each model sends to", () => {
    expect(AI_EDITOR_MODELS[0]).toMatchObject({ value: "haiku", label: "Claude Haiku", provider: "Anthropic" });
    expect(aiEditorModelLabel("sonnet")).toBe("Claude Sonnet");
  });

  it("sends the chosen model and English variant with the draft", async () => {
    invoke.mockResolvedValue("Fixed.");
    setPrefs({ aiEditorModel: "sonnet", englishVariant: "uk" });
    await localAiEditor("s1", "t1").run({ kind: "fix" }, "fixd", "r1");
    expect(invoke).toHaveBeenCalledWith("ai_edit", { sessionId: "s1", tabId: "t1", requestId: "r1", edit: { kind: "fix" }, text: "fixd", model: "sonnet", english: "uk" });
  });
});

describe("englishFor", () => {
  it("follows the system language unless a variant is chosen", () => {
    expect(englishFor("system", "en-GB")).toBe("uk");
    expect(englishFor("system", "en-IN")).toBe("uk");
    expect(englishFor("system", "en-US")).toBe("us");
    expect(englishFor("system", "fr-FR")).toBe("us");
    expect(englishFor("us", "en-GB")).toBe("us");
    expect(englishFor("uk", "en-US")).toBe("uk");
  });
});

describe("selection first", () => {
  it("edits only the selected text and puts the result back in place", () => {
    const scope = withSelection("please fix teh sidebar dot now", { start: 7, end: 22 });
    expect(scope.source).toBe("fix teh sidebar");
    expect(scope.apply("fix the sidebar")).toBe("please fix the sidebar dot now");
  });

  it("uses the whole draft without a selection, or with an empty or out-of-range one", () => {
    expect(withSelection("whole draft", null).source).toBe("whole draft");
    expect(withSelection("whole draft", { start: 3, end: 3 }).source).toBe("whole draft");
    expect(withSelection("whole draft", { start: 2, end: 99 }).source).toBe("whole draft");
    expect(withSelection("whole draft", { start: 0, end: 5 }).apply("Whole")).toBe("Whole draft");
  });
});

describe("track changes", () => {
  it("lists each change, and builds the text from the accepted ones only", () => {
    const changes = trackedChanges("i think we shoud fix teh sidebar", "I think we should fix the sidebar.");
    expect(changes.list.map((change) => [change.removed, change.added])).toEqual([["i", "I"], ["shoud", "should"], ["teh", "the"], ["", "."]]);
    const all = new Set(changes.list.map((change) => change.id));
    expect(applyChoices(changes, all)).toBe("I think we should fix the sidebar.");
    expect(applyChoices(changes, new Set())).toBe("i think we shoud fix teh sidebar");
    expect(applyChoices(changes, new Set([changes.list[1].id, changes.list[3].id]))).toBe("i think we should fix teh sidebar.");
  });
});
