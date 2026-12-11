import { describe, expect, it } from "vitest";
import {
  favouriteKey,
  migrateLegacyFavourites,
  normalizeFavourites,
  toggleStarIn,
  moveIn,
} from "@/lib/favouriteList";

const LOADOUTS = (slots: unknown[], favorites: unknown[] = []) => JSON.stringify({ version: 1, slots, favorites });

describe("favouriteList", () => {
  it("normalizes any provider, drops broken rows and keeps Fast only for Claude", () => {
    expect(
      normalizeFavourites([
        { provider: "Claude", model: " claude-opus-5-5 ", effort: "high", fast: true },
        { provider: "antigravity", model: "gemini-4-neon", effort: "", fast: true },
        { provider: "", model: "x" },
        null,
        "nope",
      ]),
    ).toEqual([
      { provider: "claude", model: "claude-opus-5-5", effort: "high", fast: true },
      { provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false },
    ]);
  });

  it("drops exact duplicates but keeps the same model with another effort", () => {
    const list = normalizeFavourites([
      { provider: "codex", model: "gpt-5.4", effort: "high" },
      { provider: "codex", model: "gpt-5.4", effort: "high" },
      { provider: "codex", model: "gpt-5.4", effort: "low" },
    ]);
    expect(list.map(favouriteKey)).toEqual(["codex::gpt-5.4::high::0", "codex::gpt-5.4::low::0"]);
  });

  it("migrates the old favourite slots, then Quick Slots, then starred models into one list", () => {
    const migrated = migrateLegacyFavourites(
      [
        { agent: "claude", model: "claude-opus-5-5", effort: "high", fast: true },
        null,
        { agent: "codex", model: "gpt-5.4", effort: "medium", fast: false },
        null,
        null,
      ],
      LOADOUTS(
        [
          { provider: "opencode", model: "deepseek-r1", effort: null, label: "DeepSeek R1" },
          // Same as the first favourite slot: not repeated.
          { provider: "claude", model: "claude-opus-5-5", effort: "high", label: "Opus 5.5" },
          null,
          { provider: "claude", model: "claude-sonnet-5-5", effort: "low", label: "Sonnet 5.5" },
          null,
        ],
        [
          // Already pinned with an effort: the star adds nothing.
          { provider: "codex", model: "gpt-5.4", addedAt: "2026-01-01T00:00:00.000Z" },
          { provider: "antigravity", model: "gemini-4-neon", label: "Gemini 4 Neon", addedAt: "2026-01-02T00:00:00.000Z" },
        ],
      ),
    );
    expect(migrated).toEqual([
      { provider: "claude", model: "claude-opus-5-5", effort: "high", fast: true },
      { provider: "codex", model: "gpt-5.4", effort: "medium", fast: false },
      { provider: "opencode", model: "deepseek-r1", effort: null, fast: false },
      { provider: "claude", model: "claude-sonnet-5-5", effort: "low", fast: false },
      { provider: "antigravity", model: "gemini-4-neon", effort: null, fast: false },
    ]);
  });

  it("migrates nothing from missing, corrupt or unknown-version data", () => {
    expect(migrateLegacyFavourites(undefined, null)).toEqual([]);
    expect(migrateLegacyFavourites("bad", "{not json")).toEqual([]);
    expect(migrateLegacyFavourites([], JSON.stringify({ version: 9, slots: [{ provider: "claude", model: "x" }] }))).toEqual([]);
  });

  it("stars and unstars a model by provider and model", () => {
    const starred = toggleStarIn([], { provider: "codex", model: "gpt-5.4" });
    expect(starred).toEqual([{ provider: "codex", model: "gpt-5.4", effort: null, fast: false }]);
    const withEffort = [...starred, { provider: "codex", model: "gpt-5.4", effort: "high", fast: false }];
    expect(toggleStarIn(withEffort, { provider: "Codex", model: "gpt-5.4" })).toEqual([]);
  });

  it("moves a favourite, which moves its shortcut", () => {
    const list = normalizeFavourites([
      { provider: "a", model: "1" },
      { provider: "b", model: "2" },
      { provider: "c", model: "3" },
    ]);
    expect(moveIn(list, 2, 0).map((f) => f.provider)).toEqual(["c", "a", "b"]);
    expect(moveIn(list, 0, 9)).toBe(list);
  });
});
