/**
 * One Favourites list for every model picker: any provider, its model, an
 * effort (null follows the model's default) and Claude's Fast mode. The first
 * five carry the Alt+1–5 shortcuts. Pure helpers only: the stored list lives
 * in the preferences (`favourites`), read and written by `@/lib/favouriteModels`.
 *
 * Older builds kept three lists: five favourite slots (Claude and Codex only),
 * five Quick Slots and starred models. `migrateLegacyFavourites` folds them
 * into this one, once, in that order.
 */

export interface Favourite {
  provider: string;
  model: string;
  effort: string | null;
  fast: boolean;
}

/** How many favourites carry a keyboard shortcut. */
export const FAVOURITE_SHORTCUT_COUNT = 5;
/** Kept short enough to scan in a menu. */
export const FAVOURITE_LIMIT = 30;

/** Where the Quick Slots and starred models of older builds were kept. */
export const LEGACY_LOADOUTS_STORAGE_KEY = "terminalx:model-loadouts:v1";

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

export function favouriteKey(fav: Favourite): string {
  return `${fav.provider}::${fav.model}::${fav.effort ?? ""}::${fav.fast ? 1 : 0}`;
}

export function sameModel(fav: Pick<Favourite, "provider" | "model">, provider: string, model: string): boolean {
  return fav.provider === provider.trim().toLowerCase() && fav.model === model.trim();
}

/** One stored row, or null when it is not one. `agent` is read as the provider (older slots). */
export function asFavourite(raw: unknown): Favourite | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const provider = text(record.provider ?? record.agent)?.toLowerCase() ?? null;
  const model = text(record.model);
  if (!provider || !model) return null;
  return { provider, model, effort: text(record.effort), fast: provider === "claude" && record.fast === true };
}

export function normalizeFavourites(raw: unknown): Favourite[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Favourite[] = [];
  for (const item of raw) {
    const fav = asFavourite(item);
    if (!fav) continue;
    const key = favouriteKey(fav);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(fav);
    if (out.length >= FAVOURITE_LIMIT) break;
  }
  return out;
}

/**
 * The older favourite slots first (they had shortcuts), then the Quick Slots,
 * then starred models. A star for a model already pinned with an effort adds nothing.
 */
export function migrateLegacyFavourites(favouriteSlots: unknown, loadoutsJson: string | null): Favourite[] {
  const list = normalizeFavourites(favouriteSlots);
  const quickSlots: Favourite[] = [];
  const stars: Favourite[] = [];
  if (loadoutsJson) {
    try {
      const parsed = JSON.parse(loadoutsJson) as { version?: unknown; slots?: unknown; favorites?: unknown } | null;
      if (parsed && typeof parsed === "object" && parsed.version === 1) {
        if (Array.isArray(parsed.slots)) {
          for (const slot of parsed.slots) {
            const fav = asFavourite(slot);
            if (fav) quickSlots.push(fav);
          }
        }
        if (Array.isArray(parsed.favorites)) {
          for (const star of parsed.favorites) {
            const fav = asFavourite(star);
            if (fav) stars.push({ ...fav, effort: null, fast: false });
          }
        }
      }
    } catch {
      /* A broken record migrates nothing. */
    }
  }
  // A Quick Slot had no Fast mode: one that matches a slot but for Fast is the same pin.
  for (const slot of quickSlots) {
    if (list.length >= FAVOURITE_LIMIT) break;
    if (list.some((fav) => sameModel(fav, slot.provider, slot.model) && fav.effort === slot.effort)) continue;
    list.push(slot);
  }
  for (const star of stars) {
    if (list.length >= FAVOURITE_LIMIT) break;
    if (list.some((fav) => sameModel(fav, star.provider, star.model))) continue;
    list.push(star);
  }
  return list;
}

/** Star a model (no effort: it follows the model's default), or unstar every pin of it. */
export function toggleStarIn(list: readonly Favourite[], target: { provider: string; model: string }): Favourite[] {
  const provider = target.provider.trim().toLowerCase();
  const model = target.model.trim();
  if (!provider || !model) return [...list];
  if (list.some((fav) => sameModel(fav, provider, model))) {
    return list.filter((fav) => !sameModel(fav, provider, model));
  }
  return normalizeFavourites([...list, { provider, model, effort: null, fast: false }]);
}

export function moveIn(list: readonly Favourite[], from: number, to: number): readonly Favourite[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
