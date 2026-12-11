import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiEditorBackend, DraftSelection } from "@/lib/aiEdit";
import { setPrefs } from "@/lib/prefs";
import { ComposerAiEditor } from "./ComposerAiEditor";

/** Opens on Style first unless asked, so a test chooses when Fix starts checking. */
function setup(answer: () => Promise<string>, draft = "fix teh prompt", { selection = null as DraftSelection | null, startOpen = true } = {}) {
  const backend: AiEditorBackend = { run: vi.fn(answer), cancel: vi.fn() };
  const onApply = vi.fn();
  const onApplyAndSend = vi.fn();
  const onOpenChange = vi.fn();
  const element = (text: string, open = true, chosen: DraftSelection | null = selection) => (
    <ComposerAiEditor draft={text} selection={chosen} backend={backend} disabled={false} reason={null} open={open} onOpenChange={onOpenChange} onApply={onApply} onApplyAndSend={onApplyAndSend} canSend />
  );
  const view = render(element(draft, startOpen));
  return { backend, onApply, onApplyAndSend, view, element };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  setPrefs({ aiEditorModel: "haiku", englishVariant: "system" });
});

describe("ComposerAiEditor", () => {
  it("starts checking on Fix as soon as it opens, shows a word diff, and applies only when asked", async () => {
    const { backend, onApply } = setup(async () => "Fix the prompt");
    expect(backend.run).toHaveBeenCalledTimes(1);
    expect(backend.run).toHaveBeenCalledWith({ kind: "fix" }, "fix teh prompt", expect.any(String));
    const diff = await screen.findByTestId("ai-editor-diff");
    expect([...diff.querySelectorAll("del")].map((part) => part.textContent)).toEqual(["fix", "teh"]);
    expect([...diff.querySelectorAll("ins")].map((part) => part.textContent)).toEqual(["Fix", "the"]);
    expect(screen.getByText("2 suggestions")).toBeTruthy();
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("ai-editor-apply"));
    expect(onApply).toHaveBeenCalledWith("Fix the prompt");
  });

  it("hands the result to Apply & send", async () => {
    const { onApplyAndSend } = setup(async () => "Fix the prompt");
    fireEvent.click(await screen.findByTestId("ai-editor-apply-send"));
    expect(onApplyAndSend).toHaveBeenCalledWith("Fix the prompt");
  });

  it("never applies over a draft edited since it asked", async () => {
    const { view, element } = setup(async () => "Fix the prompt");
    await screen.findByTestId("ai-editor-apply");
    view.rerender(element("fix teh prompt, and more"));
    expect(screen.queryByTestId("ai-editor-apply")).toBeNull();
    expect(screen.getByText(/The draft changed/)).toBeTruthy();
  });

  it("says when there is nothing to change", async () => {
    setup(async () => "fix teh prompt");
    expect(await screen.findByText("Looks good. Nothing to change.")).toBeTruthy();
    expect(screen.queryByTestId("ai-editor-apply")).toBeNull();
  });

  it("shows a failure with Retry, which runs again", async () => {
    const { backend } = setup(() => Promise.reject("Sign in to Claude Code to use the AI Editor."));
    expect(await screen.findByText("Sign in to Claude Code to use the AI Editor.")).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retry);
    await waitFor(() => expect(backend.run).toHaveBeenCalledTimes(2));
  });

  it("cancels the run when it is closed, and ignores a late answer", async () => {
    let answer: (text: string) => void = () => undefined;
    const { backend, view, element, onApply } = setup(() => new Promise((resolve) => { answer = resolve; }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    view.rerender(element("fix teh prompt", false));
    await waitFor(() => expect(backend.cancel).toHaveBeenCalledTimes(1));
    answer("Late");
    await Promise.resolve();
    expect(screen.queryByText("Late")).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("uses OnyxSelect without native select in Translate mode and passes the chosen language", async () => {
    const { backend, view } = setup(async () => "Corrige el prompt");
    await screen.findByTestId("ai-editor-apply");
    fireEvent.click(screen.getByRole("radio", { name: "Translate" }));
    expect(view.container.querySelector("select")).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "Into" }));
    fireEvent.click(screen.getByRole("option", { name: "Spanish" }));
    fireEvent.click(screen.getByTestId("ai-editor-run"));
    expect(backend.run).toHaveBeenCalledWith({ kind: "translate", language: "Spanish" }, "fix teh prompt", expect.any(String));
    expect(await screen.findByText("Corrige el prompt")).toBeTruthy();
  });

  it("says which model checks the draft and where it is sent", async () => {
    setPrefs({ aiEditorModel: "sonnet" });
    setup(async () => "Fix the prompt");
    expect(await screen.findByText(/Checked with Claude Sonnet/)).toBeTruthy();
    expect(screen.getByText(/your draft is sent to Anthropic/i)).toBeTruthy();
  });

  it("says where the draft is sent from the moment it opens, while the check is still running", () => {
    setup(() => new Promise<string>(() => undefined));
    expect(screen.getByTestId("ai-editor-provider").textContent).toMatch(/your draft is sent to Anthropic/i);
  });

  it("puts initial focus on the main action, not the close button", async () => {
    setup(async () => "Fix the prompt");
    const apply = await screen.findByTestId("ai-editor-apply");
    await waitFor(() => expect(document.activeElement).toBe(apply));
    expect(document.activeElement?.getAttribute("aria-label")).not.toBe("Close AI Editor");
  });

  it("with text selected, checks and replaces only the selection", async () => {
    const draft = "please fix teh sidebar now";
    const { backend, onApply } = setup(async () => "fix the sidebar", draft, { selection: { start: 7, end: 22 } });
    expect(backend.run).toHaveBeenCalledWith({ kind: "fix" }, "fix teh sidebar", expect.any(String));
    expect(screen.getByText(/selected text/i)).toBeTruthy();
    fireEvent.click(await screen.findByTestId("ai-editor-apply"));
    expect(onApply).toHaveBeenCalledWith("please fix the sidebar now");
  });

  it("drops a selection made on an earlier draft and checks the whole new draft", async () => {
    const { backend, view, element } = setup(async () => "x", "please fix teh sidebar now", { selection: { start: 7, end: 22 }, startOpen: false });
    view.rerender(element("a different draft entirely", false));
    view.rerender(element("a different draft entirely", true));
    await waitFor(() => expect(backend.run).toHaveBeenCalledWith({ kind: "fix" }, "a different draft entirely", expect.any(String)));
  });

  it("reviews like track changes: reject one change, apply the rest, or accept all", async () => {
    const { onApply } = setup(async () => "I think we should fix the sidebar.", "i think we shoud fix teh sidebar");
    const rejectTeh = await screen.findByRole("button", { name: /Reject change 3: teh to the/ });
    fireEvent.click(rejectTeh);
    expect(rejectTeh.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTestId("ai-editor-apply"));
    expect(onApply).toHaveBeenLastCalledWith("I think we should fix teh sidebar.");
    fireEvent.click(screen.getByTestId("ai-editor-accept-all"));
    expect(onApply).toHaveBeenLastCalledWith("I think we should fix the sidebar.");
  });

  it("applies with Enter", async () => {
    const { onApply } = setup(async () => "Fix the prompt");
    await screen.findByTestId("ai-editor-apply");
    fireEvent.keyDown(screen.getByTestId("ai-editor-panel"), { key: "Enter" });
    expect(onApply).toHaveBeenCalledWith("Fix the prompt");
  });

  it("does not rely on colour: screen readers hear added and removed", async () => {
    setup(async () => "Fix the prompt");
    const diff = await screen.findByTestId("ai-editor-diff");
    expect(diff.textContent).toContain("removed: fix");
    expect(diff.textContent).toContain("added: Fix");
    expect(diff.querySelector(".sr-only")).toBeTruthy();
  });
});
