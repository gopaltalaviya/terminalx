import { mkdir } from "node:fs/promises";
import { launch, open, openComposerPlus, openSession, serve } from "./harness.mjs";
const out = process.env.WEBKIT_LAYOUT_SCREENSHOTS; await mkdir(out, { recursive: true });
const server = await serve(); const browser = await launch();
for (const colorScheme of ["light", "dark"]) {
  const page = await open(browser, server.url, { cloud: false, localProjects: 1, localSession: true, localSessions: 1 }, { width: 1100, height: 620 }, { colorScheme });
  try {
    page.setDefaultTimeout(15_000);
    await page.locator('[data-testid="conversation-list"] button').first().waitFor();
    const id = await page.evaluate(() => window.__PW_STUB__.answers.list_sessions[0].id);
    await page.waitForFunction(() => window.__PW_STUB__.listeners("open_session") > 0);
    await page.evaluate((sessionId) => window.__PW_STUB__.emit("open_session", { sessionId }), id);
    await page.locator("main [data-composer]").first().waitFor();
    await openComposerPlus(page, page.locator("main"));
    await page.locator('[data-testid="composer-option-swarm"]').click();
    await page.waitForTimeout(600);
    console.log(colorScheme, "chip shown:", await page.locator('[data-testid="composer-swarm-chip"]').count());
  } catch (error) { console.log(colorScheme, "failed:", String(error).slice(0, 300)); }
  await page.screenshot({ path: `${out}/swarm-on-${colorScheme}.png` });
  await page.close();
}
await browser.close(); server.close(); process.exit(0);
