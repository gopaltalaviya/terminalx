import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, Copy, Gripper, More, Plus, Star, Trash2, Zap } from "@/icons";
import { AgentMark, agentName } from "@/components/AgentMark";
import { AgentModelMenu } from "@/components/chat/AgentModelMenu";
import { useAgentModelPicker } from "@/components/chat/useAgentModelPicker";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { useAccount } from "@/lib/account";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { agentSettings, errorMessage, type ModelInfo } from "@/lib/api";
import { showError } from "@/lib/errorToasts";
import {
  CLAUDE_OUTPUT_STYLE_OPTIONS,
  CODEX_PERSONALITY_OPTIONS,
  FAVOURITE_SHORTCUT_COUNT,
  FAVOURITE_SHORTCUT_IDS,
  addFavourite,
  makeDefaultFavourite,
  moveFavourite,
  removeFavourite,
  updateFavourite,
  useFavourites,
  type ClaudeOutputStyle,
  type CodexPersonality,
  type Favourite,
  type FavouriteAgent,
} from "@/lib/favouriteModels";
import { shareableSlots, slotsLink } from "@/lib/favouriteSlots";
import { getPrefs, type FavouriteSlot } from "@/lib/prefs";
import { useSessionStore } from "@/lib/sessions";
import { buildUnifiedModelChoices } from "@/lib/unifiedModels";
import { sharedSetupsApi, useSharedSetupsOrg } from "@/lib/sharedSetups";
import { supportsFastMode } from "@/components/chat/FastModeControls";
import { useShortcutKeycaps } from "@/lib/hotkeys";
import { EFFORT_LABEL, modelLabel, prettyModelId, useModels } from "@/lib/models";
import { setReviewModel, useReviewModel } from "@/lib/onDemandReview";
import { joinKeycaps } from "@/lib/shortcuts";
import { RegisteredSetting } from "./settingsRegistry";

type SlotModelChoice = Pick<ModelInfo, "id" | "label" | "efforts" | "defaultEffort">;

const FALLBACK_MODELS: Record<FavouriteAgent, readonly SlotModelChoice[]> = {
  claude: [
    { id: "opus", label: "Opus", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    { id: "sonnet", label: "Sonnet", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    { id: "haiku", label: "Haiku", efforts: [], defaultEffort: null },
  ],
  codex: [
    { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    { id: "gpt-5.4", label: "GPT-5.4", efforts: ["low", "medium", "high"], defaultEffort: "medium" },
  ],
};

function agentLabel(agent: FavouriteAgent): string {
  return agent === "claude" ? "Claude Code" : "Codex";
}

/**
 * The shared picker (P8, `settings`: no Favourites section, they are this page)
 * choosing one favourite's agent, model, effort and Fast. `onPick` saves it.
 */
function FavouriteEditorMenu({ fav, onPick, children }: { fav: Favourite | null; onPick: (next: Favourite) => void; children?: React.ReactNode }) {
  const harnesses = useSessionStore().harnesses;
  const all = useModels();
  const provider = fav?.provider ?? getPrefs().lastAgent ?? "claude";
  const live = all.filter((m) => m.harness === provider);
  const fallback = (FALLBACK_MODELS as Record<string, readonly SlotModelChoice[]>)[provider] ?? [];
  const models: readonly ModelInfo[] = live.length > 0 ? live : (fallback as ModelInfo[]);
  const catalog = useMemo(() => buildUnifiedModelChoices(all, { currentHarness: provider }), [all, provider]);
  const firstOf = (agent: string): Favourite => {
    const list = all.filter((m) => m.harness === agent);
    const options = list.length > 0 ? list : ((FALLBACK_MODELS as Record<string, readonly SlotModelChoice[]>)[agent] ?? []);
    const first = options.find((m) => (m as ModelInfo).isDefault) ?? options[0];
    return { provider: agent, model: first?.id ?? "", effort: first?.defaultEffort ?? null, fast: false };
  };
  const picker = useAgentModelPicker({
    context: "settings",
    agentId: provider,
    modelId: fav?.model ?? null,
    effort: fav?.effort ?? null,
    fast: fav?.fast ?? false,
    catalog,
    onPick,
  });
  const current = models.find((m) => m.id === fav?.model);
  const modelName = fav ? (current?.label ?? prettyModelId(fav.model)) : "Choose";
  const fastSupported = !!fav && supportsFastMode(fav.provider, fav.model);
  return (
    <AgentModelMenu
      picker={picker}
      testIdPrefix="favourite-editor"
      agent={{
        name: harnesses.find((h) => h.id === provider)?.name ?? agentName(provider),
        options: harnesses.map((h) => ({
          id: h.id,
          name: h.name,
          hint: h.id === provider ? "current" : !h.available ? "not installed" : null,
          more: !h.available,
          onSelect: () => {
            const next = firstOf(h.id);
            if (next.model) onPick(next);
          },
        })),
      }}
      model={{
        label: modelName,
        models,
        value: fav?.model ?? "",
        onSelect: (id) => {
          const chosen = models.find((m) => m.id === id);
          const effort = fav?.effort && chosen?.efforts.includes(fav.effort) ? fav.effort : (chosen?.defaultEffort ?? chosen?.efforts[0] ?? null);
          onPick({ provider, model: id, effort, fast: provider === "claude" && supportsFastMode("claude", id) && fav?.fast === true });
        },
      }}
      effort={
        fav && current && current.efforts.length > 0
          ? {
              label: fav.effort ? (EFFORT_LABEL[fav.effort] ?? fav.effort) : "Default",
              options: current.efforts,
              value: fav.effort ?? "",
              allowDefault: true,
              onSelect: (effort) => onPick({ ...fav, effort: effort || null }),
            }
          : null
      }
      fast={
        fav && fav.provider === "claude" ? (
          <DropdownMenuItem
            disabled={!fastSupported}
            onSelect={(e) => {
              e.preventDefault();
              if (fastSupported) onPick({ ...fav, fast: !fav.fast });
            }}
            data-testid="favourite-editor-fast"
            className="flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-1.5">
              <Zap aria-hidden className="size-3.5 text-warning" />
              <span>Fast mode</span>
            </span>
            <span className="text-xs text-faint">{fav.fast ? "On" : "Off"}</span>
          </DropdownMenuItem>
        ) : null
      }
      extra={children}
    />
  );
}

function SlotEditorRow({
  index,
  fav,
  shortcutText,
  dragActive,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: {
  index: number;
  fav: Favourite;
  shortcutText: string;
  dragActive: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}) {
  const modelName = modelLabel(fav.provider, fav.model);
  const effortLabel = fav.effort ? (EFFORT_LABEL[fav.effort] ?? fav.effort) : null;

  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      data-testid={`favourite-slot-${index}`}
      className={cn(
        "flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-veil-raised/40",
        dragActive && "bg-selected ring-1 ring-inset ring-accent",
      )}
    >
      <Gripper aria-hidden className="size-3.5 shrink-0 cursor-grab text-faint" />
      <span className="inline-flex min-w-12 shrink-0 items-center justify-center rounded-md border border-hairline bg-well px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
        {shortcutText || "—"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <AgentMark id={fav.provider} decorative brand className="size-3.5 shrink-0" />
          <span className="truncate text-xs font-medium text-foreground">{modelName}</span>
          {effortLabel && <span className="shrink-0 text-xs text-muted-foreground">{effortLabel}</span>}
          {fav.fast && <Zap aria-label="Fast" className="size-3 shrink-0 text-warning" />}
          {index === 0 && (
            <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.5 text-2xs font-medium uppercase tracking-wide text-accent" data-testid="slot-default-badge">
              DEFAULT
            </span>
          )}
        </div>
        {index === 0 && <div className="text-2xs text-faint">The first starts new sessions</div>}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="xs" aria-label={`Edit favourite ${index + 1}`} data-testid={`favourite-slot-menu-${index}`} className="gap-1">
            <span>Edit</span>
            <More className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[15rem]">
          <FavouriteEditorMenu fav={fav} onPick={(next) => updateFavourite(index, next)}>
            <DropdownMenuSeparator />
            {index > 0 && (
              <DropdownMenuItem onSelect={() => makeDefaultFavourite(index)} data-testid={`slot-${index}-make-default`} className="gap-2">
                <Star aria-hidden className="size-3.5" />
                <span>Make default</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => removeFavourite(index)} data-testid={`slot-${index}-clear`} className="gap-2 text-destructive focus:text-destructive">
              <Trash2 aria-hidden className="size-3.5" />
              <span>Remove</span>
            </DropdownMenuItem>
          </FavouriteEditorMenu>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function toShareableSlots(favourites: readonly Favourite[]): (FavouriteSlot | null)[] {
  return shareableSlots(
    favourites.slice(0, FAVOURITE_SHORTCUT_COUNT).map((fav) => ({ agent: fav.provider, model: fav.model, effort: fav.effort, mode: null, fast: fav.fast })),
  );
}

/**
 * Settings › Default models (PRO-219 + PRO-154, designs 04.04, 09.19, 09.20, 09.21):
 * manages the 5 favourite model slots, organization sharing / link export,
 * Claude's default output style, and Codex's default personality.
 */
export function DefaultModelsSettings() {
  const favourites = useFavourites();
  const keysOf = useShortcutKeycaps();
  const { status } = useAccount();
  const org = useSharedSetupsOrg();
  const [shared, setShared] = useState<boolean | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const claudeModels = useModels("claude");
  const codexModels = useModels("codex");
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [claudeStyle, setClaudeStyle] = useState<ClaudeOutputStyle>("default");
  const [codexPersonality, setCodexPersonality] = useState<CodexPersonality>("pragmatic");
  const reviewModel = useReviewModel();
  const claudeChoices = claudeModels.length > 0 ? claudeModels : FALLBACK_MODELS.claude;
  const codexChoices = codexModels.length > 0 ? codexModels : FALLBACK_MODELS.codex;
  const activeReviewLabel = reviewModel
    ? `${agentLabel(reviewModel.agent)} · ${
        (reviewModel.agent === "claude" ? claudeChoices : codexChoices).find((m) => m.id === reviewModel.model)?.label ??
        prettyModelId(reviewModel.model)
      }`
    : "Same as default";

  const shareable = toShareableSlots(favourites);
  const hasShareableSlots = shareable.some(Boolean);
  const shareableKey = JSON.stringify(shareable);

  useEffect(() => {
    setShared(null);
    if (!org) return;
    let cancelled = false;
    sharedSetupsApi.slots(org.id).then((answer) => { if (!cancelled) setShared(answer.shared); }).catch(() => {});
    return () => { cancelled = true; };
  }, [org]);

  useEffect(() => {
    if (!org || !shared) return;
    const sync = hasShareableSlots
      ? sharedSetupsApi.shareSlots(org.id, shareable)
      : sharedSetupsApi.stopSharingSlots(org.id).then(() => setShared(false));
    void sync.catch((error) => showError(`Couldn't update the slots you share with ${org.name}`, error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareableKey]);

  const toggleShare = async (on: boolean) => {
    if (!org || shareBusy) return;
    setShareBusy(true);
    try {
      if (on) await sharedSetupsApi.shareSlots(org.id, shareable);
      else await sharedSetupsApi.stopSharingSlots(org.id);
      setShared(on);
    } catch (error) {
      showError(on ? `Couldn't share your slots with ${org.name}` : `Couldn't stop sharing your slots`, error);
    } finally {
      setShareBusy(false);
    }
  };

  const copyLink = async () => {
    const from = status.identity?.name?.trim() || "A teammate";
    await copyText(slotsLink(from, shareable));
    showError("Anyone in your organization who opens it can equip these slots.", undefined, { title: "Link copied", key: "slots-link-copied", tone: "success", copy: false });
  };

  useEffect(() => {
    let cancelled = false;
    agentSettings
      .get()
      .then((settings) => {
        if (cancelled) return;
        if (settings.claudeOutputStyle && CLAUDE_OUTPUT_STYLE_OPTIONS.some((o) => o.id === settings.claudeOutputStyle)) {
          setClaudeStyle(settings.claudeOutputStyle as ClaudeOutputStyle);
        }
        if (settings.codexPersonality && CODEX_PERSONALITY_OPTIONS.some((o) => o.id === settings.codexPersonality)) {
          setCodexPersonality(settings.codexPersonality as CodexPersonality);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const chooseClaudeStyle = (next: ClaudeOutputStyle) => {
    const prev = claudeStyle;
    setClaudeStyle(next);
    void agentSettings.setClaudeOutputStyle(next).catch((e) => {
      setClaudeStyle(prev);
      showError("Could not save Claude output style", errorMessage(e));
    });
  };

  const chooseCodexPersonality = (next: CodexPersonality) => {
    const prev = codexPersonality;
    setCodexPersonality(next);
    void agentSettings.setCodexPersonality(next).catch((e) => {
      setCodexPersonality(prev);
      showError("Could not save Codex personality", errorMessage(e));
    });
  };

  const activeClaudeStyle = CLAUDE_OUTPUT_STYLE_OPTIONS.find((o) => o.id === claudeStyle) ?? CLAUDE_OUTPUT_STYLE_OPTIONS[0];
  const activeCodexPersonality = CODEX_PERSONALITY_OPTIONS.find((o) => o.id === codexPersonality) ?? CODEX_PERSONALITY_OPTIONS[0];

  return (
    <div className="flex flex-col gap-6">
      <RegisteredSetting setting="defaultModels.slots">
        <section aria-label="Default & Favourite Models">
          <h3 className="mb-2 text-xs font-medium text-foreground">Default &amp; Favourite Models</h3>
          <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-veil-card/40">
            <div className="px-4 py-3.5">
              <h4 className="text-sm font-medium text-foreground">Favourites</h4>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Any agent's model, with its effort and Fast. The first five have Alt+1–5; drag to reorder. The first starts new sessions.
              </p>
            </div>
            {favourites.length === 0 && (
              <p className="px-4 py-3 text-xs text-faint">Star a model to pin it here</p>
            )}
            {favourites.map((fav, index) => (
              <SlotEditorRow
                key={`${index}:${fav.provider}:${fav.model}:${fav.effort ?? ""}`}
                index={index}
                fav={fav}
                shortcutText={index < FAVOURITE_SHORTCUT_COUNT ? joinKeycaps(keysOf(FAVOURITE_SHORTCUT_IDS[index])) : ""}
                dragActive={dragOver === index && dragFrom !== index}
                onDragStart={(e) => {
                  setDragFrom(index);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", String(index));
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOver !== index) setDragOver(index);
                }}
                onDragLeave={() => {
                  if (dragOver === index) setDragOver(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const raw = e.dataTransfer.getData("text/plain");
                  const from = dragFrom ?? (raw ? Number(raw) : NaN);
                  if (Number.isInteger(from) && from !== index) moveFavourite(from, index);
                  setDragFrom(null);
                  setDragOver(null);
                }}
                onDragEnd={() => {
                  setDragFrom(null);
                  setDragOver(null);
                }}
              />
            ))}
            <div className="px-4 py-2.5" data-testid="favourites-add-row">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="xs" className="gap-1.5 text-muted-foreground" data-testid="favourites-add-trigger">
                    <Plus aria-hidden className="size-3.5" />
                    Add a favourite
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[15rem]">
                  <FavouriteEditorMenu fav={null} onPick={(next) => { addFavourite(next); }} />
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="flex items-center gap-3 px-4 py-3">
              {org && (
                <label className="flex items-center gap-2 text-xs text-foreground">
                  <Switch aria-label={`Share with ${org.name}`} checked={!!shared} disabled={shareBusy || shared === null || !hasShareableSlots} onCheckedChange={(on) => void toggleShare(on)} />
                  Share with {org.name}
                </label>
              )}
              <Button className="ml-auto rounded-full" size="xs" variant="outline" disabled={!hasShareableSlots} onClick={() => void copyLink()}><Copy />Copy link</Button>
            </div>
          </div>
        </section>
      </RegisteredSetting>

      <section aria-label="Review Model">
        <h3 className="mb-2 text-xs font-medium text-foreground">Review Model</h3>
        <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-veil-card/40">
          <div className="px-4 [&>[data-setting-id]>div]:border-b-0 [&>[data-setting-id]>div]:py-3.5">
            <RegisteredSetting
              setting="defaultModels.reviewModel"
              control={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="min-w-[12rem] justify-between gap-2 rounded-full border-hairline-strong bg-well hover:bg-surface-hover" data-testid="review-model-trigger">
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        {reviewModel && <AgentMark id={reviewModel.agent} decorative className="size-3.5 shrink-0" brand />}
                        <span className="truncate">{activeReviewLabel}</span>
                      </span>
                      <ChevronDown className="size-3.5 shrink-0 text-faint" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[16rem]">
                    <DropdownMenuLabel>Review model</DropdownMenuLabel>
                    <DropdownMenuItem
                      onSelect={() => setReviewModel(null)}
                      data-testid="review-model-option-default"
                      className="flex items-center gap-2 py-1.5"
                    >
                      <span className="flex size-3.5 shrink-0 items-center justify-center">
                        {!reviewModel && <Check className="size-3.5 text-accent" />}
                      </span>
                      <span className="text-xs text-foreground">Same as default</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>Claude Code</DropdownMenuLabel>
                    {claudeChoices.map((model) => {
                      const selected = reviewModel?.agent === "claude" && reviewModel.model === model.id;
                      return (
                        <DropdownMenuItem
                          key={`claude:${model.id}`}
                          onSelect={() =>
                            setReviewModel({
                              agent: "claude",
                              model: model.id,
                              effort: model.defaultEffort ?? model.efforts[0] ?? null,
                            })
                          }
                          data-testid={`review-model-option-claude-${model.id}`}
                          className="flex items-center gap-2 py-1.5"
                        >
                          <span className="flex size-3.5 shrink-0 items-center justify-center">
                            {selected ? <Check className="size-3.5 text-accent" /> : <AgentMark id="claude" decorative className="size-3" brand />}
                          </span>
                          <span className="text-xs text-foreground">{model.label}</span>
                        </DropdownMenuItem>
                      );
                    })}
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>Codex</DropdownMenuLabel>
                    {codexChoices.map((model) => {
                      const selected = reviewModel?.agent === "codex" && reviewModel.model === model.id;
                      return (
                        <DropdownMenuItem
                          key={`codex:${model.id}`}
                          onSelect={() =>
                            setReviewModel({
                              agent: "codex",
                              model: model.id,
                              effort: model.defaultEffort ?? model.efforts[0] ?? null,
                            })
                          }
                          data-testid={`review-model-option-codex-${model.id}`}
                          className="flex items-center gap-2 py-1.5"
                        >
                          <span className="flex size-3.5 shrink-0 items-center justify-center">
                            {selected ? <Check className="size-3.5 text-accent" /> : <AgentMark id="codex" decorative className="size-3" brand />}
                          </span>
                          <span className="text-xs text-foreground">{model.label}</span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          </div>
        </div>
      </section>

      <section aria-label="Agent Defaults">
        <h3 className="mb-2 text-xs font-medium text-foreground">Agent Defaults</h3>
        <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-veil-card/40">
          <div className="px-4 [&>[data-setting-id]>div]:border-b-0 [&>[data-setting-id]>div]:py-3.5">
            <RegisteredSetting
              setting="defaultModels.claudeOutputStyle"
              control={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="min-w-[10rem] justify-between gap-2 rounded-full border-hairline-strong bg-well hover:bg-surface-hover" data-testid="claude-output-style-trigger">
                      <span>{activeClaudeStyle.label}</span>
                      <ChevronDown className="size-3.5 text-faint" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[16rem]">
                    <DropdownMenuLabel>Claude output style</DropdownMenuLabel>
                    {CLAUDE_OUTPUT_STYLE_OPTIONS.map((opt) => (
                      <DropdownMenuItem
                        key={opt.id}
                        onSelect={() => chooseClaudeStyle(opt.id)}
                        data-testid={`claude-output-style-${opt.id}`}
                        className="flex items-start gap-2 py-1.5"
                      >
                        <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                          {claudeStyle === opt.id && <Check className="size-3.5 text-accent" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs text-foreground">{opt.label}</span>
                          <span className="block text-2xs text-faint">{opt.hint}</span>
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          </div>

          <div className="px-4 [&>[data-setting-id]>div]:border-b-0 [&>[data-setting-id]>div]:py-3.5">
            <RegisteredSetting
              setting="defaultModels.codexPersonality"
              control={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="min-w-[10rem] justify-between gap-2 rounded-full border-hairline-strong bg-well hover:bg-surface-hover" data-testid="codex-personality-trigger">
                      <span>{activeCodexPersonality.label}</span>
                      <ChevronDown className="size-3.5 text-faint" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[16rem]">
                    <DropdownMenuLabel>Codex personality</DropdownMenuLabel>
                    {CODEX_PERSONALITY_OPTIONS.map((opt) => (
                      <DropdownMenuItem
                        key={opt.id}
                        onSelect={() => chooseCodexPersonality(opt.id)}
                        data-testid={`codex-personality-${opt.id}`}
                        className="flex items-start gap-2 py-1.5"
                      >
                        <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center">
                          {codexPersonality === opt.id && <Check className="size-3.5 text-accent" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs text-foreground">{opt.label}</span>
                          <span className="block text-2xs text-faint">{opt.hint}</span>
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          </div>
        </div>
      </section>
    </div>
  );
}
