import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPrefs } from "@/lib/prefs";
import { getFavourites, setFavourites } from "@/lib/favouriteModels";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import { DefaultModelsSettings } from "./DefaultModelsSettings";

beforeEach(() => {
  localStorage.clear();
  setPrefs({ favourites: [] });
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "agent_settings") {
      return Promise.resolve({
        readOnlyCommands: true,
        idleStopMinutes: 60,
        claudeOutputStyle: "default",
        codexPersonality: "pragmatic",
      });
    }
    if (cmd === "set_claude_output_style") {
      return Promise.resolve({
        readOnlyCommands: true,
        idleStopMinutes: 60,
        claudeOutputStyle: args?.style ?? "default",
        codexPersonality: "pragmatic",
      });
    }
    if (cmd === "set_codex_personality") {
      return Promise.resolve({
        readOnlyCommands: true,
        idleStopMinutes: 60,
        claudeOutputStyle: "default",
        codexPersonality: args?.personality ?? "pragmatic",
      });
    }
    if (cmd === "list_models") return Promise.resolve([]);
    return Promise.resolve(null);
  });
});

afterEach(cleanup);

describe("DefaultModelsSettings (PRO-219)", () => {
  it("edits the one Favourites list: any provider, the first is the default, drag reorders and moves the shortcut", async () => {
    setFavourites([
      { provider: "claude", model: "opus", effort: "high", fast: true },
      { provider: "codex", model: "gpt-5.6-sol", effort: "high", fast: false },
      { provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false },
    ]);

    render(<DefaultModelsSettings />);

    expect(screen.getByRole("heading", { name: "Favourites" })).toBeTruthy();
    for (let i = 0; i < 3; i++) expect(screen.getByTestId(`favourite-slot-${i}`)).toBeTruthy();
    expect(screen.queryByTestId("favourite-slot-3")).toBeNull();
    // Another provider keeps its official logo, no text chip.
    expect(screen.getByTestId("favourite-slot-2").querySelector('[data-agent-id="antigravity"][data-agent-icon="brand"]')).toBeTruthy();
    expect(screen.getByTestId("slot-default-badge").textContent).toBe("DEFAULT");
    expect(screen.getByText("The first starts new sessions")).toBeTruthy();
    expect(screen.getByTestId("favourite-slot-1").textContent).toMatch(/Alt.*2/);
    expect(screen.getByTestId("favourites-add-row")).toBeTruthy();

    const dt = {
      effectAllowed: "move",
      data: {} as Record<string, string>,
      setData(k: string, v: string) {
        this.data[k] = v;
      },
      getData(k: string) {
        return this.data[k] ?? "";
      },
    };
    fireEvent.dragStart(screen.getByTestId("favourite-slot-1"), { dataTransfer: dt });
    fireEvent.dragOver(screen.getByTestId("favourite-slot-0"), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId("favourite-slot-0"), { dataTransfer: dt });
    expect(getFavourites()[0]?.provider).toBe("codex");
  });

  it("shows the empty hint with no favourites", () => {
    render(<DefaultModelsSettings />);
    expect(screen.getByText("Star a model to pin it here")).toBeTruthy();
    expect(screen.queryByTestId("favourite-slot-0")).toBeNull();
  });

  it("loads and saves Claude output style and Codex personality via Tauri commands", async () => {
    render(<DefaultModelsSettings />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("agent_settings"));
    expect(screen.getByTestId("claude-output-style-trigger").textContent).toContain("Default");
    expect(screen.getByTestId("codex-personality-trigger").textContent).toContain("Pragmatic");
  });
});
