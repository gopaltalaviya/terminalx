import { afterEach, describe, expect, it, vi } from "vitest";
import { replaceUndoable } from "./undoableReplace";

function field(value: string) {
  const textarea = document.createElement("textarea");
  textarea.value = value;
  document.body.append(textarea);
  return textarea;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("replaceUndoable", () => {
  it("replaces the whole text as one native edit, so Ctrl+Z restores the original", () => {
    const textarea = field("fix teh prompt");
    const exec = vi.fn((_command: string, _ui: boolean, text?: string) => {
      textarea.value = text ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    const fallback = vi.fn();
    replaceUndoable(textarea, "Fix the prompt", fallback);
    expect(exec).toHaveBeenCalledWith("insertText", false, "Fix the prompt");
    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("falls back to setting the draft where the browser has no undoable insert", () => {
    const textarea = field("fix teh prompt");
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    const fallback = vi.fn();
    replaceUndoable(textarea, "Fix the prompt", fallback);
    expect(fallback).toHaveBeenCalledWith("Fix the prompt");
  });

  it("falls back without a field", () => {
    const fallback = vi.fn();
    replaceUndoable(null, "Fixed", fallback);
    expect(fallback).toHaveBeenCalledWith("Fixed");
  });
});
