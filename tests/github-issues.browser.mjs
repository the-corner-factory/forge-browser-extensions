import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { pathToFileURL } from "node:url";

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);

test("GitHub sidebar keeps the action visible and ignores late teammate responses", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: `
    <h1><span data-testid="issue-title">Search</span><span id="number">#42</span></h1>
    <aside data-testid="sidebar-assignees-section" style="width:256px"></aside>` }));
  await page.goto("https://github.com/org/site/issues/42");
  const icon = await readFile(new URL("../time-tracking/icons/corner-32.png", import.meta.url), "base64");
  await page.evaluate(icon => {
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) {
      window.root = attach.call(this, options);
      return window.root;
    };
    window.chrome = {
      storage: { onChanged: { addListener() {} } },
      runtime: {
        getURL: () => "data:image/png;base64," + icon,
        async sendMessage(message) {
          if (message.type === "state") return { ok: true, projects: [], projectId: "site", canReadIssueTrackers: true };
          if (message.issue === "org/site#43") return new Promise(resolve => { window.reply = resolve; });
          window.loaded = message.issue; return { ok: true, names: message.issue === "org/site#42" ? ["Elias Borrajo", "Maya Chen"] : [] };
        },
      },
    };
    window.navigate = number => {
      history.pushState(null, "", "/org/site/issues/" + number);
      document.querySelector("#number").textContent = "#" + number;
    };
  }, icon);
  await page.addScriptTag({ path: "time-tracking/github.js" });
  await page.waitForFunction(() => window.root.querySelector(".verb").textContent === "are tracking");
  await page.keyboard.press("Tab");
  const result = await page.evaluate(() => {
    const row = window.root.querySelector(".row");
    const name = row.querySelector(".names");
    return {
      truncated: name.scrollWidth > name.clientWidth,
      fits: row.scrollWidth <= row.clientWidth,
      tooltip: getComputedStyle(window.root.activeElement, "::after").content,
    };
  });
  assert.ok(result.truncated && result.fits);
  assert.match(result.tooltip, /Elias Borrajo and Maya Chen are tracking/);
  await page.evaluate(() => window.navigate(43));
  await page.waitForFunction(() => !!window.reply);
  await page.evaluate(() => window.navigate(44));
  await page.waitForFunction(() => window.loaded === "org/site#44");
  await page.evaluate(() => window.reply({ ok: true, names: ["Old issue"] }));
  assert.ok(await page.evaluate(() => window.root.querySelector(".trackers").hidden));
});
