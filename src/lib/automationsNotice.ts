import { automationsApi } from "@/lib/api";
import { showError } from "@/lib/errorToasts";

/** Says once that damaged automations were put right from their last good copy. Called after they are read, which is what finds the damage. */
export async function showAutomationsNotice(): Promise<void> {
  let notice: Awaited<ReturnType<typeof automationsApi.takeNotice>>;
  try {
    notice = await automationsApi.takeNotice();
  } catch {
    // A browser preview without the command has nothing to say.
    return;
  }
  // Who began with an empty list knows it.
  if (!notice?.restored) return;
  showError("Their file was damaged, so TerminalX put the last good copy back", `The damaged file was kept: ${notice.setAside}`, {
    title: "Your automations and duties were restored", key: "automations-restored", tone: "warning",
  });
}
