import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/Fold";
import { Notice } from "@/components/ui/page";
import { automationsApi, errorMessage } from "@/lib/api";
import { refreshAutomations, useAutomationStore } from "@/lib/automations";
import { UNREADABLE_WORDS, whyUnreadable } from "@/lib/automationsUnreadable";
import { confirmInApp } from "@/lib/confirm";

/**
 * Automations or duties that could not be read are not none: what is wrong, what is safe, and a way out that works.
 * Nothing while they can be read. `onAgain` reads what a page shows beside them, too.
 */
export function AutomationsUnreadable({ what, className, onAgain }: { what: "automations" | "duties"; className?: string; onAgain?: () => Promise<unknown> }) {
  const { error } = useAutomationStore();
  const [busy, setBusy] = useState<"again" | "over" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!error) return null;
  const why = whyUnreadable(error);
  const act = async (kind: "again" | "over", does: () => Promise<unknown>) => {
    setBusy(kind);
    setFailed(null);
    // Why it cannot be read is said by the store.
    try { await does(); } catch (cause) { if (kind === "over") setFailed(errorMessage(cause)); } finally { setBusy(null); }
  };
  const again = () => act("again", onAgain ?? refreshAutomations);
  const startOver = async () => {
    if (!(await confirmInApp({
      title: "Start with an empty list?",
      body: "All automations and bots' duties begin anew, and you add them again. The damaged file is kept beside the new one.",
      action: "Start with an empty list",
      destructive: true,
    }))) return;
    await act("over", async () => { await automationsApi.startOver(); await refreshAutomations().catch(() => {}); });
  };
  return (
    <div className={className} data-testid="automations-unreadable">
      <Notice
        tone="failed"
        title={`Couldn't read the ${what}`}
        action={
          <div className="flex flex-wrap gap-2">
            {why === "damaged" && <Button variant="ghost" size="sm" busy={busy === "over"} disabled={!!busy} onClick={() => void startOver()}>Start with an empty list</Button>}
            <Button variant="secondary" size="sm" busy={busy === "again"} disabled={!!busy} onClick={() => void again()}>Try again</Button>
          </div>
        }
      >
        <p>{UNREADABLE_WORDS[why]}</p>
        {failed && <p className="mt-1 break-words text-destructive">{`Couldn't start with an empty list: ${failed}`}</p>}
        <Fold label="Details" className="mt-1"><p className="whitespace-pre-wrap break-words font-mono text-support">{error}</p></Fold>
      </Notice>
    </div>
  );
}
