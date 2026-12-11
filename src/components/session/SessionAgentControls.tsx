import { PipelineLaunchControls } from "./PipelineLaunchControls";
import type { usePipelineLaunch } from "@/lib/pipelineLaunch";
import { ChevronDown, ShieldCheck, TriangleAlert } from "@/icons";
import { AgentMark } from "@/components/AgentMark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { useRowMenu } from "@/components/ui/useRowMenu";
import { AgentModelMenu } from "@/components/chat/AgentModelMenu";
import type { PickerContext } from "@/components/chat/useAgentModelPicker";
import { cn } from "@/lib/cn";
import { BYPASS_MODE, EFFORT_LABEL, PERMISSION_MODES, modeIsUnguarded, modeLabel, runningModelName } from "@/lib/models";
import type { useSessionAgent } from "@/lib/useSessionAgent";
import { AccountRadioItems } from "./AccountRadioItems";
import { useSessionAgentPicker } from "./useSessionAgentPicker";

export { AccountRadioItems };

/**
 * Agent, model, effort and permission mode for a new session or agent tab.
 * Shared by a new cloud workspace, a cloud workspace's new agent tab, the
 * handoffs (Continue in New Session, Link to a project) and automations; the
 * parent supplies a wrapping row. `disabled` holds the choices once a launch
 * has begun.
 *
 * Two pills: agent, model, effort and account on one, opening the one shared
 * picker (P8) for `context`, and the permission mode on its own, so what the
 * agent may do unasked is never a menu away. Each part of the first pill is
 * titled by what it is (Agent, Model, Effort, Account).
 */
export function SessionAgentControls({ selection, pipeline, disabled = false, fill = false, context = "dialog" }: {
  pipeline?: ReturnType<typeof usePipelineLaunch>; selection: ReturnType<typeof useSessionAgent>; disabled?: boolean;
  /** Stretch the pills across their row, each name left and its chevron right, so the row is as wide as what is under it. */
  fill?: boolean;
  /** Where the form is: a launch dialog, a new session's form, or an automation (P8). */
  context?: Exclude<PickerContext, "running" | "settings">;
}) {
  const { harness, refreshModels, model, effort, mode, selectMode, unavailableModel, agentDefault, allowDefaultEffort, account, accountReason } = selection;
  const menu = useRowMenu({ onOpenChange: (open) => {
    if (open) void refreshModels();
    else pickerMenu.picker.setQuery("");
  } });
  const pickerMenu = useSessionAgentPicker({ selection, context, onPicked: () => menu.root.onOpenChange(false) });
  const modeMenu = useRowMenu();
  const pill = fill ? "h-8 min-w-0 flex-auto justify-between gap-1.5" : "min-w-0 max-w-full shrink gap-1.5";
  // The model's own name on its pill (`Opus 5.5`), not what the menu says about it: the menu is where "latest" is explained.
  const modelText = harness && (model || unavailableModel || agentDefault || allowDefaultEffort)
    ? (unavailableModel ? `Unavailable: ${unavailableModel}` : model ? runningModelName(model) : "Agent default")
    : null;
  const effortText = harness && model && model.efforts.length > 0
    ? (effort ? (EFFORT_LABEL[effort] ?? effort) : allowDefaultEffort ? "Default" : "Effort")
    : null;
  // Only an agent with more than one account offers the choice (#980).
  const accountText = harness && selection.accounts && account ? account.label : null;
  const permission = PERMISSION_MODES.find((m) => m.id === mode);
  const modeText = permission?.label ?? mode;
  const bypass = modeIsUnguarded(mode);
  const modeTone = bypass ? "text-warning" : mode === "plan" ? "text-info" : undefined;
  const modeHint = bypass ? "The agent runs commands and edits files without asking" : permission?.hint;
  const dot = <span aria-hidden className="shrink-0 text-faint">·</span>;

  return (
    <>
      <DropdownMenu {...menu.root}>
        <DropdownMenuTrigger asChild {...menu.trigger}>
          <Button
            variant="secondary"
            size="sm"
            className={pill}
            disabled={disabled}
            data-testid="session-agent-pill"
            aria-label={[harness?.name ?? "Agent", modelText, effortText, accountText ? `on ${accountText}` : null].filter(Boolean).join(", ")}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span title="Agent" className="flex min-w-0 shrink items-center gap-1.5">
                {harness && <AgentMark id={harness.id} className="size-3.5" decorative brand />}
                <span className="truncate">{harness?.name ?? "Agent"}</span>
              </span>
              {modelText && <>{dot}<span title="Model" className="min-w-0 truncate">{modelText}</span></>}
              {effortText && <>{dot}<span title="Effort" className="shrink-0 text-muted-foreground">{effortText}</span></>}
              {accountText && (
                <>
                  {dot}
                  <span title="Account" className="flex min-w-0 max-w-[10rem] items-center gap-1 text-muted-foreground">
                    <span className="truncate">{accountText}</span>
                    {accountReason && <span className="shrink-0 text-2xs text-faint" title={`Chosen automatically: ${accountReason}`} data-testid="account-chosen-automatically">auto</span>}
                  </span>
                </>
              )}
            </span>
            <ChevronDown className="text-faint" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[min(28rem,var(--radix-dropdown-menu-content-available-height))] min-w-[15rem] max-w-[20rem] overflow-y-auto overscroll-contain scrollbar-thin">
          <AgentModelMenu {...pickerMenu} testIdPrefix="session-agent" />
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu {...modeMenu.root}>
        <DropdownMenuTrigger asChild {...modeMenu.trigger}>
          <Button variant="secondary" size="sm" className={cn(pill, modeTone)} title="Permissions" aria-label={`Permissions: ${bypass ? modeLabel(BYPASS_MODE) : modeText}`} disabled={disabled}>
            {bypass ? <TriangleAlert className="size-3.5" aria-hidden /> : <ShieldCheck className="size-3.5" aria-hidden />}
            <span className="truncate" title={modeHint}>{modeText}</span>
            <ChevronDown className="text-faint" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-[14rem]">
          <DropdownMenuLabel>Permissions</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={mode} onValueChange={selectMode}>
            {PERMISSION_MODES.map((m) => {
              const unguarded = modeIsUnguarded(m.id);
              return (
                <DropdownMenuRadioItem key={m.id} value={m.id} className={cn("flex-col items-start gap-0", unguarded && "text-warning")}>
                  <span className="flex items-center gap-1">
                    {unguarded && <TriangleAlert className="size-3 text-warning" aria-hidden />}
                    {m.label}
                  </span>
                  <span className="text-2xs text-faint">{m.hint}</span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {pipeline && <PipelineLaunchControls launch={pipeline} disabled={disabled} />}
    </>
  );
}
