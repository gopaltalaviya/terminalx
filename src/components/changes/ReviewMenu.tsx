import { useMemo, useState } from "react";
import { ChevronDown, Pencil, Settings, Sparkles } from "@/icons";
import { AgentModelMenu } from "@/components/chat/AgentModelMenu";
import { useFormAgentPicker } from "@/components/chat/useFormAgentPicker";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import type { ModelInfo } from "@/lib/api";
import { showError } from "@/lib/errorToasts";
import { useShortcutKeycaps } from "@/lib/hotkeys";
import { prettyModelId, useModels } from "@/lib/models";
import {
  setReviewModel,
  startOnDemandReview,
  useReviewModel,
  type ReviewPromptContext,
} from "@/lib/onDemandReview";
import { openSettingRow } from "@/lib/settingsLinks";
import { joinKeycaps } from "@/lib/shortcuts";
import type { FavouriteAgent } from "@/lib/favouriteModels";

type ModelChoice = Pick<ModelInfo, "id" | "label" | "defaultEffort" | "efforts">;

const FALLBACK_MODELS: Record<FavouriteAgent, readonly ModelChoice[]> = {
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

const REVIEW_AGENTS = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
];

/** A review's model choices as the shared picker lists them. */
function asModels(harness: FavouriteAgent, list: readonly ModelChoice[]): ModelInfo[] {
  return list.map((model) => ({ acceptsImages: false, isDefault: false, upgrade: null, description: null, ...model, harness, efforts: [...model.efforts] }));
}

function agentName(agent: FavouriteAgent): string {
  return agent === "claude" ? "Claude Code" : "Codex";
}

/**
 * On-demand Review menu in the Changes panel header (PRO-242, design 05.04):
 * Start review (⌥⌘R), Edit before sending, Review model submenu, and Review preferences….
 */
export function ReviewMenu({
  sessionId,
  context,
  disabled,
}: {
  sessionId?: string;
  context: ReviewPromptContext;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const reviewModel = useReviewModel();
  const keysOf = useShortcutKeycaps();
  const claudeModels = useModels("claude");
  const codexModels = useModels("codex");
  const startShortcut = joinKeycaps(keysOf("review.startReview"));
  const fileCount = context.files.length;
  const canStart = !!sessionId && !disabled && !busy && fileCount > 0;

  const claudeChoices = claudeModels.length > 0 ? claudeModels : FALLBACK_MODELS.claude;
  const codexChoices = codexModels.length > 0 ? codexModels : FALLBACK_MODELS.codex;
  const [menuOpen, setMenuOpen] = useState(false);
  // The shared picker (P8, dialog): what a review starts on. No Fast is stored for a review, so none is offered.
  const choices = useMemo(() => [...asModels("claude", claudeChoices), ...asModels("codex", codexChoices)], [claudeChoices, codexChoices]);
  const picker = useFormAgentPicker({
    context: "dialog",
    value: { agent: reviewModel?.agent ?? "claude", model: reviewModel?.model ?? "", effort: reviewModel?.effort ?? "" },
    onChange: (next, changed) => {
      const agent = next.agent as FavouriteAgent;
      if (changed === "agent") {
        // Another agent starts on its own first model, at that model's default effort.
        const first = choices.find((model) => model.harness === agent);
        setReviewModel(first ? { agent, model: first.id, effort: first.defaultEffort ?? first.efforts[0] ?? null } : null);
        return;
      }
      setReviewModel(next.model ? { agent, model: next.model, effort: next.effort || null } : null);
    },
    agents: REVIEW_AGENTS,
    models: choices,
    defaultModelLabel: "Same as default",
    effortOnModel: "model-default",
    onPicked: () => setMenuOpen(false),
  });
  const modelDisplay = reviewModel
    ? `${agentName(reviewModel.agent)} · ${
        (reviewModel.agent === "claude" ? claudeChoices : codexChoices).find((m) => m.id === reviewModel.model)?.label ??
        prettyModelId(reviewModel.model)
      }`
    : "Same as default";

  const launch = async (editBeforeSending: boolean) => {
    if (!sessionId || busy || fileCount === 0) return;
    setBusy(true);
    try {
      await startOnDemandReview({ sessionId, context, editBeforeSending });
    } catch (error) {
      showError("Couldn’t start review", error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        setMenuOpen(open);
        if (!open) picker.menu.picker.setQuery("");
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={!sessionId || disabled}
          aria-label="Review"
          data-testid="changes-review-menu"
          className="h-7 shrink-0 gap-1 px-2 text-xs"
        >
          <Sparkles aria-hidden className="size-3" />
          <span>Review</span>
          <ChevronDown aria-hidden className="size-3 text-faint" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[18rem]" data-testid="changes-review-menu-content">
        <DropdownMenuItem
          disabled={!canStart}
          onSelect={() => void launch(false)}
          data-testid="review-menu-start"
          className="items-start py-1.5"
        >
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">Start review</span>
              {startShortcut && (
                <span aria-hidden className="shrink-0 font-sans text-2xs text-faint">
                  {startShortcut}
                </span>
              )}
            </span>
            <span className="block truncate text-xs text-faint">
              Opens a reviewer tab over {context.scopeLabel} ({fileCount} {fileCount === 1 ? "file" : "files"})
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!canStart}
          onSelect={() => void launch(true)}
          data-testid="review-menu-edit"
        >
          <Pencil className="size-3.5 shrink-0" />
          <span>Edit before sending</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="review-menu-model">
            <span className="flex-1">Review model</span>
            <span className="ml-auto max-w-[9rem] truncate pl-3 text-xs text-faint">{modelDisplay}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-[min(28rem,var(--radix-dropdown-menu-content-available-height))] min-w-[15rem] max-w-[20rem] overflow-y-auto overscroll-contain scrollbar-thin">
            <AgentModelMenu {...picker.menu} testIdPrefix="review-model" />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          onSelect={() => openSettingRow("defaultModels.reviewModel")}
          data-testid="review-menu-preferences"
        >
          <Settings className="size-3.5 shrink-0" />
          <span>Review preferences…</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
