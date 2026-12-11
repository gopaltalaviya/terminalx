import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrefs, setPrefs } from "@/lib/prefs";

vi.mock("@/icons", () => new Proxy({}, {
  has: () => true,
  get: (_, prop) => (prop === "then" || typeof prop === "symbol" ? undefined : prop === "__esModule" ? true : (props: Record<string, unknown>) => <svg {...props} />),
}));

const { addTab, send, openSettingRow } = vi.hoisted(() => ({
  addTab: vi.fn(),
  send: vi.fn(),
  openSettingRow: vi.fn(),
}));

vi.mock("@/lib/sessions", () => ({ addTab }));
vi.mock("@/lib/api", () => ({ agent: { send } }));
vi.mock("@/lib/models", async (original) => ({ ...(await original<typeof import("@/lib/models")>()), useModels: () => [] }));
vi.mock("@/lib/settingsLinks", () => ({ openSettingRow }));

const { ReviewMenu } = await import("./ReviewMenu");

beforeEach(() => {
  localStorage.clear();
  setPrefs({ reviewModel: null, lastAgent: "claude", lastModel: { claude: "sonnet" }, lastMode: "ask" });
  addTab.mockReset();
  send.mockReset();
  openSettingRow.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ReviewMenu (PRO-242)", () => {
  const context = {
    scopeLabel: "All changes",
    scope: "all" as const,
    target: "main",
    base: "abc1234",
    head: "def5678",
    files: [
      { path: "src/a.ts", status: "modified" as const, additions: 4, deletions: 2 },
      { path: "src/b.ts", status: "added" as const, additions: 10, deletions: 0 },
    ],
  };

  it("opens a reviewer tab with Start review and stages in composer with Edit before sending", async () => {
    addTab.mockResolvedValue({ id: "rev-tab-1" });
    send.mockResolvedValue(undefined);

    render(<ReviewMenu sessionId="sess-1" context={context} />);
    const trigger = screen.getByTestId("changes-review-menu");
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    const startItem = await screen.findByTestId("review-menu-start");
    expect(startItem.textContent).toContain("Start review");
    expect(startItem.textContent).toContain("Opens a reviewer tab over All changes (2 files)");
    fireEvent.click(startItem);

    await waitFor(() => expect(addTab).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith("sess-1", "rev-tab-1", expect.stringContaining("All changes against main"));

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByTestId("review-menu-preferences"));
    expect(openSettingRow).toHaveBeenCalledWith("defaultModels.reviewModel");
  });
  /** Opens the submenu a menu item leads to, from the keyboard. */
  const openSub = async (testId: string) => {
    const trigger = await screen.findByTestId(testId);
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    return waitFor(() => {
      const menu = document.querySelector<HTMLElement>(`[role="menu"][aria-labelledby="${trigger.id}"]`);
      if (!menu) throw new Error(`${testId} did not open`);
      return menu;
    });
  };
  const openMenu = () => {
    const trigger = screen.getByTestId("changes-review-menu");
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
  };

  it("chooses the review model in the shared picker: agent, model and effort, and back to the default (P8)", async () => {
    render(<ReviewMenu sessionId="sess-1" context={context} />);
    openMenu();
    expect((await screen.findByTestId("review-menu-model")).textContent).toContain("Same as default");
    await openSub("review-menu-model");
    const models = await openSub("review-model-model");
    expect(within(models).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Same as default", "Opus", "Sonnet", "Haiku"]);
    // A model starts on its own default effort, as before.
    fireEvent.click(within(models).getByRole("menuitemradio", { name: "Sonnet" }));
    expect(getPrefs().reviewModel).toEqual({ agent: "claude", model: "sonnet", effort: "medium" });
    openMenu();
    expect((await screen.findByTestId("review-menu-model")).textContent).toContain("Claude Code · Sonnet");
    await openSub("review-menu-model");
    // Another agent starts on its own first model.
    fireEvent.click(within(await openSub("review-model-agent")).getByTestId("review-model-agent-codex"));
    expect(getPrefs().reviewModel).toEqual({ agent: "codex", model: "gpt-5.6-sol", effort: "high" });
    openMenu();
    await openSub("review-menu-model");
    fireEvent.click(within(await openSub("review-model-effort")).getByRole("menuitemradio", { name: "Low" }));
    expect(getPrefs().reviewModel).toEqual({ agent: "codex", model: "gpt-5.6-sol", effort: "low" });
    // No Fast is stored for a review, so the picker offers none.
    openMenu();
    await openSub("review-menu-model");
    expect(screen.queryByText("Fast")).toBeNull();
    fireEvent.click(within(await openSub("review-model-model")).getByRole("menuitemradio", { name: "Same as default" }));
    expect(getPrefs().reviewModel).toBeNull();
  });
});
