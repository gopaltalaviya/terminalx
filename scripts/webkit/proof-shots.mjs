import { mkdir } from "node:fs/promises";
import { launch, open, openCloudSession, openRightPanelTab, serve, sidebar } from "./harness.mjs";
const out = process.env.WEBKIT_LAYOUT_SCREENSHOTS; await mkdir(out, { recursive: true });
const server = await serve(); const browser = await launch();
const VIEW = { width: 1280, height: 720 };
const panel = (dock) => `localStorage.setItem("raccoon.prefs", JSON.stringify({ ...JSON.parse(localStorage.getItem("raccoon.prefs") ?? "{}"), panelOpen: true, panelTerminalDock: true, panelTerminalOpen: ${dock}, panelTerminalHeight: 240 }));`;
const session = { role: "manager", lines: 6 };
const cases = {
  "ended-shell": { session: { endedShell: true }, extra: panel(false), async run(page) {
    await enter(page); await page.keyboard.press("Meta+J");
    await page.getByTestId("cloud-terminal-notice").waitFor();
    const restart = page.getByRole("button", { name: "Restart shell" }); const shown = await restart.count() === 1;
    await page.waitForTimeout(300); await page.screenshot({ path: path("ended-shell") });
    if (shown) { await restart.click(); await page.waitForTimeout(1200); }
    return { "offers Restart shell": shown, "a running shell takes its place": shown && await page.getByTestId("cloud-terminal-notice").count() === 0 && await page.getByTestId("cloud-terminal").count() === 1 };
  }, shot: false },
  timer: { session: {}, extra: "", async run(page) {
    await enter(page); await page.evaluate(() => window.__PW_RUNTIME__.prompt("run the check", 60_000));
    await page.getByText("run the check").first().waitFor(); await page.waitForTimeout(5000);
    const line = await page.getByText(/^Working/).last().locator("xpath=ancestor-or-self::*[@data-testid='working-line'][1]").innerText().catch(async () => (await page.locator('[data-testid="working-line"]').last().innerText()));
    return { [`counts up although the VM's clock is a minute ahead (${line.replace(/\s+/g, " ")})`]: /[3-9]s/.test(line) };
  } },
  paste: { session: { shell: true }, extra: panel(true) + `window.__TERMINALX_PLATFORM__ = "windows";`, async run(page) {
    await sidebar(page); await page.getByText("echo:hello from Alice").first().click();
    await page.getByText("chunk 6 of 6").first().waitFor(); if (!(await page.getByTestId("cloud-terminal").count())) await page.keyboard.press("Control+J");
    await page.getByTestId("cloud-terminal").waitFor(); await page.waitForTimeout(900);
    await page.evaluate(() => { const box = document.createElement("textarea"); box.id = "copy-from"; box.value = "git status --short"; document.body.append(box); box.focus(); box.select(); });
    await page.keyboard.press("Control+C"); await page.evaluate(() => document.getElementById("copy-from").remove());
    await page.getByTestId("cloud-terminal").locator(".xterm").click(); await page.keyboard.press("Control+V"); await page.waitForTimeout(900);
    const typed = await page.evaluate(() => window.__PW_RUNTIME__.commands.filter((one) => one.kind === "typed").map((one) => one.data).join(""));
    return { [`Ctrl+V pastes the copied text (the shell got ${JSON.stringify(typed)})`]: typed === "git status --short" };
  } },
  "desktop-stats": { session: { desktop: true }, extra: panel(false), async run(page) {
    await enter(page); await openRightPanelTab(page, "computer").catch(() => {});
    const toggle = page.getByTestId("cloud-desktop-display-toggle"); await toggle.waitFor(); await page.waitForTimeout(1500);
    await page.screenshot({ path: path("desktop-connected") });
    const popover = page.getByTestId("cloud-desktop-stats-popover"); const show = async () => { await toggle.click(); await page.getByTestId("cloud-desktop-stats-toggle").last().click(); await popover.waitFor(); };
    await show(); await page.waitForTimeout(400); await page.screenshot({ path: path("desktop-stats-open") });
    await page.keyboard.press("Escape"); await page.waitForTimeout(400); const escaped = await popover.count() === 0;
    await page.screenshot({ path: path("desktop-stats-after-escape") });
    if (escaped) await show(); await page.mouse.click(500, 300); await page.waitForTimeout(300);
    return { "Escape closes the stats": escaped, "a press outside closes them": await popover.count() === 0 };
  }, shot: false },
};
const has = (page, text) => page.getByText(text).first().waitFor({ timeout: 4000 }).then(() => true, () => false);
const enter = async (page) => { await openCloudSession(page, await page.evaluate(() => window.__PW_RUNTIME__.sessionTitle)); await page.getByText("chunk 6 of 6").first().waitFor(); };
let theme = "light"; const path = (name) => `${out}/${name}-${theme}.png`;
for (theme of ["light", "dark"]) for (const [name, one] of Object.entries(cases)) {
  const page = await open(browser, server.url, { cloud: true, localProjects: 0, session: { ...session, ...one.session } }, VIEW, { colorScheme: theme, extra: one.extra }); page.setDefaultTimeout(12_000);
  try { for (const [check, ok] of Object.entries(await one.run(page))) console.log(`${ok ? "ok  " : "FAIL"} ${name} ${theme}: ${check}`); }
  catch (error) { console.log(`ERROR ${name} ${theme}: ${String(error).split("\n").slice(0, 3).join(" ").slice(0, 300)}`); }
  if (one.shot !== false) await page.screenshot({ path: path(name) });
  await page.close();
}
await browser.close(); server.close(); process.exit(0);
