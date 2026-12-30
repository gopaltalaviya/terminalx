#!/usr/bin/env node
// Messages queued in a cloud chat while its agent works, against a runtime that behaves as the real one:
//
// - Pause shows the queue as paused with Resume, and Resume sends what waits;
// - Stop, from the session's menu, keeps what waits, paused, and a new message then goes to the idle agent at once;
// - the composer's button only interrupts the turn, and the next message goes, as in a local chat;
// - a message that was deleted, or that an older runtime's Stop dropped, is not shown as being delivered.
//
//   pnpm build && node scripts/webkit/cloud-held-queue.mjs
//   WEBKIT_LAYOUT_SCREENSHOTS=/some/dir to keep the captures, in light and dark.
import { mkdir } from "node:fs/promises";
import { launch, open, openCloudSession, report, serve, sidebar } from "./harness.mjs";

const VIEWPORT = { width: 1280, height: 760 };
const HOLD = `localStorage.setItem("raccoon.prefs", JSON.stringify({ followUps: "hold" }));`;
const WAITING = ["Then add a test for it", "And update the README"];
const screenshots = process.env.WEBKIT_LAYOUT_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });

const server = await serve();
const browser = await launch();
let failed = 0;

/** Whether `locator` is on screen within a moment; what never comes is a failed check, not a crash. */
const shows = (locator) => locator.first().waitFor({ timeout: 2_000 }).then(() => true, () => false);
const queueOf = (page) => page.evaluate(() => window.__PW_RUNTIME__.queue());
const becomes = (page, test) => page.waitForFunction(test, null, { timeout: 4_000 }).then(() => true, () => false);

for (const colorScheme of screenshots ? ["light", "dark"] : ["dark"]) {
  const session = async (fixture) => {
    const page = await open(browser, server.url, { cloud: true, localProjects: 0, session: { role: "manager", lines: 3, tabProcess: "running", ...fixture } }, VIEWPORT, { colorScheme, extra: HOLD });
    await openCloudSession(page, await page.evaluate(() => window.__PW_RUNTIME__.sessionTitle));
    await page.getByText("chunk 3 of 3").first().waitFor();
    return page;
  };
  const shot = async (page, name) => {
    if (!screenshots) return;
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.mouse.move(640, 5);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${screenshots}/${name}-${colorScheme}.png` });
  };
  const say = async (page, text) => {
    const box = page.locator("[data-composer-box]").locator("textarea, [contenteditable=true]").first();
    await box.fill(text);
    await box.press("Enter");
  };
  /** A turn runs and two messages wait behind it. */
  const waiting = async (fixture = { queue: true }) => {
    const page = await session(fixture);
    await page.evaluate(() => { window.__PW_RUNTIME__.prompt("Fix the uploader"); window.__PW_RUNTIME__.chunk("Reading the uploader now."); });
    await page.getByText("Reading the uploader now.").first().waitFor();
    for (const [i, text] of WAITING.entries()) {
      await say(page, text);
      await page.waitForFunction((count) => window.__PW_RUNTIME__.queue().held.length === count, i + 1);
    }
    const tray = page.getByRole("region", { name: "Held follow-ups" });
    await tray.waitFor();
    return { page, tray };
  };
  const stop = async (page) => {
    const title = await page.evaluate(() => window.__PW_RUNTIME__.sessionTitle);
    await (await sidebar(page)).getByText(title).first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Stop", exact: true }).click();
    await page.waitForFunction(() => window.__PW_RUNTIME__.queue().status === "idle");
  };
  const delivering = (page) => page.getByTestId("sending-message");

  {
    const { page, tray } = await waiting();
    await tray.getByRole("button", { name: "Pause queue" }).click();
    const paused = await shows(tray.getByTestId("held-paused")) && await shows(tray.getByRole("button", { name: "Resume" }));
    const text = await tray.innerText();
    await shot(page, "pause");
    await page.evaluate(() => window.__PW_RUNTIME__.finish());
    await page.waitForTimeout(300);
    const waits = (await queueOf(page)).held.length === 2;
    if (paused) await tray.getByRole("button", { name: "Resume" }).click();
    const sent = paused && await becomes(page, () => window.__PW_RUNTIME__.queue().held.length === 1);
    failed += report(`pause (${colorScheme})`, {
      "the queue says Paused and offers Resume": paused,
      "it no longer says it sends after the agent finishes": !text.includes("Sends after agent finishes working"),
      "nothing is sent when the turn ends": waits,
      "Resume sends the next one": sent,
    }, text);
    await page.close();
  }
  {
    const { page, tray } = await waiting();
    await stop(page);
    const kept = await shows(tray.getByTestId("held-paused")) && await shows(tray.getByRole("button", { name: "Resume" }));
    const moving = await delivering(page).count();
    const texts = kept ? await tray.innerText() : "";
    await shot(page, "stop");
    await say(page, "Check the login page");
    const went = await becomes(page, () => window.__PW_RUNTIME__.queue().status === "in_progress");
    const after = await queueOf(page);
    failed += report(`stop (${colorScheme})`, {
      "what waits is kept, paused, with Resume": kept && WAITING.every((text) => texts.includes(text)),
      "none of it is shown as being delivered": moving === 0,
      "a new message goes to the idle agent at once": went && after.held.length === 2,
    }, { texts, after });
    await page.close();
  }
  {
    const { page } = await waiting();
    await page.locator("[data-composer-toolbar]").getByRole("button", { name: "Stop", exact: true }).first().click();
    const next = await becomes(page, () => window.__PW_RUNTIME__.queue().held.length === 1 && window.__PW_RUNTIME__.queue().status === "in_progress");
    failed += report(`interrupt (${colorScheme})`, { "the next message goes, and the queue is not paused": next && !(await queueOf(page)).paused }, await queueOf(page));
    await page.close();
  }
  {
    const { page } = await waiting({ queue: "drops" });
    await stop(page);
    await page.getByText(`Stopped before sending a queued message: ${WAITING[1]}`).first().waitFor();
    await page.waitForTimeout(500);
    const shown = await delivering(page).allInnerTexts();
    await shot(page, "stop-older-runtime");
    failed += report(`stop on an older runtime (${colorScheme})`, { "what it dropped is not shown as being delivered": shown.length === 0 }, shown);
    await page.close();
  }
  {
    const { page, tray } = await waiting();
    await tray.getByRole("button", { name: /delete|remove/i }).first().click();
    await becomes(page, () => window.__PW_RUNTIME__.queue().held.length === 1);
    await page.waitForTimeout(500);
    const shown = await delivering(page).allInnerTexts();
    await shot(page, "delete");
    failed += report(`delete (${colorScheme})`, { "the deleted message is not shown as being delivered": shown.length === 0 && (await queueOf(page)).held.length === 1 }, shown);
    await page.close();
  }
}

await browser.close();
await server.close();
if (failed) process.exit(1);
