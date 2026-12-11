import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/menu";
import { getFavourites, setFavourites } from "@/lib/favouriteModels";
import type { ModelInfo } from "@/lib/api";
import type { UnifiedModelChoice } from "@/lib/unifiedModels";
import { AgentModelMenu } from "./AgentModelMenu";
import { useAgentModelPicker, type PickerContext, type PickTarget } from "./useAgentModelPicker";

const CLAUDE_MODELS: ModelInfo[] = [
  { harness: "claude", id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"], defaultEffort: "high" } as ModelInfo,
  { harness: "claude", id: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: ["low", "high"], defaultEffort: "high" } as ModelInfo,
];
const CATALOG: UnifiedModelChoice[] = [
  { provider: "claude", model: "claude-opus-5-5", label: "Opus 5.5", defaultEffort: "high" },
  { provider: "claude", model: "claude-sonnet-5-5", label: "Sonnet 5.5", defaultEffort: "high" },
  { provider: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon", defaultEffort: null },
  { provider: "codex", model: "gpt-5.4", label: "GPT-5.4", defaultEffort: "medium" },
];

function Menu({ context, onPick, withAccount = true }: { context: PickerContext; onPick: (t: PickTarget) => void; withAccount?: boolean }) {
  const picker = useAgentModelPicker({ context, agentId: "claude", modelId: "claude-opus-5-5", effort: "high", catalog: CATALOG, onPick });
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger>open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <AgentModelMenu
          picker={picker}
          agent={{ name: "Claude Code", options: [{ id: "claude", name: "Claude Code", hint: "current", onSelect: () => {} }] }}
          account={withAccount ? { label: "Work", accounts: [{ id: "work", label: "Work" } as never], value: "work", onSelect: () => {} } : null}
          model={{ label: "Opus 5.5", models: CLAUDE_MODELS, value: "claude-opus-5-5", onSelect: () => {} }}
          effort={{ label: "High", options: ["low", "high"], value: "high", onSelect: () => {} }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

beforeEach(() => setFavourites([]));
afterEach(() => {
  cleanup();
  setFavourites([]);
});

describe("AgentModelMenu", () => {
  it("shows one Favourites heading with + and edit buttons and the empty hint", () => {
    render(<Menu context="new" onPick={vi.fn()} />);
    const section = screen.getByTestId("favourites-section");
    expect(within(section).getByText("Favourites")).toBeTruthy();
    expect(within(section).getByTestId("favourites-empty").textContent).toBe("Star a model to pin it here");
    expect(screen.queryByText(/Favorites/)).toBeNull();
    // + pins what is selected now, with its effort.
    fireEvent.click(screen.getByTestId("favourites-add"));
    expect(getFavourites()).toEqual([{ provider: "claude", model: "claude-opus-5-5", effort: "high", fast: false }]);
  });

  it("lists favourites one line each with the provider's logo and shortcut, no text chips", () => {
    setFavourites([
      { provider: "claude", model: "claude-opus-5-5", effort: "high", fast: false },
      { provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false },
    ]);
    render(<Menu context="new" onPick={vi.fn()} />);
    const row = screen.getByTestId("favourite-row-1");
    expect(row.querySelector('[data-agent-id="antigravity"][data-agent-icon="brand"]')).toBeTruthy();
    expect(row.textContent).toContain("Gemini 4 Neon");
    expect(row.textContent).not.toContain("Antigravity");
    expect(row.textContent).toMatch(/Alt.*2/);
    // A new session just changes the selection: no "new tab" mark.
    expect(screen.queryByTestId("favourite-new-tab-1")).toBeNull();
  });

  it("in a running chat marks other agents' favourites and hides the Account row", () => {
    setFavourites([{ provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false }]);
    const onPick = vi.fn();
    render(<Menu context="running" onPick={onPick} />);
    expect(screen.getByTestId("favourite-new-tab-0")).toBeTruthy();
    expect(screen.queryByTestId("model-picker-account")).toBeNull();
    fireEvent.click(screen.getByTestId("favourite-row-0"));
    expect(onPick).toHaveBeenCalledWith({ provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false });
  });

  it("hides Favourites in Settings, where they are edited", () => {
    render(<Menu context="settings" onPick={vi.fn()} />);
    expect(screen.queryByTestId("favourites-section")).toBeNull();
    expect(screen.getByTestId("model-picker-account")).toBeTruthy();
  });

  it("shows logos in All providers and stars a model into Favourites", () => {
    const onPick = vi.fn();
    render(<Menu context="new" onPick={onPick} />);
    fireEvent.click(screen.getByTestId("model-picker-all-providers-toggle"));
    const list = screen.getByTestId("model-picker-all-providers");
    expect(list.querySelectorAll('[data-agent-icon="brand"]').length).toBe(CATALOG.length);
    fireEvent.click(within(list).getByTestId("favorite-toggle-codex-gpt-5.4"));
    expect(getFavourites()).toEqual([{ provider: "codex", model: "gpt-5.4", effort: null, fast: false }]);
    fireEvent.click(within(list).getByTestId("unified-model-codex-gpt-5.4"));
    expect(onPick).toHaveBeenCalledWith({ provider: "codex", model: "gpt-5.4", effort: "medium", fast: false });
  });
  it("moves model to model with the arrow keys, and stars the focused row with F or the mouse", async () => {
    render(<Menu context="new" onPick={vi.fn()} />);
    fireEvent.click(screen.getByTestId("model-picker-all-providers-toggle"));
    const list = screen.getByTestId("model-picker-all-providers");
    // The stars are buttons beside their rows, not menu items: the arrow keys skip them.
    expect(within(list).queryAllByRole("menuitem").map((item) => item.getAttribute("data-testid"))).toEqual(CATALOG.map((c) => `unified-model-${c.provider}-${c.model}`));
    const opus = within(list).getByTestId("unified-model-claude-claude-opus-5-5");
    opus.focus();
    fireEvent.keyDown(opus, { key: "ArrowDown" });
    const sonnet = within(list).getByTestId("unified-model-claude-claude-sonnet-5-5");
    await waitFor(() => expect(document.activeElement).toBe(sonnet));
    // The row says how to star it from the keyboard.
    expect(sonnet.getAttribute("aria-keyshortcuts")).toBe("F");
    expect(sonnet.getAttribute("title")).toMatch(/F to star/);
    fireEvent.keyDown(sonnet, { key: "f" });
    expect(getFavourites()).toEqual([{ provider: "claude", model: "claude-sonnet-5-5", effort: null, fast: false }]);
    expect(document.activeElement).toBe(sonnet);
    const star = within(list).getByRole("button", { name: "Unstar Sonnet 5.5" });
    expect(star.getAttribute("aria-pressed")).toBe("true");
    expect(sonnet.getAttribute("title")).toMatch(/F to unstar/);
    fireEvent.click(star);
    expect(getFavourites()).toEqual([]);
  });
});
