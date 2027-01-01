#!/usr/bin/env node
// Older turns put in front of a long chat leave the turn being read where it is, in every frame:
// while they are read, as they arrive far taller than the list took them for, while the reader goes
// on scrolling up, and when something above the view grows late. A jump still lands on its turn, and a
// reader at the bottom of a running answer stays there. One turn is longer than a page, so a page's edge cuts it.
// pnpm build && node scripts/webkit/chat-older.mjs
import assert from "node:assert/strict";
import { launch, open, openAgentTab, openConversation, serve } from "./harness.mjs";

const extra = `(() => {
  const { answers } = window.__PW_STUB__;
  answers.load_tab_events = ({ tabId }) => {
    const events = [];
    const push = (payload) => events.push({ id: 'older-' + events.length, seq: events.length + 1, sessionId: 'local-s1', tabId, harness: 'gemini', ts: '2026-11-07T00:00:00Z', payload });
    for (let i = 0; i < 60; i++) {
      push({ type: 'user_message', text: 'Inspect module ' + i, queued: false });
      // A page holds 600 events: one ends inside this turn.
      for (let k = 0; i === 25 && k < 700; k++) push({ type: 'assistant_text', text: 'Step ' + k + ' of module 25.' });
      push({ type: 'assistant_text', text: Array.from({ length: i % 3 === 0 ? 4 : 60 + (i % 5) * 20 }, (_, k) => 'Line ' + k + ' about module ' + i + '.').join('\\n\\n') });
      push({ type: 'turn_completed', status: 'ok', durationMs: 1000 });
    }
    return events;
  };
  // Older pages wait until the check lets one through.
  const tail = answers.load_tab_events_tail;
  answers.load_tab_events_tail = async (args) => {
    if (args.before != null) await new Promise((resolve) => { window.__letThrough = resolve; });
    return tail(args);
  };
})();`;

// Every case is looked at, also after one that failed.
const failed = [];
const check = (ok, what) => { if (!ok) failed.push(what); };

const server = await serve();
let browser;
try {
  browser = await launch();
  const page = await open(browser, server.url, { cloud: false, localProjects: 1, localSession: true }, { width: 1100, height: 800 }, { extra });
  await openConversation(page, "Local long session");
  await openAgentTab(page, "gemini tab");
  const scroller = page.locator("[data-chat-scroller]:visible");
  await scroller.getByText("Inspect module 59", { exact: true }).waitFor();
  const box = await scroller.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);

  // With nothing put in front: turns above, drawn for the first time as the reader comes near.
  const climb = await scroller.evaluate(async (el) => {
    const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    let worst = 0;
    let steps = 0;
    for (; steps < 600 && el.scrollTop > 1000; steps++) {
      const edge = el.getBoundingClientRect().top;
      const turn = [...el.querySelectorAll("[data-turn]")].find((node) => node.getBoundingClientRect().bottom > edge);
      const before = turn.getBoundingClientRect().top;
      el.scrollTop -= 120;
      await painted();
      worst = Math.max(worst, turn.isConnected ? Math.abs(turn.getBoundingClientRect().top - before - 120) : Infinity);
    }
    return { worst, steps, top: el.scrollTop };
  });
  console.log(`climbing: ${JSON.stringify(climb)}`);
  check(climb.steps > 20 && climb.top <= 1000, "climbing: the top of what is loaded was reached");
  check(climb.worst <= 2, `climbing: the turn being read moved ${climb.worst}px off the step`);

  for (const [step, from, name] of [[0, 200, "holding still"], [6, 200, "scrolling up"], [0, 200, "the rest of a turn cut in two"], [0, 0, "at the very top"]]) {
    const result = await scroller.evaluate(async (el, [step, from]) => {
      const wait = async (ready, what) => {
        for (let i = 0; i < 600; i++) {
          if (ready()) return;
          await new Promise(requestAnimationFrame);
        }
        throw new Error("waited in vain for " + what);
      };
      // After a frame is drawn, so what the page corrects before it paints has been corrected.
      const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const turns = () => [...el.querySelectorAll("[data-turn]")];
      // Up to the top, where the next page is asked for, then a little way into the first turn or to the very top.
      await wait(() => { el.scrollTop = from; return window.__letThrough; }, "the older page to be asked for");
      await painted();
      await painted();
      // Followed by its words: a turn cut in two is drawn anew once it is whole.
      const lines = () => [...el.querySelectorAll("[data-turn] p")];
      const words = lines().find((line) => line.getBoundingClientRect().top >= el.getBoundingClientRect().top).textContent;
      const topNow = () => lines().find((line) => line.textContent === words)?.getBoundingClientRect().top ?? null;
      const height = el.scrollHeight;
      let expected = topNow();
      let worst = 0;
      const look = () => {
        const top = topNow();
        const off = top === null ? Infinity : top - expected;
        worst = Math.max(worst, Math.abs(off));
      };
      const letThrough = window.__letThrough;
      window.__letThrough = undefined;
      letThrough();
      for (let i = 0; i < 40; i++) {
        if (step) {
          const was = el.scrollTop;
          el.scrollTop = was - step;
          expected += was - el.scrollTop;
        }
        await painted();
        look();
      }
      const grown = el.scrollHeight - height;
      // A picture or a code block that gets its height late, in the last turn wholly above the view.
      const above = turns().findLast((turn) => turn.getBoundingClientRect().bottom <= el.getBoundingClientRect().top);
      if (above) above.style.paddingBottom = "400px";
      await painted();
      await painted();
      look();
      return { words, worst, grown, above: !!above };
    }, [step, from]);
    console.log(`${name}: ${JSON.stringify(result)}`);
    check(result.grown > 1000, `${name}: older turns came in front`);
    // In the other rounds the turn above reaches into the view, and none is wholly above it.
    if (name === "holding still") check(result.above, `${name}: a turn wholly above the view is drawn`);
    check(result.worst <= 2, `${name}: the turn being read moved ${result.worst}px`);
  }

  // Everything is loaded now, most of it never drawn: a jump must land on its turn all the same.
  const chat = page.locator('[data-find-scope="chat"]:visible');
  const offTop = (text) => scroller.evaluate((el, text) => {
    const turn = [...el.querySelectorAll("[data-turn]")].find((node) => node.textContent.startsWith(text) || node.textContent.includes(text + "Module"));
    return turn ? turn.getBoundingClientRect().top - el.getBoundingClientRect().top : null;
  }, text);
  await chat.getByTestId("prompt-map").getByRole("button", { name: "Prompt 41: Inspect module 40", exact: true }).dispatchEvent("click");
  await page.waitForTimeout(1000);
  const jumped = await offTop("Inspect module 40");
  console.log(`prompt map: ${jumped}px under the top`);
  check(jumped !== null && Math.abs(jumped - 12) <= 2, `the prompt map landed ${jumped}px under the top, not 12`);

  await scroller.click({ position: { x: 20, y: 40 } });
  await page.keyboard.press("Meta+f");
  await chat.getByRole("textbox", { name: "Find in chat" }).fill("Inspect module 22");
  await page.waitForTimeout(1500);
  const found = await offTop("Inspect module 22");
  console.log(`search: ${found}px under the top`);
  check(found !== null && found >= 0 && found < box.height, `search brought its turn into view, not to ${found}px`);
  await page.keyboard.press("Escape");

  await chat.getByRole("button", { name: /latest/i }).click();
  await page.waitForTimeout(1000);
  const following = await scroller.evaluate(async (el) => {
    const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const { emit } = window.__PW_STUB__;
    let seq = 1000;
    const event = (payload) => emit("agent_event", { id: "live-" + ++seq, seq, sessionId: "local-s1", tabId: "lt-chat", harness: "gemini", ts: "2026-11-07T00:10:00Z", payload });
    event({ type: "user_message", text: "And the next one", queued: false });
    event({ type: "turn_started" });
    await painted();
    await painted();
    const height = el.scrollHeight;
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      event({ type: "delta", delta: "text_delta", block: { messageId: "m-live", index: 0 }, text: "Another line of the answer.\n\n" });
      await painted();
      await painted();
      worst = Math.max(worst, el.scrollHeight - el.scrollTop - el.clientHeight);
    }
    for (let i = 0; i < 5; i++) await painted();
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight;
    return { worst, atEnd, grown: el.scrollHeight - height };
  });
  console.log(`following: ${JSON.stringify(following)}`);
  check(following.grown > 1000, "following: the answer grew");
  // Looked at between two frames, a line or two can have come that the next frame brings into view.
  check(following.worst <= 80 && following.atEnd <= 2, `following: the view was ${following.worst}px off the bottom, ${following.atEnd}px at the end`);
  assert.deepEqual(failed, []);
  console.log("chat-older: passed");
} finally {
  await browser?.close();
  server.close();
}
