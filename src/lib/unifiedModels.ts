/**
 * Every provider's models as one list, for a picker's search and its
 * "All providers" section: built from the model catalog, the current agent's first.
 */
import { prettyModelId } from "@/lib/models";

export interface UnifiedModelChoice {
  provider: string;
  model: string;
  label: string;
  efforts?: readonly string[];
  defaultEffort?: string | null;
  description?: string | null;
}

export interface UnifiedModelSource {
  id: string;
  harness?: string | null;
  label?: string | null;
  efforts?: readonly string[];
  defaultEffort?: string | null;
  description?: string | null;
}

export interface BuildUnifiedModelChoicesOptions {
  /** Optional allowlist of available provider/harness IDs (`currentHarness` is always retained). */
  availableHarnesses?: readonly string[] | null;
  /** Currently active harness/provider ID; its models are placed first. */
  currentHarness?: string | null;
  /** Currently active model ID; synthesized if absent from the catalog. */
  currentModel?: string | null;
  /** Display label fallback when synthesizing `currentModel`. */
  currentModelLabel?: string | null;
}

function normalizeProvider(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function favoriteKey(provider: string, model: string): string {
  return `${provider.trim().toLowerCase()}::${model.trim()}`;
}

/** Human-readable provider display name. */
export function providerDisplayName(provider: string): string {
  switch (provider.toLowerCase()) {
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    case "opencode":
      return "OpenCode";
    case "cursor":
      return "Cursor";
    case "gemini":
      return "Gemini";
    case "ollama":
      return "Ollama";
    default:
      return provider.charAt(0).toUpperCase() + provider.slice(1);
  }
}

/**
 * Aggregate cross-provider `ModelInfo` entries into deduplicated `UnifiedModelChoice[]`
 * suitable for `ModelLoadoutsPicker`, ordering the current provider's models first while
 * keeping other available providers selectable for cross-provider loadouts.
 */
export function buildUnifiedModelChoices(
  models: readonly UnifiedModelSource[],
  options: BuildUnifiedModelChoicesOptions = {},
): UnifiedModelChoice[] {
  const currentProvider = normalizeProvider(options.currentHarness);
  const allowedProviders =
    options.availableHarnesses !== undefined && options.availableHarnesses !== null
      ? new Set(
          options.availableHarnesses
            .map((harness) => normalizeProvider(harness))
            .filter((harness): harness is string => harness !== null),
        )
      : null;
  if (allowedProviders && allowedProviders.size === 0) {
    return [];
  }

  const seen = new Set<string>();
  const currentGroup: UnifiedModelChoice[] = [];
  const otherGroup: UnifiedModelChoice[] = [];

  for (const model of models) {
    const provider = normalizeProvider(model.harness) ?? currentProvider;
    const modelId = typeof model.id === "string" ? model.id.trim() : "";
    if (!provider || !modelId) continue;
    if (allowedProviders && !allowedProviders.has(provider) && provider !== currentProvider) {
      continue;
    }
    const key = favoriteKey(provider, modelId);
    if (seen.has(key)) continue;
    seen.add(key);

    const choice: UnifiedModelChoice = {
      provider,
      model: modelId,
      label: model.label?.trim() || prettyModelId(modelId),
      efforts: model.efforts,
      defaultEffort: model.defaultEffort ?? null,
      description: model.description ?? null,
    };
    if (currentProvider && provider === currentProvider) {
      currentGroup.push(choice);
    } else {
      otherGroup.push(choice);
    }
  }

  const currentModelId = options.currentModel?.trim() ?? "";
  if (currentProvider && currentModelId) {
    const key = favoriteKey(currentProvider, currentModelId);
    if (!seen.has(key)) {
      currentGroup.unshift({
        provider: currentProvider,
        model: currentModelId,
        label: options.currentModelLabel?.trim() || prettyModelId(currentModelId),
      });
    }
  }

  return [...currentGroup, ...otherGroup];
}

/**
 * Filter unified provider-agnostic model choices by query, keeping Favourites first.
 */
export function filterUnifiedModels(
  models: readonly UnifiedModelChoice[],
  query: string,
  favourites: readonly { provider: string; model: string }[] = [],
): UnifiedModelChoice[] {
  const needle = query.trim().toLowerCase();
  const favSet = new Set(favourites.map((fav) => favoriteKey(fav.provider, fav.model)));
  const matched = needle
    ? models.filter((choice) => {
        const hay = `${choice.provider} ${providerDisplayName(choice.provider)} ${choice.model} ${choice.label} ${choice.description ?? ""}`.toLowerCase();
        return hay.includes(needle);
      })
    : [...models];

  return matched.sort((a, b) => {
    const aFav = favSet.has(favoriteKey(a.provider, a.model)) ? 0 : 1;
    const bFav = favSet.has(favoriteKey(b.provider, b.model)) ? 0 : 1;
    if (aFav !== bFav) return aFav - bFav;
    return 0;
  });
}
