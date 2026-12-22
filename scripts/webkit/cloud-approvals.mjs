#!/usr/bin/env node
// A chat agent in a cloud workspace runs without a terminal, and a runtime may report its process as exited
// while it works. Whatever it reports, the session must show what the agent asks and how to stop it:
//
// - a permission request shows its card with Allow and Deny, and each sends its own decision;
// - a turn that waits can be stopped from the composer;
// - with a runtime that reports the agent as running, a turn that works can be stopped too.
//
//   pnpm build && node scripts/webkit/cloud-approvals.mjs
import { mkdir } from "node:fs/promises";
import { launch, open, openCloudSession, report, serve } from "./harness.mjs";

const VIEWPORT = { width: 1280, height: 760 };
const screenshots = process.env.WEBKIT_LAYOUT_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });

const server = await serve();
const browser = await launch();
let failed = 0;

/** Whether `locator` is on screen within a moment; a control that never comes is a failed check, not a crash. */
const shows = (locator) => locator.first().waitFor({ timeout: 4_000 }).then(() => true, () => false);

async function session(tabProcess, colorScheme) {
  const page = await open(browser, server.url, { cloud: true, localProjects: 0, session: { role: "manager", lines: 6, tabProcess } }, VIEWPORT, { colorScheme });
  await openCloudSession(page, await page.evaluate(() => window.__PW_RUNTIME__.sessionTitle));
  await page.getByText("chunk 6 of 6").first().waitFor();
  await page.evaluate(() => window.__PW_RUNTIME__.prompt("run the check"));
  return page;
}

for (const tabProcess of ["exited", "running"]) {
  for (const [colorScheme, action] of [["light", "Allow"], ["dark", "Deny"]]) {
    const page = await session(tabProcess, colorScheme);
    await page.evaluate(() => window.__PW_RUNTIME__.ask());
    const card = page.locator("[data-ask-card]");
    const button = card.getByRole("button", { name: new RegExp(`^${action}`) });
    const shown = await shows(button);
    const stop = await shows(page.locator("[data-composer-toolbar]").getByRole("button", { name: /^Stop/ }));
    if (screenshots) await page.screenshot({ path: `${screenshots}/cloud-approval-${tabProcess}-${colorScheme}.png` });
    if (shown) await button.first().click();
    const sent = shown && await page.waitForFunction(() => window.__PW_RUNTIME__.commands.length > 0, null, { timeout: 4_000 }).then(() => true, () => false);
    const commands = await page.evaluate(() => window.__PW_RUNTIME__.commands);
    failed += report(`process ${tabProcess}, ${colorScheme}, ${action}`, {
      "the request shows with its answer": shown,
      "the turn can be stopped": stop,
      "the answer reaches the agent": sent && commands[0].kind === "permission-decision" && commands[0].payload.optionId === action.toLowerCase(),
    }, commands);
    await page.close();
  }
}

{
  const page = await session("running", "light");
  const stop = page.locator("[data-composer-toolbar]").getByRole("button", { name: /^Stop/ });
  const shown = await shows(stop);
  if (screenshots) await page.screenshot({ path: `${screenshots}/cloud-stop-running.png` });
  if (shown) await stop.first().click();
  const sent = shown && await page.waitForFunction(() => window.__PW_RUNTIME__.commands.length > 0, null, { timeout: 4_000 }).then(() => true, () => false);
  const commands = await page.evaluate(() => window.__PW_RUNTIME__.commands);
  failed += report("a working turn", { "it can be stopped": shown, "the stop reaches the agent": sent && commands[0].kind === "stop" }, commands);
  await page.close();
}

await browser.close();
server.close();
process.exit(failed ? 1 : 0);
