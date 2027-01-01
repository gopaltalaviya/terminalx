import { afterEach, expect, it, vi } from "vitest";
import { automationsApi } from "./api";
import { showAutomationsNotice } from "./automationsNotice";
import { dismissError, getErrorToasts } from "./errorToasts";

afterEach(() => {
  vi.restoreAllMocks();
  for (const toast of getErrorToasts()) dismissError(toast.id);
});

it("says that the last good copy was put back, and where the damaged file is", async () => {
  vi.spyOn(automationsApi, "takeNotice").mockResolvedValue({ restored: true, setAside: "/data/automations.json.corrupt.1.bak" });
  await showAutomationsNotice();
  expect(getErrorToasts()).toEqual([expect.objectContaining({ title: "Your automations and duties were restored", tone: "warning", cause: "The damaged file was kept: /data/automations.json.corrupt.1.bak" })]);
});

it("says nothing when nothing was damaged, when the person began anew, or without the command", async () => {
  const take = vi.spyOn(automationsApi, "takeNotice").mockResolvedValue(null);
  await showAutomationsNotice();
  take.mockResolvedValue({ restored: false, setAside: "/data/automations.json.corrupt.1.bak" });
  await showAutomationsNotice();
  take.mockRejectedValue(new Error("unknown command"));
  await showAutomationsNotice();
  expect(getErrorToasts()).toEqual([]);
});
