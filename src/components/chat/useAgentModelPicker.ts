import { useMemo, useState } from "react";
import {
  addFavourite,
  FAVOURITE_SHORTCUT_COUNT,
  FAVOURITE_SHORTCUT_IDS,
  isStarred,
  toggleStar,
  useFavourites,
  type Favourite,
  type FavouriteShortcutId,
} from "@/lib/favouriteModels";
import { favouriteKey, sameModel } from "@/lib/favouriteList";
import { prettyModelId } from "@/lib/models";
import { filterUnifiedModels, type UnifiedModelChoice } from "@/lib/unifiedModels";

/**
 * Where a picker is, which decides what it shows and what picking does (P8):
 * - `new`: a new session; picking anything sets the selection.
 * - `running`: a running chat; the same agent switches live, another agent offers the P6 choice.
 * - `settings`: Settings › Default models; Favourites are edited on that page, so not listed.
 * - `dialog`: continue / hand off forms; picking fills the form.
 * - `automation`: automations, bots, schedules and the issue pipeline; Fast says what it costs.
 */
export type PickerContext = "new" | "running" | "settings" | "dialog" | "automation";

/** A model to pick, from Favourites, All providers, search or a shortcut. */
export type PickTarget = Favourite;

export interface FavouriteRow {
  fav: Favourite;
  index: number;
  label: string;
  /** Another agent's model: in a running chat it cannot switch in place. */
  otherAgent: boolean;
  current: boolean;
  shortcut: FavouriteShortcutId | null;
  /** Another agent's model where this place cannot change the agent. */
  unavailable: boolean;
}

export interface AgentModelPickerInput {
  context: PickerContext;
  /** The agent selected now, or running in the tab. */
  agentId: string;
  modelId: string | null;
  effort: string | null;
  fast?: boolean;
  /** Every provider's models, the current agent's included. */
  catalog: readonly UnifiedModelChoice[];
  /** What picking a model does here. */
  onPick: (target: PickTarget) => void;
  /** The agents a pick may land on, when a place cannot offer every one (a form's own list, a fixed agent). */
  agents?: readonly string[];
}

/** Which sections a picker shows in each place (the P8 show/hide matrix). */
export function pickerSections(context: PickerContext) {
  return {
    favourites: context !== "settings",
    account: context !== "running",
    fastCostHint: context === "automation",
    /** Another agent's model opens a choice, not a switch. */
    otherAgentOpensTab: context === "running",
  };
}

/** One data hook for every model picker: Favourites, search, All providers, stars and the apply rule. */
export function useAgentModelPicker({ context, agentId, modelId, effort, fast = false, catalog, onPick, agents }: AgentModelPickerInput) {
  const favourites = useFavourites();
  const [query, setQuery] = useState("");
  const agent = agentId.trim().toLowerCase();
  const sections = pickerSections(context);

  const labelOf = (provider: string, model: string) =>
    catalog.find((choice) => sameModel({ provider: choice.provider.toLowerCase(), model: choice.model }, provider, model))?.label ??
    prettyModelId(model);

  const rows: FavouriteRow[] = favourites.map((fav, index) => ({
    fav,
    index,
    label: labelOf(fav.provider, fav.model),
    otherAgent: fav.provider !== agent,
    current:
      fav.provider === agent &&
      fav.model === modelId &&
      (fav.effort === null || fav.effort === effort) &&
      (fav.provider !== "claude" || fav.fast === fast),
    shortcut: index < FAVOURITE_SHORTCUT_COUNT ? FAVOURITE_SHORTCUT_IDS[index] : null,
    unavailable: !!agents && !agents.some((id) => id.trim().toLowerCase() === fav.provider),
  }));

  const sorted = useMemo(() => filterUnifiedModels(catalog, query, favourites), [catalog, query, favourites]);
  const otherProviders = useMemo(() => sorted.filter((choice) => choice.provider.trim().toLowerCase() !== agent), [sorted, agent]);
  const current: Favourite | null = agent && modelId ? { provider: agent, model: modelId, effort, fast: agent === "claude" && fast } : null;
  const currentPinned = !!current && favourites.some((fav) => favouriteKey(fav) === favouriteKey(current));

  return {
    context,
    sections,
    agentId: agent,
    favourites: rows,
    query,
    setQuery,
    /** Every provider's models, Favourites first, filtered by the search. */
    allProviders: sorted,
    /** The same, without the current agent's (its own list is the Model row). */
    otherProviders,
    catalogSize: catalog.length,
    labelOf,
    isStarred,
    toggleStar: (provider: string, model: string) => toggleStar({ provider, model }),
    /** Pin what is selected now, with its effort and Fast. */
    canAddCurrent: !!current && !currentPinned,
    addCurrent: () => {
      if (current) addFavourite(current);
    },
    /** In a running chat, picking this provider's model opens the P6 choice rather than switching. */
    opensChoice: (provider: string) => sections.otherAgentOpensTab && provider.trim().toLowerCase() !== agent,
    pick: (target: PickTarget) => onPick({ ...target, provider: target.provider.trim().toLowerCase() }),
    pickChoice: (choice: UnifiedModelChoice) =>
      onPick({ provider: choice.provider.trim().toLowerCase(), model: choice.model, effort: choice.defaultEffort ?? null, fast: false }),
  };
}

export type AgentModelPicker = ReturnType<typeof useAgentModelPicker>;
