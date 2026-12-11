import { describe, expect, it } from "vitest";
import { buildUnifiedModelChoices, filterUnifiedModels, type UnifiedModelChoice } from "./unifiedModels";

describe("unifiedModels", () => {
  it("puts Favourites first and searches provider names as well as model labels", () => {
    const catalog: UnifiedModelChoice[] = [
      { provider: "codex", model: "gpt-5.4", label: "GPT-5.4" },
      { provider: "claude", model: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { provider: "opencode", model: "deepseek-r1", label: "DeepSeek R1" },
    ];
    const favourites = [
      { provider: "opencode", model: "deepseek-r1" },
      { provider: "claude", model: "claude-sonnet-5-5" },
    ];
    const sorted = filterUnifiedModels(catalog, "", favourites);
    expect(sorted.slice(0, 2).map((m) => m.model)).toEqual(["claude-sonnet-5-5", "deepseek-r1"]);
    expect(sorted[2].model).toBe("gpt-5.4");
    expect(filterUnifiedModels(catalog, "codex").map((m) => m.model)).toEqual(["gpt-5.4"]);
  });

  it("aggregates cross-provider choices, filters by available harnesses, and keeps the current provider first", () => {
    const rawModels = [
      { harness: "codex", id: "gpt-5.4", label: "GPT-5.4", efforts: ["medium", "high"], defaultEffort: "medium" },
      { harness: "claude", id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "medium", "high"], defaultEffort: "high" },
      { harness: "CLAUDE", id: "claude-opus-5-5", label: "Opus 5.5 Duplicate", efforts: ["high"], defaultEffort: "high" },
      { harness: "opencode", id: "deepseek-r1", label: "DeepSeek R1", efforts: [], defaultEffort: null },
      { harness: "gemini", id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", efforts: [], defaultEffort: null },
    ];
    const choices = buildUnifiedModelChoices(rawModels, {
      availableHarnesses: ["claude", "codex", "opencode"],
      currentHarness: "claude",
      currentModel: "claude-sonnet-5-5",
      currentModelLabel: "Sonnet 5.5",
    });
    expect(choices.map((c) => `${c.provider}:${c.model}`)).toEqual([
      "claude:claude-sonnet-5-5",
      "claude:claude-opus-5-5",
      "codex:gpt-5.4",
      "opencode:deepseek-r1",
    ]);
    expect(choices[0]?.label).toBe("Sonnet 5.5");
    const retained = buildUnifiedModelChoices(rawModels, { availableHarnesses: ["codex"], currentHarness: "gemini", currentModel: "gemini-2.5-pro" });
    expect(retained.map((c) => `${c.provider}:${c.model}`)).toEqual(["gemini:gemini-2.5-pro", "codex:gpt-5.4"]);
    expect(buildUnifiedModelChoices(rawModels, { availableHarnesses: [], currentHarness: "claude", currentModel: "claude-opus-5-5" })).toEqual([]);
    expect(
      buildUnifiedModelChoices(rawModels, { availableHarnesses: undefined, currentHarness: "claude" }).map((c) => `${c.provider}:${c.model}`),
    ).toEqual(["claude:claude-opus-5-5", "codex:gpt-5.4", "opencode:deepseek-r1", "gemini:gemini-2.5-pro"]);
  });
});
