import { validDraft } from "./drafts.js";

const empty = () => ({ projectId: null, taskName: "", categoryIds: [], billable: false });
const fieldsOf = (entry) =>
  entry
    ? {
        projectId: entry.projectId,
        taskName: entry.taskName,
        categoryIds: entry.categoryIds,
        billable: entry.billable,
      }
    : empty();
const snapshot = (fields) => JSON.stringify(fields);

/** One popup owner; server revisions stay authoritative and drafts never replay commands. */
export function createInlineTracker({ request, refresh, onPending }) {
  const el = (id) => document.getElementById("inline-" + id);
  let state = null,
    fields = empty(),
    saved = snapshot(fields);
  let pending = false,
    available = false,
    canEditDescription = false,
    recovered = false,
    retryKind = null,
    owner = 0;
  let overlay,
    debounce,
    clock,
    draftWrites = Promise.resolve();
  let deleteVersion = null,
    lastRead = 0;
  const status = (text) => {
    el("status").textContent = text;
  };
  const active = () => (overlay === undefined ? state?.running : overlay);
  function complete() {
    return fields.taskName.trim() && state.projects.some((p) => p.id === fields.projectId);
  }
  function dirty() {
    return snapshot(fields) !== saved;
  }
  function record(kind = null) {
    return {
      version: 1,
      fields: structuredClone(fields),
      entryId: state?.running?.id ?? null,
      baseVersion: state?.running?.version ?? null,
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
        status("Local recovery is unavailable. Unsynced edits may be lost if you close this popup.");
    });
  }
  const star = el("star");
  let shortcutView, startingShortcut;
  function showStar(button, selected, name) {
    button.setAttribute("aria-pressed", String(selected));
    button.title = selected ? "Remove from favorites" : "Add to favorites";
    button.setAttribute("aria-label", button.title + " · " + name);
    button.disabled = pending || !available;
  }
  function renderShortcuts() {
    const quick = state.quickStarts;
    star.hidden = !quick || !complete();
    el("shortcuts").hidden = !quick;
    if (!quick) return;
    const current = active() && snapshot(fieldsOf(active()));
    const disabled = pending || !available;
    const blockStart = disabled || (!!state.running && dirty());
    if (shortcutView?.data === quick && shortcutView.favorites === quick.favorites &&
        shortcutView.startingShortcut === startingShortcut &&
        shortcutView.current === current && shortcutView.disabled === disabled && shortcutView.blockStart === blockStart) {
      showStar(star, shortcutView.keys.has(snapshot(fields)), fields.taskName);
      return;
    }
    const keys = new Set(quick.favorites.map(snapshot));
    shortcutView = { data: quick, favorites: quick.favorites, keys, current, startingShortcut, disabled, blockStart };
    showStar(star, keys.has(snapshot(fields)), fields.taskName);
    function row(item, recent) {
      const project = state.projects.find(p => p.id === item.projectId);
      const tag = state.categories.find(c => c.id === item.categoryIds[0]);
      if (!project || (item.categoryIds.length && !tag) || (item.billable && project.allowBillable === false)) return [];
      const node = el("shortcut").content.firstElementChild.cloneNode(true);
      const pin = node.querySelector(".star");
      pin.append(star.firstElementChild.cloneNode(true));
      showStar(pin, !recent, item.taskName);
      pin.addEventListener("click", () => setFavorite(item, recent));
      const start = node.querySelector(".track-again");
      const key = snapshot(item);
      const starting = key === startingShortcut;
      const running = !starting && key === current;
      const detail = [recent && "Last tracked", project.name, tag?.name, item.billable && "Billable"].filter(Boolean).join(" · ");
      start.querySelector("strong").textContent = item.taskName;
      start.querySelector("small").textContent = detail;
      start.title = [running ? "Running" : "Track again", item.taskName, detail].join(" · ");
      start.setAttribute("aria-label", start.title);
      start.disabled = blockStart || running;
      if (starting) start.setAttribute("aria-busy", "true");
      if (running) {
        start.classList.add("running");
        start.querySelector(".shortcut-play").replaceWith("Running");
      }
      start.addEventListener("click", () => run("start", item));
      return [node];
    }
    const { last, favorites } = quick;
    el("last").replaceChildren(...(last && !keys.has(snapshot(last)) ? row(last, true) : []));
    el("favorites").replaceChildren(...favorites.flatMap(item => row(item, false)));
    el("shortcuts").hidden = !el("last").childElementCount && !el("favorites").childElementCount;
  }
  async function setFavorite(item, favorite) {
    if (!state?.quickStarts || pending || !available) return;
    const currentOwner = owner;
    const previous = state.quickStarts.favorites;
    state.quickStarts.favorites = favorite ? [fieldsOf(item), ...previous] :
      previous.filter(row => snapshot(row) !== snapshot(item));
    pending = true;
    onPending(true);
    render();
    try {
      await request({ type: "setFavorite", endpoint: state.endpoint, actorId: state.actorId, ...item, favorite });
      // The server applies the explicit favorite state. Normal polling picks up other devices.
      if (owner === currentOwner) status("");
    } catch (error) {
      if (currentOwner !== owner) return;
      state.quickStarts.favorites = previous;
      status(error.message);
    } finally {
      if (owner === currentOwner) {
        pending = false;
        onPending(false);
        render();
        scheduleUpdate();
      }
    }
  }
  star.addEventListener("click", () => setFavorite(fields, star.getAttribute("aria-pressed") !== "true"));

  function render() {
    if (!state) return;
    const running = active();
    if (el("task").value !== fields.taskName) el("task").value = fields.taskName;
    const project = state.projects.find((p) => p.id === fields.projectId);
    el("project").textContent = project?.name ?? (fields.projectId ? "Unavailable project" : "Choose a project");
    el("billable").checked = fields.billable;
    el("billing").hidden = !fields.billable && (!project || project.allowBillable === false);
    const editable =
      !state.running ||
      state.running.projectId === null ||
      state.projects.some((p) => p.id === state.running.projectId);
    el("task").disabled = !canEditDescription || !editable;
    el("project").disabled = pending || !available || !editable;
    el("billable").disabled =
      pending ||
      !available ||
      !editable ||
      !project ||
      (project.allowBillable === false && !fields.billable);
    const category = el("category");
    const selected = fields.categoryIds[0];
    category.textContent = state.categories.find((c) => c.id === selected)?.name ??
      (selected ? "Unavailable tag" : "No tag");
    category.disabled = pending || !available || !editable;
    el("categories").hidden = !selected && !state.categories.length && !state.canCreateCategory;
    if (picker.open) {
      if (!available || !editable || (!pickingProject && el("categories").hidden)) picker.close();
      else renderResults();
    }
    el("heading").textContent = running ? "Running timer" : "Timer";
    const toggle = el("toggle");
    toggle.dataset.running = String(!!running);
    toggle.title = running ? "Stop timer" : "Start timer";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.disabled = pending || !available || (!!running && !complete());
    el("delete").hidden = !state.running || !state.canDeleteRunning;
    el("delete").disabled = pending || !available;
    el("discard").hidden = !recovered;
    el("discard").disabled = pending || !available;
    el("retry").disabled = pending || !available;
    el("retry").hidden = !retryKind;
    renderShortcuts();
    el("workspace").setAttribute("aria-busy", String(pending));
    tick();
  }
  function tick() {
    const running = active();
    if (state && available && !pending && Date.now() - lastRead > 15000) {
      lastRead = Date.now();
      refresh();
    }
    const elapsed = running ? Math.max(0, Date.now() - running.start) : 0;
    // Tick on the entry's second boundaries, regardless of when the popup opened.
    clearTimeout(clock);
    clock = setTimeout(tick, 1000 - (elapsed % 1000));
    const seconds = Math.floor(elapsed / 1000);
    el("clock").textContent = [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
  }
  function scheduleUpdate() {
    clearTimeout(debounce);
    if (state?.running && !pending && !recovered && available && dirty() && !el("task").disabled)
      debounce = setTimeout(() => run("update"), 500);
  }
  function resumeEditing() {
    if (!recovered) return;
    saved = snapshot(fieldsOf(state.running));
    recovered = false;
    retryKind = null;
    status("");
  }
  function changed() {
    resumeEditing();
    persist();
    render();
    scheduleUpdate();
    if (!state?.running) status("");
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
        status("The timer changed elsewhere. Edit to resume autosave or discard the draft.");
      }
      state = next;
      if (!pending && !dirty() && !recovered) {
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
        if (stored.pendingAction || snapshot(stored.fields) !== saved) {
          fields = stored.fields;
          recovered = true;
        }
      }
    }
    const site = el("open-site");
    const host = new URL(next.endpoint).host;
    site.textContent = next.workspaceUrl ? `Open timesheet on ${host}` : `Connected to ${host}`;
    if (next.workspaceUrl) site.href = next.workspaceUrl;
    else site.removeAttribute("href");
    if (deleteVersion !== null && state.running?.version !== deleteVersion) closeDelete();
    render();
  }
  function clear() {
    owner++;
    clearTimeout(debounce);
    clearTimeout(clock);
    el("open-site").removeAttribute("href");
    el("open-site").textContent = "";
    const wasPending = pending;
    state = null;
    overlay = undefined;
    fields = empty();
    saved = snapshot(fields);
    recovered = false;
    retryKind = null;
    pending = false;
    available = false;
    canEditDescription = false;
    el("toggle").removeAttribute("aria-busy");
    el("task").value = "";
    shortcutView = undefined;
    startingShortcut = undefined;
    star.hidden = true;
    star.removeAttribute("aria-label");
    el("shortcuts").hidden = true;
    el("last").replaceChildren();
    el("favorites").replaceChildren();
    picker.close();
    results.replaceChildren();
    search.value = "";
    el("project").textContent = "Choose a project";
    el("category").textContent = "No tag";
    el("status").textContent = "";
    closeDelete();
    if (wasPending) onPending(false);
  }
  async function run(kind, shortcut) {
    if (!shortcut && state && kind !== "deleteRunning" && !complete()) {
      if (kind === "start") el("task").focus();
      return;
    }
    if (!state || pending || !available || (kind === "update" && (!state.running || !dirty())))
      return;
    const previous = fields;
    if (shortcut) fields = fieldsOf(shortcut);
    const currentOwner = owner,
      before = state.running,
      submitted = structuredClone(fields),
      serialized = snapshot(submitted);
    clearTimeout(debounce);
    pending = true;
    startingShortcut = shortcut && serialized;
    retryKind = null;
    onPending(true);
    closeDelete();
    overlay =
      kind === "start"
        ? { ...submitted, id: "pending", start: Date.now(), version: "pending" }
        : kind === "update"
          ? { ...before, ...submitted }
          : null;
    render();
    status("");
    if (!shortcut && kind !== "deleteRunning") {
      el("toggle").setAttribute("aria-busy", "true");
      await persist(kind);
    }
    if (currentOwner !== owner) return;
    try {
      const message = {
        type: kind,
        endpoint: state.endpoint,
        actorId: state.actorId,
        expected: before?.version ?? null,
      };
      if (kind !== "deleteRunning") Object.assign(message, submitted);
      await request(message);
      if (currentOwner !== owner) return;
      saved = serialized;
      recovered = false;
      if (kind === "stop" || kind === "deleteRunning") {
        if (snapshot(fields) === serialized) {
          fields = empty();
          saved = snapshot(fields);
        }
      }
      await persist(null, !dirty());
      await refresh();
      if (currentOwner !== owner) return;
      status("");
    } catch (error) {
      if (currentOwner !== owner) return;
      overlay = undefined;
      if (shortcut && snapshot(fields) === serialized) {
        fields = previous;
        await refresh();
        if (currentOwner !== owner) return;
        if (before?.version !== state.running?.version) {
          if (dirty()) recovered = true;
          else {
            fields = fieldsOf(state.running);
            saved = snapshot(fields);
          }
        }
        status(error.message);
        return;
      }
      recovered = true;
      retryKind = kind;
      await persist();
      await refresh();
      if (currentOwner !== owner) return;
      status(error.message);
    } finally {
      if (currentOwner === owner) {
        el("toggle").removeAttribute("aria-busy");
        startingShortcut = undefined;
        pending = false;
        onPending(false);
        render();
        scheduleUpdate();
      }
    }
  }
  async function retry() {
    const kind = retryKind;
    if (!kind || pending) return;
    await refresh();
    if (!state || !available) return;
    if (["stop", "deleteRunning"].includes(kind) && !state.running) {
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
    recovered = false;
    retryKind = null;
    persist(null, true);
    render();
    status("");
  }
  async function create(kind, name) {
    if (!state || el(kind).disabled || !name) return;
    pending = true;
    onPending(true);
    const currentOwner = owner;
    render();
    status("");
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
      } else {
        state.categories = [...state.categories, record];
        fields.categoryIds = [record.id];
      }
      resumeEditing();
      await persist();
      await refresh();
    } catch (error) {
      if (currentOwner === owner) {
        status(error.message);
      }
    } finally {
      if (currentOwner === owner) {
        pending = false;
        onPending(false);
        render();
        scheduleUpdate();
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
  const picker = el("picker");
  const search = el("search");
  const results = el("results");
  let pickingProject;
  function renderResults() {
    const searchName = search.value.trim();
    const query = searchName.toLowerCase();
    const options = pickingProject ? state.projects : [{ id: null, name: "No tag" }, ...state.categories];
    const selected = pickingProject ? fields.projectId : fields.categoryIds[0] ?? null;
    const matches = options.filter(({ name }) => name.toLowerCase().includes(query));
    const focused = results.querySelector(":focus")?.value;
    results.replaceChildren(...matches.map((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.value = option.id ?? "";
      button.textContent = option.name;
      button.disabled = pending;
      button.setAttribute("aria-pressed", String(selected === option.id));
      button.addEventListener("click", () => {
        picker.close();
        if (selected === option.id) return;
        if (pickingProject) {
          fields.projectId = option.id;
          fields.billable = option.allowBillable !== false;
        } else {
          fields.categoryIds = option.id ? [option.id] : [];
        }
        changed();
      });
      return button;
    }));
    const canCreate = pickingProject ? state.canCreateProject : state.canCreateCategory;
    if (canCreate && query && !matches.some(({ name }) => name.trim().toLowerCase() === query)) {
      const button = document.createElement("button");
      button.type = "button";
      button.value = "create";
      button.textContent = `+ Create “${searchName}”`;
      button.disabled = pending;
      button.addEventListener("click", () => {
        picker.close();
        create(pickingProject ? "project" : "category", searchName);
      });
      results.append(button);
    }
    el("empty").hidden = results.childElementCount > 0;
    if (focused !== undefined) {
      const previous = Array.from(results.children).find((button) => button.value === focused);
      (previous && !previous.disabled ? previous : search).focus();
    }
  }
  function openPicker(kind) {
    pickingProject = kind === "project";
    el("picker-title").textContent = pickingProject ? "Choose a project" : "Choose a tag";
    search.placeholder = pickingProject ? "Search projects" : "Search tags";
    search.setAttribute("aria-label", search.placeholder);
    search.value = "";
    renderResults();
    picker.showModal();
    results.scrollTop = 0;
  }
  el("project").addEventListener("click", () => openPicker("project"));
  el("category").addEventListener("click", () => openPicker("category"));
  el("picker-close").addEventListener("click", () => picker.close());
  search.addEventListener("input", () => {
    renderResults();
    results.scrollTop = 0;
  });
  picker.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const target = event.target;
    if (target === search && event.key === "Enter") {
      event.preventDefault();
      results.firstElementChild?.click();
    } else if (event.key === "ArrowDown" && (target === search || results.contains(target))) {
      event.preventDefault();
      (target === search ? results.firstElementChild : target.nextElementSibling)?.focus();
    } else if (event.key === "ArrowUp" && results.contains(target)) {
      event.preventDefault();
      (target.previousElementSibling ?? search).focus();
    }
  });
  el("billable").addEventListener("change", () => {
    fields.billable = el("billable").checked;
    changed();
  });
  el("entry").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state?.running) run("start");
  });
  el("toggle").addEventListener("click", () => run(state?.running ? "stop" : "start"));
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
  return {
    update,
    clear,
    setAvailability(verified, loading) {
      const wasAvailable = available;
      available = verified && !loading;
      // Disabling a focused input during a background read drops its caret.
      canEditDescription = available || (loading && canEditDescription);
      render();
      if (available && !wasAvailable) scheduleUpdate();
    },
  };
}
