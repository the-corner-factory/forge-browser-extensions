import assert from "node:assert/strict";
import test from "node:test";
import { pathToFileURL } from "node:url";

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);

async function openPopup(t, elapsed) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 350, height: 600 }, colorScheme: "dark" });
  page.setDefaultTimeout(4000);
  const category = "00000000-0000-4000-8000-000000000001";
  const task = taskName => ({ projectId: "p", taskName, categoryIds: [category], billable: true });
  const state = {
    ok: true, endpoint: "https://example.test/api/extensions/time-tracking", actorId: "a", apiVersion: 2,
    projects: [{ id: "p", name: "Studio website" }], categories: [{ id: category, name: "Design" }],
    canCreateCategory: true, canCreateProject: true, workspaceUrl: "https://example.test/time",
    running: null, quickStarts: { last: task("Homepage updates"), favorites: ["Design review", "Client meeting", "Planning"].map(task) }
  };
  if (elapsed !== undefined) {
    const now = new Date("2026-01-01T10:00:00Z");
    await page.clock.install({ time: new Date(now.getTime() - 60000) });
    await page.clock.pauseAt(now);
    state.running = { ...task("Review"), id: "timer", version: "v1", start: now.getTime() - elapsed };
  }
  const starts = [];
  await page.exposeFunction("send", message => {
    if (message.type === "state") return state;
    if (message.type === "config") return { ok: true, configured: true, endpoint: state.endpoint };
    if (message.type === "setFavorite") {
      const list = state.quickStarts.favorites;
      if (message.favorite) list.unshift(task(message.taskName));
      else state.quickStarts.favorites = list.filter(row => row.taskName !== message.taskName);
    }
    if (message.type === "stop") state.running = null;
    if (message.type === "update") {
      state.running = { ...state.running, taskName: message.taskName, version: "updated" };
    }
    if (message.type === "start") {
      starts.push(message);
      state.running = { ...task(message.taskName), version: "v" + starts.length, id: "timer", start: Date.now() };
    }
    return { ok: true };
  });
  await page.addInitScript(() => {
    window.chrome ??= {};
    window.chrome.runtime = { sendMessage: window.send };
    window.chrome.storage = { onChanged: { addListener(listener) { window.storageChanged = listener; } } };
  });
  await page.route("https://popup.test/**", route =>
    route.fulfill({ path: "time-tracking/" + new URL(route.request().url()).pathname.slice(1) }));
  await page.goto("https://popup.test/popup.html");
  return { page, starts, task, state };
}

test("quick starts reuse metadata, switch once and keep favorites separate from the last task", async t => {
  const { page, starts, task } = await openPopup(t);
  const list = page.locator("#inline-favorites");
  const last = page.locator("#inline-last");
  await last.getByText("Homepage updates").waitFor();
  assert.deepEqual(await list.evaluate(el => [el.clientHeight, el.scrollHeight]), [92, 138]);
  const star = last.locator(".star");
  const opacity = button => button.evaluate(el => getComputedStyle(el).opacity);
  await page.locator("#inline-toggle").hover();
  assert.equal(await opacity(star), "0");
  assert.equal(await opacity(list.locator(".star").first()), "1");
  await last.getByText("Homepage updates").hover();
  assert.equal(await opacity(star), "1");
  await page.locator("#inline-toggle").hover();
  assert.equal(await opacity(star), "0");
  await page.locator("#inline-toggle").focus();
  await page.keyboard.press("Tab");
  assert.equal(await star.evaluate(el => el.matches(":focus-visible")), true);
  assert.equal(await opacity(star), "1");
  await star.click();
  await list.getByText("Homepage updates").waitFor();
  assert.equal(await last.locator("button").count(), 0);
  assert.equal(starts.length, 0);
  await list.locator(".star").first().click();
  await last.locator(".track-again").click();
  await page.getByRole("button", { name: "Stop timer" }).waitFor();
  await list.getByRole("button", { name: /Track again · Planning/ }).click();
  await page.getByRole("button", { name: /Running · Planning/ }).waitFor();
  assert.deepEqual(starts.map(m => m.expected), [null, "v1"]);
  for (const [key,value] of Object.entries(task("Planning"))) assert.deepEqual(starts[1][key], value);
  assert.equal(await page.locator("#inline-star").getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 350);
});

test("the running timer reveals its empty star on panel hover or keyboard focus", async t => {
  const { page } = await openPopup(t, 60000);
  const star = page.locator("#inline-star");
  const opacity = () => star.evaluate(el => getComputedStyle(el).opacity);
  const outside = page.locator("#inline-task");
  await outside.hover();
  assert.equal(await opacity(), "0");
  await page.locator("#inline-clock").hover();
  assert.equal(await opacity(), "1");
  await outside.hover();
  assert.equal(await opacity(), "0");
  await page.locator("#inline-billable").focus();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await star.evaluate(el => el.matches(":focus-visible")), true);
  assert.equal(await opacity(), "1");
  await star.press("Space");
  await page.locator('#inline-star[aria-pressed="true"]:enabled').waitFor();
  await outside.focus();
  assert.equal(await opacity(), "1");
});

test("running description keeps focus and selection through autosave and refresh", async t => {
  const { page, state } = await openPopup(t);
  await page.locator("#inline-last .track-again").click();
  const task = page.locator("#inline-task");
  await page.waitForFunction(() => document.querySelector("#inline-toggle").ariaLabel === "Stop timer" &&
    !document.querySelector("#inline-toggle").disabled);
  await task.fill("Editing description");
  assert.equal(await page.locator(".inline-secondary button:visible").count(), 0);
  await task.evaluate(input => input.setSelectionRange(2, 5));
  await t.waitFor(() => assert.equal(state.running.taskName, "Editing description"));
  await page.waitForFunction(() => !document.querySelector("#inline-toggle").disabled);
  const selection = () => task.evaluate(input => [document.activeElement === input, input.selectionStart, input.selectionEnd]);
  assert.deepEqual(await selection(), [true, 2, 5]);
  assert.equal(state.running.taskName, "Editing description");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => !document.querySelector("#inline-toggle").disabled);
  assert.deepEqual(await selection(), [true, 2, 5]);

  // Type before the background read can resolve.
  await task.evaluate(input => {
    window.dispatchEvent(new Event("focus"));
    input.setRangeText("X", 2, 5, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await t.waitFor(() => assert.equal(state.running.taskName, "EdXng description"));
  await page.waitForFunction(() => !document.querySelector("#inline-toggle").disabled);
  assert.equal(state.running.taskName, "EdXng description");
  assert.deepEqual(await selection(), [true, 3, 3]);
});

test("popup follows the connected site's timer across second boundaries and switches", async t => {
  const { page, state } = await openPopup(t, 1_225_900);
  const site = page.getByRole("link", { name: "Open timesheet on example.test" });
  assert.equal(await site.getAttribute("href"), state.workspaceUrl);
  const clock = page.locator("#inline-clock");
  assert.equal(await clock.textContent(), "00:20:25");
  await page.clock.runFor(100);
  assert.equal(await clock.textContent(), "00:20:26");
  state.running = { ...state.running, id: "other", version: "v2", start: state.running.start + 765_000 };
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() => document.querySelector("#inline-clock").textContent === "00:07:41", null, { polling: 20 });
});

async function holdTimerWrites(page) {
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = message => {
      if (!["start", "update", "stop"].includes(message.type)) return send(message);
      return new Promise(resolve => {
        window.finishSave = ok => resolve(ok ? send(message) : { ok: false, error: "Save failed" });
      });
    };
  });
}

test("only the selected last task or favorite shows the start ring until the write settles", async t => {
  const { page, starts } = await openPopup(t);
  await holdTimerWrites(page);
  const busy = page.locator('button[aria-busy="true"]');
  for (const [list, name] of [["#inline-last", "Homepage updates"], ["#inline-favorites", "Planning"]]) {
    const start = page.locator(list).locator(".track-again").filter({ hasText: name });
    for (const ok of [false, true]) {
      await page.emulateMedia({ reducedMotion: ok ? "no-preference" : "reduce" });
      await start.click();
      await start.and(busy).waitFor();
      assert.equal(await busy.count(), 1);
      assert.equal(await start.isDisabled(), true);
      const ring = await start.locator(".shortcut-play").evaluate(icon => {
        const style = getComputedStyle(icon, "::after");
        const row = icon.closest(".shortcut").getBoundingClientRect();
        const bounds = icon.getBoundingClientRect();
        const inset = parseFloat(style.top);
        return [style.borderTopWidth, style.animationName,
          bounds.right - inset <= row.right && bounds.top + inset >= row.top && bounds.bottom - inset <= row.bottom];
      });
      assert.deepEqual(ring, ["3px", ok ? "timer-save" : "none", true]);
      await page.evaluate(success => window.finishSave(success), ok);
      await busy.waitFor({ state: "detached" });
      assert.equal(await page.locator("#inline-status").textContent(), ok ? "" : "Save failed");
      if (ok) assert.match(await start.getAttribute("aria-label"), /^Running · /);
      else assert.equal(await start.isEnabled(), true);
    }
  }
  assert.deepEqual(starts.map(message => message.taskName), ["Homepage updates", "Planning"]);
});

test("start, save and stop show a ring without status text and clear it on success or failure", async t => {
  const { page } = await openPopup(t);
  await page.locator("#inline-task").fill("Review");
  await page.locator("#inline-project").click();
  await page.getByRole("button", { name: "Studio website", exact: true }).click();
  const toggle = page.locator("#inline-toggle");
  const timerBounds = () => toggle.evaluate(button => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return [x, y + window.scrollY, width, height];
  });
  const bounds = await timerBounds();
  await holdTimerWrites(page);
  for (const kind of ["start", "update", "stop"]) {
    for (const ok of [false, true]) {
      await page.emulateMedia({ reducedMotion: ok ? "no-preference" : "reduce" });
      if (kind === "update") {
        await page.locator("#inline-task").fill(ok ? "Updated" : "Retry this");
      } else {
        await toggle.click();
      }
      await page.locator('#inline-toggle[aria-busy="true"]').waitFor();
      assert.equal(await page.locator("#inline-status").textContent(), "");
      assert.deepEqual(await timerBounds(), bounds);
      const ring = await toggle.evaluate(button => {
        const style = getComputedStyle(button, "::after");
        return [style.borderTopWidth, style.animationName];
      });
      assert.deepEqual(ring, ["3px", ok ? "timer-save" : "none"]);
      await page.evaluate(success => window.finishSave(success), ok);
      await page.locator('#inline-toggle[aria-busy="true"]').waitFor({ state: "detached" });
      assert.equal(await page.locator("#inline-status").textContent(), ok ? "" : "Save failed");
    }
  }
});

test("a website stop clears the running clock and retains unsaved edits for review", async t => {
  const { page, state } = await openPopup(t, 1_652_000);
  await page.getByRole("button", { name: "Stop timer" }).waitFor();
  const task = page.locator("#inline-task");
  await task.fill("Keep this draft");
  state.running = null;
  await page.evaluate(() => window.storageChanged({ timerChanged: { newValue: "stop" } }, "session"));
  await page.getByRole("button", { name: "Start timer" }).waitFor();
  assert.equal(await page.locator("#inline-clock").textContent(), "00:00:00");
  assert.equal(await task.inputValue(), "Keep this draft");
  assert.equal(await page.locator("#inline-discard").isVisible(), true);
  await page.clock.runFor(2000);
  assert.equal(state.running, null);
  await page.locator("#inline-discard").click();
  const status = page.locator("#inline-status");
  assert.equal(await status.textContent(), "");
  await task.fill("New draft");
  assert.equal(await status.textContent(), "");
});

test("recovered edits share the running timer action row", async t => {
  const { page, state } = await openPopup(t, 60000);
  const task = page.locator("#inline-task");
  await page.getByRole("button", { name: "Stop timer" }).waitFor();
  await task.fill("Draft");
  state.running = { ...state.running, version: "v2", taskName: "External change" };
  state.canDeleteRunning = true;
  await page.evaluate(() => window.storageChanged({ timerChanged: { newValue: "update" } }, "session"));
  const discard = page.locator("#inline-discard");
  await discard.waitFor();
  const actions = page.locator(".inline-secondary");
  assert.deepEqual(await actions.locator("button:visible").allTextContents(), ["Delete", "Discard draft"]);
  const [del, drop] = await actions.locator("button").evaluateAll(buttons =>
    buttons.map(button => button.getBoundingClientRect().toJSON()));
  assert.equal(del.y, drop.y);
  assert.equal(drop.x - del.right, 8);
  await discard.click();
  assert.equal(await task.inputValue(), "External change");
  assert.equal(await discard.isVisible(), false);
  assert.equal(await page.locator("#inline-status").textContent(), "");
  assert.equal(state.running.version, "v2");
});

test("recovered drafts wait for an edit before autosaving against the latest timer", async t => {
  const { page, state } = await openPopup(t, 60000);
  const task = page.locator("#inline-task");
  await page.getByRole("button", { name: "Stop timer" }).waitFor();
  await task.fill("Draft");
  state.running = { ...state.running, version: "v2", taskName: "External change" };
  await page.evaluate(() => window.storageChanged({ timerChanged: { newValue: "update" } }, "session"));
  await page.locator("#inline-discard").waitFor();
  await page.clock.runFor(1000);
  assert.equal(state.running.taskName, "External change");
  await task.fill("Review");
  await page.clock.runFor(500);
  await t.waitFor(() => assert.equal(state.running.taskName, "Review"));
  assert.equal(await page.locator("#inline-discard").isVisible(), false);
});

test("Billable sits beside Play with and without a favorite star", async t => {
  const { page, starts } = await openPopup(t);
  const billing = page.locator(".timer-panel").getByRole("checkbox", { name: "Billable" });
  await page.locator("#inline-project").click();
  await page.getByRole("button", {name:"Studio website",exact:true}).click();
  await billing.waitFor();
  for (const description of ["", "Review"]) {
    await page.locator("#inline-task").fill(description);
    const [label, play] = await Promise.all([page.locator("#inline-billing").boundingBox(), page.locator("#inline-toggle").boundingBox()]);
    assert.equal(label.y + label.height / 2, play.y + play.height / 2);
    assert.ok(label.x + label.width < play.x && play.x + play.width <= 330);
  }
  await billing.uncheck();
  await page.getByRole("button", { name: "Start timer" }).click();
  await t.waitFor(() => assert.equal(starts[0]?.billable, false));
});
