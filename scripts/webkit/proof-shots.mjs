import { mkdir } from "node:fs/promises";
import { launch, open, openCloudSession, openRightPanelTab, serve, sidebar } from "./harness.mjs";
const out = process.env.WEBKIT_LAYOUT_SCREENSHOTS; await mkdir(out, { recursive: true });
const server = await serve(); const browser = await launch();
const VIEW = { width: 1280, height: 720 };
const panel = (dock) => `localStorage.setItem("raccoon.prefs", JSON.stringify({ ...JSON.parse(localStorage.getItem("raccoon.prefs") ?? "{}"), panelOpen: true, panelTerminalDock: true, panelTerminalOpen: ${dock}, panelTerminalHeight: 240 }));`;
const session = { role: "manager", lines: 6 };
const cases = {
  "worktree-gone": { fixture: { cloud: true, localProjects: 0, session: { ...session, worktree: { fileRoot: null, fileRepository: null } } }, extra: panel(false), async run(page) {
    await enter(page); await openRightPanelTab(page, "changes").catch(() => {}); await page.waitForTimeout(700);
    return { "says the worktree is gone": await has(page, /worktree is no longer in the workspace/) };
  } },
  "worktree-older-runtime": { fixture: { cloud: true, localProjects: 0, session: { ...session, worktree: {}, repositories: [{ repo: ".", name: "app", branch: "main", head: "a".repeat(40) }] } }, extra: panel(false), async run(page) {
    await enter(page); await openRightPanelTab(page, "changes").catch(() => {}); await page.waitForTimeout(700);
    return { "says it is view only and why": await has(page, /not this session.s worktree/) || (await page.locator('[title*="not this session"]').count()) > 0 };
  } },
  "ended-shell": { fixture: { cloud: true, localProjects: 0, session: { ...session, endedShell: true } }, extra: panel(true), async run(page) {
    await enter(page); await page.getByTestId("cloud-terminal-notice").waitFor();
    const restart = page.getByRole("button", { name: "Restart shell" }); const shown = await restart.count() === 1;
    await page.screenshot({ path: path("ended-shell") });
    if (shown) { await restart.click(); await page.waitForTimeout(900); }
    return { "offers Restart shell": shown, "a new shell takes its place": shown && await page.getByTestId("cloud-terminal-notice").count() === 0 && await page.getByTestId("cloud-terminal").count() === 1 };
  }, shot: false },
  "same-name-organizations": { fixture: { cloud: true, localProjects: 0, orgName: "Demo" }, extra: `{ const o = window.__PW_STUB__.answers.account_status.organizations; o.splice(1, o.length, { ...o[0], id: "org-b", slug: "demo-team" }); o[0].slug = "demo"; }`, async run(page) {
    await sidebar(page); await page.locator('[data-testid="cloud-org-list"]').first().waitFor(); await page.waitForTimeout(300);
    const names = await page.locator('[data-testid="cloud-org-list"]').evaluateAll((all) => all.map((one) => one.innerText.split("\n")[0]));
    return { [`tells them apart (${names.join(" / ")})`]: names.length > 1 && new Set(names).size === names.length };
  } },
  resuming: { fixture: { cloud: true, localProjects: 0, session: { ...session, state: "suspended" } }, extra: "", async run(page) {
    await sidebar(page); await page.getByRole("button", { name: /^Cloud VMs/ }).first().click();
    const card = page.getByTestId("cloud-vm-card").first(); await card.waitFor(); const before = await card.getByTestId("cloud-vm-status-pill").innerText();
    await card.getByTestId("cloud-vm-wake").click(); await page.waitForTimeout(500);
    const after = await card.getByTestId("cloud-vm-status-pill").innerText();
    return { [`says Resuming before the server answers (${before} -> ${after})`]: /Resuming/i.test(after) };
  } },
};
const has = (page, text) => page.getByText(text).first().waitFor({ timeout: 4000 }).then(() => true, () => false);
const enter = async (page) => { await openCloudSession(page, await page.evaluate(() => window.__PW_RUNTIME__.sessionTitle)); await page.getByText("chunk 6 of 6").first().waitFor(); };
let theme = "light"; const path = (name) => `${out}/${name}-${theme}.png`;
for (theme of ["light", "dark"]) for (const [name, one] of Object.entries(cases)) {
  const page = await open(browser, server.url, one.fixture, VIEW, { colorScheme: theme, extra: one.extra }); page.setDefaultTimeout(12_000);
  try { for (const [check, ok] of Object.entries(await one.run(page))) console.log(`${ok ? "ok  " : "FAIL"} ${name} ${theme}: ${check}`); }
  catch (error) { console.log(`ERROR ${name} ${theme}: ${String(error).split("\n").slice(0, 3).join(" ").slice(0, 300)}`); }
  if (one.shot !== false) await page.screenshot({ path: path(name) });
  await page.close();
}
await browser.close(); server.close(); process.exit(0);
