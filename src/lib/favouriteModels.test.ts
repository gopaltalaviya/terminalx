import { beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("favourites store", () => {
  it("migrates favourite slots, Quick Slots and stars from older builds once, on load", async () => {
    localStorage.setItem(
      "raccoon.prefs",
      JSON.stringify({
        favouriteModelSlots: [{ agent: "codex", model: "gpt-5.4", effort: "high", fast: false }, null, null, null, null],
      }),
    );
    localStorage.setItem(
      "terminalx:model-loadouts:v1",
      JSON.stringify({
        version: 1,
        slots: [{ provider: "opencode", model: "deepseek-r1", effort: null, label: "DeepSeek R1" }, null, null, null, null],
        favorites: [{ provider: "antigravity", model: "gemini-4-neon", addedAt: "2026-01-01T00:00:00.000Z" }],
      }),
    );
    const { getFavourites } = await import("@/lib/favouriteModels");
    expect(getFavourites()).toEqual([
      { provider: "codex", model: "gpt-5.4", effort: "high", fast: false },
      { provider: "opencode", model: "deepseek-r1", effort: null, fast: false },
      { provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false },
    ]);
    const saved = JSON.parse(localStorage.getItem("raccoon.prefs") ?? "{}");
    expect(saved.favourites).toHaveLength(3);
    expect(saved.favouriteModelSlots).toBeUndefined();

    // Once migrated, an emptied list stays empty: the old records are not read again.
    const { setFavourites } = await import("@/lib/favouriteModels");
    setFavourites([]);
    vi.resetModules();
    const again = await import("@/lib/favouriteModels");
    expect(again.getFavourites()).toEqual([]);
  });

  it("stars, pins with effort, moves and removes; the first becomes the new-chat default", async () => {
    const store = await import("@/lib/favouriteModels");
    const { getPrefs } = await import("@/lib/prefs");
    store.toggleStar({ provider: "codex", model: "gpt-5.4" });
    expect(store.isStarred("codex", "gpt-5.4")).toBe(true);
    expect(store.addFavourite({ provider: "claude", model: "claude-opus-5-5", effort: "high", fast: true })).toBe(1);
    // The same pin twice is the one already there.
    expect(store.addFavourite({ provider: "claude", model: "claude-opus-5-5", effort: "high", fast: true })).toBe(1);
    store.moveFavourite(1, 0);
    expect(store.getFavourites()[0]).toMatchObject({ provider: "claude", effort: "high" });
    expect(getPrefs().lastAgent).toBe("claude");
    expect(getPrefs().lastModel.claude).toBe("claude-opus-5-5");
    expect(store.favouriteShortcutIndex(store.getFavourites()[1])).toBe(1);
    store.removeFavourite(0);
    expect(store.getFavourites()).toEqual([{ provider: "codex", model: "gpt-5.4", effort: null, fast: false }]);
    store.toggleStar({ provider: "codex", model: "gpt-5.4" });
    expect(store.getFavourites()).toEqual([]);
  });

  it("gives review the first favourite only when it is Claude or Codex", async () => {
    const store = await import("@/lib/favouriteModels");
    store.setFavourites([{ provider: "opencode", model: "deepseek-r1", effort: null, fast: false }]);
    expect(store.defaultFavouriteSlot()).toBeNull();
    store.setFavourites([{ provider: "codex", model: "gpt-5.4", effort: "low", fast: false }]);
    expect(store.defaultFavouriteSlot()).toEqual({ agent: "codex", model: "gpt-5.4", effort: "low", fast: false });
  });
});
