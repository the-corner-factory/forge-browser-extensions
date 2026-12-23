import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const context = vm.createContext({});
const source = await readFile(new URL("../time-tracking/github.js", import.meta.url), "utf8");
vm.runInContext(source, context);

// GitHub puts the displayed number next to its title. Projects uses an issue link.
function fixture({ number = "42", name = "Improve search", href, repository } = {}) {
  const numberNode = { textContent: "#" + number };
  const link = href ? Object.assign(new URL(href, "https://github.com"), numberNode) : null;
  const pane = {};
  const heading = {
    closest: selector => selector.includes("dialog") ? pane : null,
    querySelectorAll: selector => selector === "a[href]" ? (link ? [link] : []) : [numberNode],
  };
  const title = { textContent: name, contains: () => false, closest: () => heading };
  const page = { querySelector: selector => selector.startsWith("meta") ? (repository && { content: repository }) : title };
  return { page, pane };
}

function issue(path, options) {
  return context.readIssue(new URL(path, "https://github.com"), fixture(options).page);
}

test("issue identity survives title changes, casing and title truncation", () => {
  const first = issue("/Acme/App/issues/42?sort=new#comment");
  assert.equal(first.taskName, "Acme/App#42 Improve search");
  const later = issue("/acme/app/issues/42", { name: "An edited title" });
  assert.equal(context.actionFor({ taskName: first.taskName }, later.key), "Stop");
  for (const taskName of ["Acme/App#420 another issue", "Working on Acme/App#42", "Acme/Other#42 same number"]) {
    assert.equal(context.actionFor({ taskName }, first.key), "Switch");
  }
  assert.equal(context.actionFor(null, first.key), "Start");
  const long = issue("/acme/app/issues/42", { name: "x".repeat(235) + "🛠".repeat(20) });
  assert.ok(long.taskName.length <= 250);
  assert.ok(long.taskName.isWellFormed());
});

test("skip stale repository DOM, unrelated routes and other origins", () => {
  assert.equal(issue("/acme/app/issues/41"), null);
  assert.equal(issue("/other/repo/issues/42", { repository: "acme/app" }), null);
  for (const path of ["/acme/app/issues", "/acme/app/pull/42", "/acme/app/issues/new", "https://example.com/acme/app/issues/42"]) {
    assert.equal(issue(path), null);
  }
});

test("Projects reads the selected pane issue, checks canonical number and ignores drafts", () => {
  for (const owner of ["users", "orgs"]) {
    const board = `/${owner}/acme/projects/1/views/3`;
    const { page, pane } = fixture({ href: "/acme/app/issues/42" });
    const actual = context.readIssue(new URL(board + "?pane=issue&issue=acme%7Capp%7C42", "https://github.com"), page);
    assert.equal(actual.scope, pane);
    assert.equal(actual.key, "acme/app#42");
    assert.equal(issue(board, { href: "/acme/app/issues/42" }), null);
    assert.equal(issue(board + "?pane=issue&issue=acme%7Capp%7C43", { href: "/acme/app/issues/42" }), null);
    assert.equal(issue(board + "?pane=issue&itemId=1", {}), null);
    assert.equal(issue(board + "?pane=issue", { href: "https://other.com/acme/app/issues/42" }), null);
  }
});

test("creating a project requires confirmation naming the new project, issue and any timer to stop", () => {
  const current = issue("/ngx-translate/core/issues/42");
  const state = { actorId: "employee", endpoint: "https://forge.example.test/timer", projects: [],
    running: null, projectId: null, canCreateProject: true };
  const prompts = [];
  let accept = false;
  context.window = { confirm: question => { prompts.push(question); return accept; } };
  assert.equal(context.confirmedIssueMutation(current, state), null);
  assert.match(prompts[0], /create a new Forge project named “core”/);
  assert.ok(prompts[0].includes(current.taskName));

  state.running = { projectId: "old", taskName: "Write proposal", version: "v1" };
  assert.equal(context.confirmedIssueMutation(current, state), null);
  assert.ok(prompts[1].includes("Write proposal") && prompts[1].includes(current.taskName));
  accept = true;
  const confirmed = context.confirmedIssueMutation(current, state);
  assert.equal(prompts.length, 3);
  assert.equal(confirmed.type, "createAndStart");
  assert.equal(confirmed.expected, "v1");
  assert.equal(confirmed.repo, "ngx-translate/core");
  assert.equal(confirmed.taskName, current.taskName);
  assert.equal(confirmed.projectId, undefined);

  state.canCreateProject = false;
  assert.equal(context.confirmedIssueMutation(current, state), null);
  assert.equal(prompts.length, 3);
});

test("one timer replaces legacy controls and retries without starting a timer", async () => {
  const { page } = fixture();
  function createElement() {
    const nodes = { span: {}, strong: {}, ".names": {}, ".verb": {},
      ".trackers": { setAttribute(name, value) { this[name] = value; } },
    };
    const button = {
      querySelector: selector => nodes[selector],
      setAttribute(name, value) { this[name] = value; },
      addEventListener(name, handler) { this[name] = handler; },
    };
    const status = {};
    const shadow = { querySelector: selector => selector === "button" ? button : nodes[selector] ?? status };
    return { button, nodes, attachShadow: () => shadow };
  }
  const legacy = { id: "forge-github-timer", style: {} };
  const hosts = [legacy];
  const sidebar = { append(host) { hosts.push(host); host.parentElement = this; } };
  const requests = [];
  let poll;
  let names = ["Elias Borrajo"];
  const runtime = {
    getURL: path => path,
    async sendMessage({ type, issue }) {
      if (type === "issueTrackers") {
        assert.equal(issue, "acme/app#42");
        return { ok: true, names };
      }
      requests.push(type);
      return requests.length === 1 ? { ok: false, transient: true, error: "Unavailable" }
        : { ok: true, projects: [], projectId: "1", canReadIssueTrackers: true };
    },
  };
  const ui = vm.createContext({
    setTimeout(fn, ms) { assert.equal(ms, 60000); poll = fn; return 1; },
    clearTimeout() { poll = null; },
    URL, location: { href: "https://github.com/acme/app/issues/42" },
    document: {
      createElement,
      getElementById: id => hosts.find(host => host.id === id),
      querySelectorAll: selector => hosts.filter(host => "#" + host.id === selector),
      querySelector: selector => selector.includes("sidebar") ? sidebar : page.querySelector(selector),
      addEventListener() {},
    },
    window: { addEventListener() {} },
    chrome: { runtime, storage: { onChanged: { addListener() {} } } },
    MutationObserver: class { observe() {} },
  });
  vm.runInContext(source, ui);
  // Store and unpacked installations run in separate worlds sharing the same DOM.
  vm.runInNewContext(source, { ...ui });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(legacy.style.display, "none");
  assert.equal(hosts.length, 2);
  assert.deepEqual(requests, ["state"]);
  const { button, nodes } = hosts[1];
  assert.equal(button.disabled, false);
  assert.equal(nodes.span.textContent, "↻");
  assert.equal(nodes.strong.textContent, "Retry timer");
  assert.equal(button["aria-label"], "Retry timer in Forge");
  assert.equal(button.title, "Unavailable");
  await button.click({ isTrusted: true });
  assert.deepEqual(requests, ["state", "state"]);
  assert.equal(nodes.strong.textContent, "Start timer");
  const trackers = nodes[".trackers"];
  assert.equal(trackers.hidden, false);
  assert.equal(trackers["aria-label"], "Elias Borrajo is tracking");
  names = ["Alex", "Jo"];
  poll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(trackers["aria-label"], "Alex and Jo are tracking");
  names = [];
  poll();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(trackers.hidden, true);
  assert.equal(button.disabled, false);
});
