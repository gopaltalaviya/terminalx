import { useMemo } from "react";
import type { AgentModelMenuProps, AgentOption } from "@/components/chat/AgentModelMenu";
import { useAgentModelPicker, type PickerContext } from "@/components/chat/useAgentModelPicker";
import { EFFORT_LABEL, modelNote, runningModelName, useModels } from "@/lib/models";
import { buildUnifiedModelChoices } from "@/lib/unifiedModels";
import type { useSessionAgent } from "@/lib/useSessionAgent";

/**
 * The one picker (P8) over a launch form's selection (`useSessionAgent`): New
 * Session, issue starts and the launch dialogs. Picking a favourite or another
 * provider's model only changes what the launch starts with.
 */
export function useSessionAgentPicker({ selection, context, onSetup, onPicked }: {
  selection: ReturnType<typeof useSessionAgent>;
  context: Exclude<PickerContext, "running">;
  /** An agent this Mac knows is missing or signed out, picked to set it up (#1064). */
  onSetup?: (id: string) => void;
  /** After a pick from Favourites, search or All providers: close the menu. */
  onPicked?: () => void;
}): Omit<AgentModelMenuProps, "testIdPrefix"> {
  const { harnesses, harness, readiness, here, models, model, modelId, unavailableModel, agentDefault, allowDefaultEffort, effort, accounts, account } = selection;
  const allModels = useModels();
  const catalog = useMemo(() => buildUnifiedModelChoices(allModels, {
    currentHarness: harness?.id ?? null,
    availableHarnesses: here ? harnesses.filter((h) => h.available).map((h) => h.id) : null,
  }), [allModels, harness?.id, here, harnesses]);
  const picker = useAgentModelPicker({
    context,
    agentId: harness?.id ?? "",
    modelId: modelId || null,
    effort,
    catalog,
    onPick: (target) => {
      if (target.provider === harness?.id) {
        selection.selectModel(target.model);
        if (target.effort) selection.selectEffort(target.effort);
      } else {
        selection.selectTarget(target);
      }
      onPicked?.();
    },
  });
  const options: AgentOption[] = harnesses.map((h) => {
    const state = readiness?.[h.id]?.state;
    const unavailable = here && (!h.available || (readiness !== undefined && (!state || state === "missing" || state === "signed_out")));
    const hint = !h.available || state === "missing" ? "not installed" : state === "signed_out" ? "sign in required" : "checking…";
    // Only a definite answer offers setup: "checking…" stays off until the check says.
    const setup = unavailable && !!onSetup && (state === "missing" || state === "signed_out");
    return {
      id: h.id,
      name: h.name,
      hint: h.id === harness?.id ? "current" : unavailable ? hint : null,
      disabled: unavailable && !setup,
      more: here && (!h.available || state === "missing"),
      onSelect: () => (setup ? onSetup!(h.id) : selection.selectHarness(h.id)),
    };
  });
  // A workspace that runs its own default until one is picked says so (#1580).
  const modelText = unavailableModel ? `Unavailable: ${unavailableModel}` : (model ? runningModelName(model) : agentDefault ? "Agent default" : (harness?.name ?? "Agent"));
  const effortText = effort ? (EFFORT_LABEL[effort] ?? effort) : null;
  return {
    picker,
    agent: { name: harness?.name ?? "Choose an agent", options },
    account: harness && accounts && account ? { label: account.label, accounts: accounts.accounts, value: account.id, onSelect: selection.selectAccount } : null,
    model: harness && (model || unavailableModel || agentDefault || allowDefaultEffort) ? {
      label: modelText,
      models,
      value: modelId,
      onSelect: selection.selectModel,
      note: (m) => modelNote(m, models),
    } : null,
    effort: harness && model && model.efforts.length > 0 ? {
      label: effortText ?? "Default",
      options: model.efforts,
      value: effort ?? "",
      allowDefault: allowDefaultEffort,
      onSelect: selection.selectEffort,
    } : null,
  };
}
