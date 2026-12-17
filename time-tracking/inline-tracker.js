import { validDraft } from "./drafts.js";

const empty = () => ({ projectId: null, taskName: "", categoryIds: [], billable: false });
const fieldsOf = (entry) =>
  entry
    ? {
        projectId: entry.projectId,
        taskName: entry.taskName,
        categoryIds: [...entry.categoryIds].sort(),
        billable: entry.billable,
      }
    : empty();
const snapshot = (fields) => JSON.stringify(fields);

/** One popup owner; server revisions stay authoritative and drafts never replay commands. */
export function createInlineTracker({ request, refresh, onPending }) {
  const el = (id) => document.getElementById("inline-" + id);
  let state = null,
    fields = empty(),
    saved = snapshot(fields),
    pausedMs = null;
  let pending = false,
    available = false,
    recovered = false,
    retryKind = null,
    owner = 0;
  let overlay,
    debounce,
    clock,
    draftWrites = Promise.resolve(),
    projectName = "",
    categoryName = "";
  let deleteVersion = null,
    lastRead = 0;
  const status = (text) => {
    el("status").textContent = text;
  };
  const active = () => (overlay === undefined ? state?.running : overlay);
  function dirty() {
    return snapshot(fields) !== saved;
  }
  function record(kind = null) {
    return {
      version: 1,
      fields: structuredClone(fields),
      entryId: state?.running?.id ?? null,
      baseVersion: state?.running?.version ?? null,
      pausedMs,
      projectName,
      categoryName,
      pendingAction: kind,
    };
  }
  function persist(kind = null, clear = false) {
    if (!state) return Promise.resolve();
    const scope = { endpoint: state.endpoint, actorId: state.actorId };
    const draft = clear ? null : record(kind);
    const currentOwner = owner;
    draftWrites = draftWrites
      .catch(() => {})
      .then(() => request({ type: "saveDraft", ...scope, draft }));
    return draftWrites.catch(() => {
      if (currentOwner === owner)
        status("Local recovery is unavailable. Save before closing this popup.");
    });
  }
  function render() {
    if (!state) return;
    const running = active();
    if (el("task").value !== fields.taskName) el("task").value = fields.taskName;
    el("project").replaceChildren(
      new Option("No project", ""),
      ...state.projects.map((p) => new Option(p.name, p.id)),
    );
    if (fields.projectId && !state.projects.some((p) => p.id === fields.projectId))
      el("project").append(new Option("Unavailable project", fields.projectId));
    el("project").value = fields.projectId ?? "";
    el("billable").checked = fields.billable;
    const project = state.projects.find((p) => p.id === fields.projectId);
    el("billing").hidden = !fields.billable && (!project || project.allowBillable === false);
    const editable =
      !state.running ||
      state.running.projectId === null ||
      state.projects.some((p) => p.id === state.running.projectId);
    el("task").disabled = !available || !editable;
    el("project").disabled = pending || !available || !editable;
    el("billable").disabled =
      pending ||
      !available ||
      !editable ||
      !project ||
      (project.allowBillable === false && !fields.billable);
    const list = el("category-options");
    if (
      list.childElementCount !== state.categories.length ||
      state.categories.some(({ id, name }, index) => {
        const row = list.children[index];
        return row.dataset.id !== id || row.textContent !== name;
      })
    ) {
      list.replaceChildren(
        ...state.categories.map(({ id, name }) => {
          const label = document.createElement("label");
          label.className = "check";
          label.dataset.id = id;
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.addEventListener("change", () => {
            fields.categoryIds = checkbox.checked
              ? [...new Set([...fields.categoryIds, id])].sort()
              : fields.categoryIds.filter((selected) => selected !== id);
            changed();
          });
          label.append(checkbox, document.createTextNode(name));
          return label;
        }),
      );
    }
    for (const row of list.children) {
      const checkbox = row.firstElementChild;
      checkbox.checked = fields.categoryIds.includes(row.dataset.id);
      checkbox.disabled = !available || !editable;
    }
    const tags = el("selected-tags");
    tags.replaceChildren(
      ...state.categories
        .filter(({ id }) => fields.categoryIds.includes(id))
        .map(({ name }) => {
          const tag = document.createElement("li");
          tag.textContent = name;
          return tag;
        }),
    );
    tags.hidden = !tags.childElementCount;
    el("categories").hidden = !state.categories.length && !state.canCreateCategory;
    el("category-count").textContent = fields.categoryIds.length
      ? "(" + fields.categoryIds.length + ")"
      : "";
    el("heading").textContent = running ? "Running timer" : pausedMs !== null ? "Paused" : "Timer";
    el("toggle").textContent = running
      ? "Stop timer"
      : pausedMs !== null
        ? "Resume timer"
        : "Start timer";
    el("toggle").disabled = pending || !available;
    el("pause").hidden = !running && pausedMs === null;
    el("pause").textContent = running ? "Pause" : "Finish pause";
    el("pause").disabled = pending || !available;
    el("delete").hidden = !state.running || !state.canDeleteRunning;
    el("delete").disabled = pending || !available;
    el("save").hidden = !state.running || !dirty();
    el("save").disabled = pending || !available;
    el("recovery").hidden = !recovered;
    el("restore").textContent = state.running ? "Save changes" : "Start with draft";
    for (const id of ["restore", "discard", "retry"]) el(id).disabled = pending || !available;
    el("retry").hidden = !retryKind;
    el("create-project").hidden = !state.canCreateProject;
    el("create-category").hidden = !state.canCreateCategory;
    for (const kind of ["project", "category"]) {
      el(kind + "-create").disabled =
        pending || !available || !(kind === "project" ? projectName : categoryName).trim();
      el(kind + "-name").disabled = pending || !available;
      el(kind + "-name").value = kind === "project" ? projectName : categoryName;
    }
    el("workspace").setAttribute("aria-busy", String(pending));
    tick();
  }
  function tick() {
    const running = active();
    if (state && available && !pending && Date.now() - lastRead > 15000) {
      lastRead = Date.now();
      refresh();
    }
    const seconds = Math.max(
      0,
      Math.floor((running ? Date.now() - running.start : (pausedMs ?? 0)) / 1000),
    );
    el("clock").textContent = [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
  }
  function changed() {
    persist();
    render();
    clearTimeout(debounce);
    if (state?.running && !pending && !recovered && available)
      debounce = setTimeout(() => run("update"), 500);
    else if (!state?.running && !recovered) status("Draft saved on this device.");
  }
  async function update(next) {
    lastRead = Date.now();
    const scopeChanged =
      !state || state.endpoint !== next.endpoint || state.actorId !== next.actorId;
    if (scopeChanged) {
      clear();
      state = next;
      saved = snapshot(fieldsOf(next.running));
      fields = fieldsOf(next.running);
    } else {
      if (!pending && dirty() && state.running?.version !== next.running?.version) {
        clearTimeout(debounce);
        recovered = true;
        retryKind = null;
        status("The timer changed elsewhere. Review your retained draft before saving.");
      }
      state = next;
      if (!pending && !dirty() && pausedMs === null && !recovered) {
        fields = fieldsOf(next.running);
        saved = snapshot(fields);
      }
    }
    overlay = undefined;
    const currentOwner = owner;
    if (scopeChanged) {
      const result = await request({
        type: "getDraft",
        endpoint: next.endpoint,
        actorId: next.actorId,
      }).catch(() => ({ draft: null }));
      if (currentOwner !== owner) return;
      const stored = result.draft;
      if (validDraft(stored)) {
        if (stored.pausedMs !== null && !next.running) {
          fields = stored.fields;
          saved = snapshot(fields);
          pausedMs = stored.pausedMs;
        } else if (stored.pendingAction || snapshot(stored.fields) !== saved) {
          fields = stored.fields;
          recovered = true;
        }
        projectName = stored.projectName;
        categoryName = stored.categoryName;
      }
      el("open-site").hidden = !next.workspaceUrl;
      if (next.workspaceUrl) el("open-site").href = next.workspaceUrl;
      else el("open-site").removeAttribute("href");
      clock = setInterval(tick, 1000);
    }
    if (deleteVersion !== null && state.running?.version !== deleteVersion) closeDelete();
    render();
  }
  function clear() {
    owner++;
    clearTimeout(debounce);
    clearInterval(clock);
    const wasPending = pending;
    state = null;
    overlay = undefined;
    fields = empty();
    saved = snapshot(fields);
    pausedMs = null;
    recovered = false;
    retryKind = null;
    pending = false;
    available = false;
    projectName = "";
    categoryName = "";
    for (const id of ["task", "project-name", "category-name"]) el(id).value = "";
    el("category-options").replaceChildren();
    el("selected-tags").replaceChildren();
    for (const id of ["tag-picker", "create-project", "create-category"]) el(id).open = false;
    el("status").textContent = "";
    closeDelete();
    if (wasPending) onPending(false);
  }
  async function run(kind) {
    if (!state || pending || !available || (kind === "update" && (!state.running || !dirty())))
      return;
    const currentOwner = owner,
      before = state.running,
      submitted = structuredClone(fields),
      serialized = snapshot(submitted);
    clearTimeout(debounce);
    pending = true;
    retryKind = null;
    onPending(true);
    closeDelete();
    overlay =
      kind === "start"
        ? { ...submitted, id: "pending", start: Date.now(), version: "pending" }
        : kind === "update"
          ? { ...before, ...submitted }
          : null;
    const requestedAt = Date.now();
    render();
    status(
      kind === "update" ? "Saving…" : kind === "start" ? "Starting timer…" : "Stopping timer…",
    );
    if (kind !== "deleteRunning") await persist(kind);
    if (currentOwner !== owner) return;
    try {
      const type = kind === "pause" ? "stop" : kind;
      const message = {
        type,
        endpoint: state.endpoint,
        actorId: state.actorId,
        expected: before?.version ?? null,
      };
      if (kind !== "deleteRunning") Object.assign(message, submitted);
      await request(message);
      if (currentOwner !== owner) return;
      saved = serialized;
      recovered = false;
      pausedMs = kind === "pause" ? Math.max(0, requestedAt - before.start) : null;
      if (kind === "stop" || kind === "deleteRunning") {
        if (snapshot(fields) === serialized) {
          fields = empty();
          saved = snapshot(fields);
        }
      }
      await persist(null, pausedMs === null && !dirty() && !projectName && !categoryName);
      await refresh();
      if (currentOwner !== owner) return;
      status("Saved.");
    } catch (error) {
      if (currentOwner !== owner) return;
      overlay = undefined;
      recovered = true;
      retryKind = kind;
      await persist();
      await refresh();
      if (currentOwner !== owner) return;
      status(error.message);
    } finally {
      if (currentOwner === owner) {
        pending = false;
        onPending(false);
        render();
        if (!recovered && state?.running && dirty()) {
          clearTimeout(debounce);
          debounce = setTimeout(() => run("update"), 500);
        }
      }
    }
  }
  async function retry() {
    const kind = retryKind;
    if (!kind || pending) return;
    await refresh();
    if (!state || !available) return;
    if (["stop", "pause", "deleteRunning"].includes(kind) && !state.running) {
      retryKind = null;
      recovered = true;
      render();
      status("The timer has ended. Review the retained draft.");
      return;
    }
    if (kind === "update" && !state.running) {
      status("The timer has ended. Start a new timer to use this draft.");
      return;
    }
    await run(kind === "start" && state.running ? "update" : kind);
  }
  function discard() {
    fields = fieldsOf(state?.running);
    saved = snapshot(fields);
    pausedMs = null;
    recovered = false;
    retryKind = null;
    projectName = "";
    categoryName = "";
    persist(null, true);
    render();
    status("Draft discarded.");
  }
  async function create(kind) {
    if (!state || pending || !available) return;
    const name = (kind === "project" ? projectName : categoryName).trim();
    if (!name) return;
    pending = true;
    onPending(true);
    const currentOwner = owner;
    render();
    status("Creating…");
    try {
      const result = await request({
        type: kind === "project" ? "createProject" : "createCategory",
        endpoint: state.endpoint,
        actorId: state.actorId,
        name,
      });
      if (currentOwner !== owner) return;
      const record = result[kind];
      if (!record || typeof record.id !== "string" || typeof record.name !== "string")
        throw Error("Refresh the site to check the new record.");
      if (kind === "project") {
        state.projects = [...state.projects, record];
        fields.projectId = record.id;
        fields.billable = record.allowBillable !== false;
        projectName = "";
      } else {
        state.categories = [...state.categories, record];
        fields.categoryIds = [...new Set([...fields.categoryIds, record.id])].sort();
        categoryName = "";
      }
      await persist();
      await refresh();
      if (currentOwner === owner) status("Created.");
    } catch (error) {
      if (currentOwner === owner) status(error.message);
    } finally {
      if (currentOwner === owner) {
        pending = false;
        onPending(false);
        render();
        if (state?.running && dirty() && !recovered) {
          clearTimeout(debounce);
          debounce = setTimeout(() => run("update"), 500);
        }
      }
    }
  }
  function closeDelete() {
    deleteVersion = null;
    el("delete-review").hidden = true;
  }
  el("task").addEventListener("input", () => {
    fields.taskName = el("task").value;
    changed();
  });
  el("project").addEventListener("change", () => {
    fields.projectId = el("project").value || null;
    fields.billable =
      !!fields.projectId &&
      state.projects.find((p) => p.id === fields.projectId)?.allowBillable !== false;
    changed();
  });
  el("billable").addEventListener("change", () => {
    fields.billable = el("billable").checked;
    changed();
  });
  el("entry").addEventListener("submit", (event) => {
    event.preventDefault();
    run(state?.running ? "update" : "start");
  });
  el("toggle").addEventListener("click", () => run(state?.running ? "stop" : "start"));
  el("pause").addEventListener("click", () => (state?.running ? run("pause") : discard()));
  el("restore").addEventListener("click", () => run(state?.running ? "update" : "start"));
  el("discard").addEventListener("click", discard);
  el("retry").addEventListener("click", retry);
  el("delete").addEventListener("click", () => {
    if (state?.running && available && !pending) {
      deleteVersion = state.running.version;
      el("delete-review").hidden = false;
    }
  });
  el("delete-cancel").addEventListener("click", closeDelete);
  el("delete-confirm").addEventListener("click", () => {
    if (deleteVersion === state?.running?.version) run("deleteRunning");
  });
  for (const kind of ["project", "category"]) {
    el(kind + "-name").addEventListener("input", () => {
      if (kind === "project") projectName = el("project-name").value;
      else categoryName = el("category-name").value;
      persist();
      render();
    });
    el(kind + "-name").addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        create(kind);
      }
    });
    el(kind + "-create").addEventListener("click", () => create(kind));
  }
  return {
    update,
    clear,
    setAvailable(value) {
      available = value;
      render();
    },
  };
}
