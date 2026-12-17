import assert from "node:assert/strict";
import { mkdtemp, cp, readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const base = process.env.TEST_BASE_URL;
const playwright = process.env.PLAYWRIGHT_MODULE;
if (!base || !playwright)
  throw new Error(
    "Set TEST_BASE_URL to a disposable seeded host and PLAYWRIGHT_MODULE to playwright/index.mjs.",
  );
const { chromium } = await import(pathToFileURL(playwright).href);
const endpoint = base + "/api/extensions/time-tracking";

await test(
  "real extension: empty start, inline fields, drafts, conflicts, pause and site sync",
  { timeout: 120000 },
  async (t) => {
    const root = await mkdtemp("/private/tmp/forge-timer-e2e-");
    const extension = root + "/extension";
    await cp(new URL("../time-tracking/", import.meta.url), extension, { recursive: true });
    // Test-only exact host grant: Chrome's native permission prompt is checked manually.
    const manifest = JSON.parse(await readFile(extension + "/manifest.json", "utf8"));
    manifest.host_permissions = [new URL(base).protocol + "//" + new URL(base).hostname + "/*"];
    await writeFile(extension + "/manifest.json", JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(root + "/profile", {
      channel: "chromium",
      headless: !process.env.HEADED,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    t.after(() => context.close());
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const login = await context.request.post(base + "/api/auth/sign-in/email", {
      headers: { origin: base },
      data: {
        email: process.env.TEST_EMAIL ?? "admin@example.com",
        password: process.env.TEST_PASSWORD ?? "admin",
      },
    });
    assert.equal(login.status(), 200, "sign in to the disposable host");
    const site = await context.newPage();
    site.setDefaultTimeout(15000);
    await site.goto(base + "/internal/time-tracker?tab=tracking");
    const pair = site.getByRole("button", { name: "Connect browser extension", exact: true });
    await pair.click();
    await site.waitForURL(worker.url().replace("/background.js", "/connect.html") + "#*");
    await site.getByText(base, { exact: true }).waitFor();
    await site.getByRole("button", { name: "Connect", exact: true }).click();
    await site.getByRole("heading", { name: "Site connected", exact: true }).waitFor();
    await site.getByRole("button", { name: "Return to Forge", exact: true }).click();
    await site.waitForURL(base + "/internal/time-tracker?tab=tracking");
    await pair.waitFor({ state: "hidden" });
    const popupUrl = worker.url().replace("/background.js", "/popup.html");
    let popup;
    const errors = [];
    async function open() {
      popup = await context.newPage();
      await popup.setViewportSize({ width: 350, height: 800 });
      popup.setDefaultTimeout(12000);
      popup.on("pageerror", (error) => errors.push(error.message));
      await popup.goto(popupUrl);
      await popup.locator("#inline-workspace").waitFor({ state: "visible" });
      await until(() => popup.locator("#inline-toggle").isEnabled(), Boolean, "popup available");
    }
    const rpc = (message) =>
      popup.evaluate((message) => chrome.runtime.sendMessage(message), message);
    const current = () => rpc({ type: "state" });
    async function until(read, accept, label) {
      const end = Date.now() + 15000;
      let value;
      do {
        value = await read();
        if (accept(value)) return value;
        await delay(50);
      } while (Date.now() < end);
      assert.fail(label + ": " + JSON.stringify(value));
    }
    await open();
    let state = await current();
    assert.equal(state.apiVersion, 2);
    assert.equal(state.workspaceUrl, base + "/internal/time-tracker?tab=tracking");
    assert.equal(state.running, null, "the demo account must be idle before the test");
    await popup.reload();
    await popup.locator("#inline-toggle").waitFor();
    await until(() => popup.locator("#inline-toggle").isEnabled(), Boolean, "empty start enabled");
    assert.equal(await popup.locator("#inline-task").inputValue(), "");
    assert.equal(await popup.locator("#inline-project").inputValue(), "");
    await popup.evaluate(() => {
      const original = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (message) => {
        if (message.type === "start") await new Promise((resolve) => setTimeout(resolve, 600));
        return original(message);
      };
    });
    await popup.locator("#inline-toggle").click();
    assert.equal(
      await popup.locator("#inline-heading").textContent(),
      "Running timer",
      "optimistic start before response",
    );
    assert.equal((await current()).running, null, "start is deliberately still in flight");
    const text = "  Text typed while starting  ";
    await popup.locator("#inline-task").fill(text);
    state = await until(
      current,
      (s) => s.running?.taskName === text,
      "newer typing retained and saved after start",
    );
    const original = state.running;
    assert.equal(original.projectId, null);
    assert.equal(original.billable, false);
    await popup.locator("#inline-tag-picker > summary").click();
    await popup.locator("#inline-create-category > summary").click();
    const suffix = Date.now().toString(36);
    const names = ["Design " + suffix, "General " + suffix];
    for (const name of names) {
      await popup.locator("#inline-category-name").fill(name);
      await popup.locator("#inline-category-create").click();
      await until(
        current,
        (s) => s.categories.some((c) => c.name === name && s.running?.categoryIds.includes(c.id)),
        "tag creation and assignment while running without a project",
      );
    }
    state = await current();
    assert.equal(state.running.id, original.id);
    assert.equal(state.running.projectId, null);
    assert.equal(state.running.categoryIds.length, 2);
    const firstTag = popup.getByRole("checkbox", { name: names[0], exact: true });
    await firstTag.press("Space");
    assert.equal(await firstTag.evaluate((element) => element === document.activeElement), true);
    await firstTag.press("Space");
    assert.equal(await firstTag.isChecked(), true);
    await popup.locator("#inline-tag-picker > summary").click();
    assert.deepEqual((await popup.locator("#inline-selected-tags li").allTextContents()).sort(), names);
    await popup.screenshot({ path: root + "/running-popup.png" });
    const project = state.projects.find((p) => p.allowBillable);
    assert.ok(project, "seeded customer project");
    await popup.locator("#inline-project").selectOption(project.id);
    state = await until(current, (s) => s.running?.projectId === project.id, "inline project save");
    assert.equal(state.running.id, original.id);
    assert.equal(state.running.start, original.start);
    assert.equal(state.running.billable, true);
    await popup.locator("#inline-billable").uncheck();
    await until(current, (s) => s.running?.billable === false, "billable edit");
    await popup.locator("#inline-create-project > summary").click();
    await popup.locator("#inline-project-name").fill("General work " + suffix);
    await popup.locator("#inline-project-create").click();
    state = await until(
      current,
      (s) =>
        s.projects.some(
          (p) => p.name === "General work " + suffix && s.running?.projectId === p.id,
        ),
      "internal project creation",
    );
    assert.equal(state.running.id, original.id);
    assert.equal(state.running.billable, false, "internal project stays non-billable");

    await until(
      () => popup.locator("#inline-workspace").getAttribute("aria-busy"),
      (s) => s === "false",
      "metadata save settled",
    );
    state = await current();
    // A second client changes the revision without notifying this popup.
    const remote = await worker.evaluate(
      async ({ endpoint, state }) => {
        const response = await fetch(endpoint, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "update",
            actorId: state.actorId,
            expected: state.running.version,
            projectId: state.running.projectId,
            taskName: "Other client",
            categoryIds: state.running.categoryIds,
            billable: false,
          }),
        });
        return response.status;
      },
      { endpoint, state },
    );
    assert.equal(remote, 200);
    let draftText = "  Keep this conflict draft  ";
    await popup.locator("#inline-task").fill(draftText);
    await popup.locator("#inline-retry").waitFor({ state: "visible" });
    assert.equal((await current()).running.taskName, "Other client");
    assert.equal(await popup.locator("#inline-task").inputValue(), draftText);
    await popup.locator("#inline-retry").click();
    await until(
      current,
      (s) => s.running?.taskName === draftText,
      "explicit retry after stale write",
    );

    await until(
      () => popup.locator("#inline-workspace").getAttribute("aria-busy"),
      (s) => s === "false",
      "retry settled",
    );
    state = await current();
    draftText = "  Keep local text after refresh  ";
    await popup.locator("#inline-task").fill(draftText);
    assert.equal(
      await worker.evaluate(
        async ({ endpoint, state }) => {
          const response = await fetch(endpoint, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "update",
              actorId: state.actorId,
              expected: state.running.version,
              projectId: state.running.projectId,
              taskName: "External refreshed",
              categoryIds: state.running.categoryIds,
              billable: false,
            }),
          });
          return response.status;
        },
        { endpoint, state },
      ),
      200,
    );
    await popup.evaluate(() => window.dispatchEvent(new Event("focus")));
    await popup.locator("#inline-recovery").waitFor({ state: "visible" });
    await delay(600);
    assert.equal(
      (await current()).running.taskName,
      "External refreshed",
      "refresh must not silently rebase a dirty draft",
    );
    assert.equal(await popup.locator("#inline-task").inputValue(), draftText);
    await popup.locator("#inline-restore").click();
    state = await until(
      current,
      (s) => s.running?.taskName === draftText,
      "explicit review after external refresh",
    );

    const pausedCategories = [...state.running.categoryIds];
    await popup.locator("#inline-pause").click();
    await until(current, (s) => !s.running, "pause commits work");
    await until(
      () => popup.locator("#inline-toggle").textContent(),
      (s) => s === "Resume timer",
      "paused state rendered",
    );
    await popup.close();
    await delay(400);
    await open();
    assert.equal(await popup.locator("#inline-toggle").textContent(), "Resume timer");
    assert.equal(await popup.locator("#inline-task").inputValue(), draftText);
    await popup.locator("#inline-toggle").click();
    state = await until(current, (s) => !!s.running, "resume");
    assert.notEqual(state.running.id, original.id);
    assert.ok(state.running.start > original.start);
    assert.deepEqual(state.running.categoryIds, pausedCategories);
    const unfinished = "  Recovered before debounce  ";
    await popup.locator("#inline-task").fill(unfinished);
    await until(
      () => rpc({ type: "getDraft", endpoint, actorId: state.actorId }),
      (s) => s.draft?.fields.taskName === unfinished,
      "draft persisted before closing",
    );
    await popup.close();
    await open();
    await popup.locator("#inline-recovery").waitFor({ state: "visible" });
    assert.equal(await popup.locator("#inline-task").inputValue(), unfinished);
    assert.equal(
      (await current()).running.taskName,
      draftText,
      "reopening never replays the draft",
    );
    await popup.locator("#inline-restore").click();
    await until(current, (s) => s.running?.taskName === unfinished, "reviewed recovery saves");
    await popup.locator("#inline-delete").click();
    await popup.locator("#inline-delete-cancel").click();
    assert.ok((await current()).running, "cancel deletion preserves entry");
    await popup.locator("#inline-delete").click();
    await popup.locator("#inline-delete-confirm").click();
    await until(current, (s) => !s.running, "confirmed deletion");

    await site.goto(base + "/internal/time-tracker?tab=tracking");
    const tracker = site.getByRole("form", { name: "Time tracking", exact: true });
    await tracker.waitFor();
    assert.equal(await tracker.getByLabel("Task name", { exact: true }).inputValue(), "");
    await tracker.getByRole("button", { name: "Start timer", exact: true }).click();
    await until(current, (s) => !!s.running, "website also starts empty");
    await popup.bringToFront();
    await popup.evaluate(() => window.dispatchEvent(new Event("focus")));
    await until(
      () => popup.locator("#inline-heading").textContent(),
      (s) => s === "Running timer",
      "popup sees website timer",
    );
    await popup.locator("#inline-task").fill("  Exact stop text  ");
    await popup.locator("#inline-toggle").click();
    await until(current, (s) => !s.running, "stop captures latest text atomically");
    assert.equal(
      await popup.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      "popup fits toolbar width",
    );
    await popup.screenshot({ path: root + "/popup.png" });
    assert.deepEqual(errors, [], "no popup runtime errors");
    console.log("Browser evidence:", root);
  },
);
