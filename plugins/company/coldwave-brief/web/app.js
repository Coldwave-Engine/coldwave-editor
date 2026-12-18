(() => {
  const lang = navigator.language.startsWith("zh") ? "zh" : "en";
  const t = window.briefText[lang];
  const root = document.querySelector("#app");
  let marker;
  let projectRoot;
  let incomingSeed;
  let revision = 0;
  let savedSnapshot = "";
  let saveChain = Promise.resolve();
  const state = {
    step: "idea",
    project: "",
    idea: "",
    busy: false,
    error: "",
    preview: null,
    ticket: null,
    repos: null,
    selected: new Set(),
    clarifications: [],
    askedStages: [],
    locked: false,
    answers: [],
    ready: false,
    authenticated: true,
    durableLock: false,
    seedId: null,
    verified: false,
    jiraLinked: null,
    saveError: "",
    setupOpen: false,
    authError: "",
    projects: null,
    choosingProject: false,
  };

  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  function button(text, action, primary = false) {
    const b = el("button", text, primary ? "primary" : "");
    b.type = "button";
    b.disabled = state.busy;
    b.onclick = action;
    return b;
  }
  function field(text, value, onInput, multiline = false) {
    const l = el("label", text);
    const input = el(multiline ? "textarea" : "input");
    input.value = value || "";
    input.required = true;
    input.disabled = state.busy;
    input.oninput = () => {
      onInput(input.value);
      persist();
    };
    l.append(input);
    return l;
  }
  function note(text) {
    return el("p", text, "hint");
  }
  function mark(value) {
    state.locked = value;
    try {
      if (value) sessionStorage.setItem(marker, "pending");
      else sessionStorage.removeItem(marker);
    } catch {
      /* In-memory lock remains authoritative for this view. */
    }
  }
  function reset() {
    Object.assign(state, {
      step: "idea",
      preview: null,
      ticket: null,
      repos: null,
      error: "",
      clarifications: [],
      askedStages: [],
      selected: new Set(),
      requiredJson: undefined,
      answers: [],
    });
    mark(false);
    render();
  }
  async function run(method, params, success, write = false) {
    if (state.busy || (write && state.locked)) return;
    if (!state.authenticated && !["authCheck", "settings", "projects", "preview", "refine"].includes(method)) {
      state.setupOpen = true;
      render(false);
      return;
    }
    const request = revision;
    clearTimeout(saveTimer);
    state.error = "";
    state.busy = true;
    render(false);
    try {
      await saveNow();
      if (request !== revision) return;
      if (write) mark(true);
      const result = await window.briefRequest(method, params);
      if (request !== revision) return;
      success(result);
      if (write) mark(false);
      await saveNow();
    } catch (error) {
      if (request !== revision) return;
      if (error?.code === "project_changed") {
        state.ready = false;
        state.error = t.changed;
      } else if (error?.code === "authentication") {
        state.authenticated = false;
        state.verified = false;
        state.jiraLinked = null;
        if (write) mark(false);
        state.authError = t.auth;
        state.setupOpen = true;
      } else if (error?.code === "not_connected") {
        if (write) mark(false);
        state.error = t.notConnected;
      } else if (error?.code !== "storage") {
        const uncertain = write && error?.uncertain !== false;
        if (write && !uncertain) mark(false);
        state.error = uncertain
          ? t.unknown
          : error?.code === "bridge_unavailable"
            ? t.bridge
            : ["transport", "network_error", "request_timeout"].includes(error?.code)
              ? t.network
              : t.error;
      }
    } finally {
      if (request === revision) {
        state.busy = false;
        render(false);
        document.querySelector("#announcement").textContent =
          state.saveError ||
          state.error ||
          state.authError ||
          (state.step === "done" ? t.sent : state.step === "ticket" ? t.created : "");
      }
    }
  }
  function preview(extra = {}) {
    if (!state.project.trim() || !state.idea.trim()) {
      state.error = t.invalid;
      render();
      return;
    }
    run(
      "preview",
      {
        projectKey: state.project.trim().toUpperCase(),
        context: state.idea.trim(),
        language: "en",
        questioning: "curious",
        ...(state.clarifications.length ? { clarifications: state.clarifications } : {}),
        ...(state.askedStages.length ? { askedStages: state.askedStages } : {}),
        ...extra,
      },
      (result) => {
        if (result?.kind === "draft" && result.draft?.title && result.draft?.description && result.issueType) {
          state.preview = result;
          state.step = "review";
        } else if (result?.kind === "questions" && Array.isArray(result.questions) && result.questions.length) {
          state.preview = result;
          state.answers = [];
          state.step = "questions";
        } else throw { code: "invalid_response" };
      },
    );
  }
  function create() {
    const p = state.preview,
      d = p.draft;
    if (!d.title.trim() || !d.description.trim()) {
      state.error = t.invalid;
      render();
      return;
    }
    let requiredFields = d.requiredFields;
    if (state.requiredJson !== undefined) {
      try {
        requiredFields = JSON.parse(state.requiredJson);
        if (!requiredFields || Array.isArray(requiredFields) || typeof requiredFields !== "object") throw Error();
      } catch {
        state.error = t.badJson;
        render();
        return;
      }
    }
    const ticket = {
      projectKey: p.projectKey,
      issueType: p.issueType,
      title: d.title.trim(),
      description: d.description.trim(),
      ...(d.priority ? { priority: d.priority } : {}),
      ...(requiredFields ? { requiredFields } : {}),
      ...(p.images ? { images: p.images } : {}),
      ...(d.screenshots ? { screenshots: d.screenshots } : {}),
    };
    run(
      "create",
      { confirmed: true, ticket },
      (result) => {
        if (!result?.key) throw Error();
        state.ticket = result;
        state.step = "ticket";
      },
      true,
    );
  }
  function loadRepos() {
    run("agentRepos", { issueKey: state.ticket.key }, (result) => {
      if (!Array.isArray(result?.repositories)) throw Error();
      state.repos = result.repositories;
      state.selected = new Set();
    });
  }
  function handoff(action) {
    if (!state.selected.size) return;
    run(
      "handoff",
      { confirmed: true, issueKey: state.ticket.key, action, repositories: [...state.selected] },
      () => {
        state.step = "done";
      },
      true,
    );
  }
  function ticketLink() {
    const row = el("p");
    row.append(el("strong", state.ticket.key));
    try {
      const url = new URL(state.ticket.url);
      if (url.protocol === "https:") {
        const a = el("a", t.ticket);
        a.href = url.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        row.append(" · ", a);
      }
    } catch {
      /* Invalid links remain plain ticket identifiers. */
    }
    return row;
  }
  let saveTimer;
  function snapshot() {
    const { step, project, idea, preview, ticket, repos, clarifications, askedStages, answers, requiredJson, seedId } =
      state;
    return {
      step,
      project,
      idea,
      preview,
      ticket,
      repos,
      clarifications,
      askedStages,
      answers,
      requiredJson,
      seedId,
      selected: [...state.selected],
    };
  }
  function saveNow() {
    if (!state.ready) return Promise.reject({ code: "project_changed", uncertain: false });
    const request = revision;
    const serialized = JSON.stringify(snapshot());
    const attempt = saveChain
      .catch(() => {})
      .then(async () => {
        if (request !== revision) throw { code: "project_changed", uncertain: false };
        if (serialized === savedSnapshot) return;
        const result = await window.briefRequest("saveState", { state: JSON.parse(serialized) });
        if (request !== revision) throw { code: "project_changed", uncertain: false };
        if (result?.saved !== true) throw { code: "storage", uncertain: false };
        savedSnapshot = serialized;
        state.saveError = "";
      })
      .catch((error) => {
        if (request === revision) {
          if (error?.code === "project_changed") {
            state.ready = false;
            state.error = t.changed;
          } else state.saveError = t.saveError;
          render(false);
        }
        throw error?.code === "project_changed" ? error : { code: "storage", uncertain: false };
      });
    saveChain = attempt;
    return attempt;
  }
  function persist() {
    if (!state.ready || state.busy) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void saveNow().catch(() => {});
    }, 200);
  }
  async function bootstrap() {
    const request = ++revision;
    clearTimeout(saveTimer);
    state.busy = true;
    state.ready = false;
    incomingSeed = null;
    render();
    try {
      const data = await window.briefRequest("init");
      if (request !== revision) return;
      savedSnapshot = "";
      saveChain = Promise.resolve();
      Object.assign(state, {
        step: "idea",
        project: "",
        idea: "",
        preview: null,
        ticket: null,
        repos: null,
        selected: new Set(),
        clarifications: [],
        askedStages: [],
        answers: [],
        requiredJson: undefined,
        locked: false,
        seedId: null,
        verified: false,
        jiraLinked: null,
        saveError: "",
        setupOpen: false,
        authError: "",
        projects: null,
        choosingProject: false,
      });
      projectRoot = data.root;
      state.error = "";
      marker = "brief-pending-write:" + String(data.root);
      try {
        state.locked = !!sessionStorage.getItem(marker);
      } catch {
        /* Durable host receipts below still prevent repeat writes. */
      }
      if (data.state && typeof data.state === "object") {
        for (const k of [
          "step",
          "project",
          "idea",
          "preview",
          "ticket",
          "repos",
          "clarifications",
          "askedStages",
          "answers",
          "requiredJson",
          "seedId",
        ])
          if (data.state[k] !== undefined) state[k] = data.state[k];
        state.selected = new Set(data.state.selected || []);
      }
      if (!["idea", "review", "questions", "ticket", "done"].includes(state.step)) state.step = "idea";
      if ((state.step === "review" || state.step === "questions") && !state.preview) state.step = "idea";
      if ((state.step === "ticket" || state.step === "done") && !state.ticket) state.step = "idea";
      if (data.seed?.text && data.seed.requestId !== state.seedId) {
        if (state.step === "idea" && !state.idea.trim()) {
          state.idea = data.seed.text;
          state.seedId = data.seed.requestId;
        } else incomingSeed = data.seed;
      }
      state.authenticated = data.authenticated !== false;
      state.durableLock = !!data.pendingWrites?.length;
      if (state.durableLock) mark(true);
      state.ready = true;
    } catch {
      if (request === revision) state.error = t.error;
    } finally {
      if (request === revision) {
        state.busy = false;
        render();
      }
    }
  }
  function connectionStatus() {
    return state.verified
      ? t.verified
      : state.authError
        ? t.needsConnection
        : state.authenticated
          ? t.configured
          : t.anonymous;
  }
  function showConnection() {
    state.setupOpen = !state.setupOpen;
    render(false);
  }
  function projectField() {
    const group = el("div", null, "project-field");
    const row = el("div", null, "project-row");
    const input = field(t.project, state.project, (value) => (state.project = value));
    input.querySelector("input").maxLength = 80;
    input.querySelector("input").placeholder = t.projectPlaceholder;
    const choose = button(t.chooseProject, () => {
      if (state.projects) {
        state.choosingProject = !state.choosingProject;
        render(false);
      } else
        run("projects", {}, (result) => {
          if (
            !Array.isArray(result?.projects) ||
            !result.projects.every((project) => typeof project.key === "string" && typeof project.name === "string")
          )
            throw Error();
          state.projects = result.projects;
          state.choosingProject = true;
        });
    });
    choose.setAttribute("aria-label", t.browseProjects);
    choose.setAttribute("aria-expanded", String(state.choosingProject));
    row.append(input, choose);
    group.append(row);
    if (state.choosingProject) {
      if (!state.projects.length) group.append(note(t.noProjects));
      else {
        const select = el("select");
        select.disabled = state.busy;
        select.setAttribute("aria-label", t.availableProjects);
        select.append(el("option", t.selectProject));
        select.firstChild.value = "";
        for (const project of state.projects) {
          const option = el("option", project.key + " · " + project.name);
          option.value = project.key;
          select.append(option);
        }
        select.value = state.project;
        select.onchange = () => {
          if (!select.value) return;
          state.project = select.value;
          state.choosingProject = false;
          render();
        };
        group.append(select);
      }
    }
    return group;
  }
  function render(save = true) {
    root.replaceChildren();
    root.setAttribute("aria-busy", String(state.busy));
    const header = el("header");
    const title =
      state.step === "idea"
        ? t.draftTicket
        : state.step === "questions"
          ? t.questions
          : state.step === "review"
            ? t.review
            : state.step === "done"
              ? t.sent
              : t.created;
    header.append(el("h1", title));
    const connectionButton = button("Brief", showConnection);
    connectionButton.className = "connection-toggle";
    connectionButton.dataset.status = state.authError ? "error" : state.verified ? "verified" : "draft";
    connectionButton.disabled ||= !state.ready || state.locked;
    connectionButton.title = connectionStatus();
    connectionButton.setAttribute("aria-label", t.connection);
    connectionButton.setAttribute("aria-expanded", String(state.setupOpen));
    connectionButton.setAttribute("aria-controls", "brief-connection");
    header.append(connectionButton);
    root.append(header);
    const body = el("section", null, "body");
    root.append(body);
    if (!state.ready) {
      body.append(note(state.busy ? t.busy : state.error || t.error));
      if (!state.busy) body.append(button(t.retry, bootstrap));
      return;
    }
    if (state.locked && !state.busy) {
      body.append(el("p", state.error || t.recovery, "error"));
      body.append(note(t.lockedHelp));
      return;
    }
    if (save) persist();
    if (state.saveError) {
      const error = el("p", state.saveError, "error");
      error.setAttribute("role", "alert");
      body.append(
        error,
        button(t.retrySave, () => {
          void saveNow()
            .then(() => render(false))
            .catch(() => {});
        }),
      );
    }
    if (state.setupOpen) {
      const connection = el("section", null, "connection");
      connection.id = "brief-connection";
      connection.setAttribute("aria-label", t.connectionDetails);
      const summary = el("div", null, "connection-summary");
      summary.append(el("h2", t.connectionDetails), note(connectionStatus()));
      connection.append(summary, note(t.connectionHint));
      if (state.authError) connection.append(el("p", state.authError, "error"));
      else connection.append(note(t.authSetup));
      const actions = el("div", null, "actions");
      actions.append(button(t.settings, () => run("settings", {}, () => {})));
      actions.append(
        button(t.checkConnection, () =>
          run("authCheck", {}, (result) => {
            if (result?.verified !== true) throw Error();
            state.verified = true;
            state.authenticated = true;
            state.authError = "";
            state.jiraLinked = result.jiraLinked ?? null;
          }),
        ),
      );
      connection.append(actions);
      if (state.jiraLinked === false) connection.append(note(t.jiraUnlinked));
      body.append(connection);
    }
    if (incomingSeed) {
      const banner = el("aside", null, "incoming");
      banner.setAttribute("aria-label", t.incomingTitle);
      const copy = el("div");
      copy.append(el("strong", t.incomingTitle), note(t.incoming));
      const use = button(t.useIncoming, () => {
        state.idea = incomingSeed.text;
        state.seedId = incomingSeed.requestId;
        incomingSeed = null;
        reset();
      });
      use.title = t.replaceIncoming;
      banner.append(copy, use);
      body.append(banner);
    }
    if (state.error) body.append(el("p", state.error, "error"));
    if (state.step === "idea") {
      const form = el("form");
      const idea = field(t.idea, state.idea, (value) => (state.idea = value), true);
      idea.querySelector("textarea").maxLength = 60000;
      idea.querySelector("textarea").placeholder = t.ideaHint;
      form.append(projectField(), idea);
      const footer = el("div", null, "form-footer");
      footer.append(
        button(state.busy ? t.busy : t.draft, () => preview(), true),
        note(t.readOnly),
      );
      form.append(footer);
      form.onsubmit = (event) => {
        event.preventDefault();
        preview();
      };
      body.append(form);
    } else if (state.step === "questions") {
      const answers = state.answers;
      for (const q of state.preview.questions) {
        const group = el("fieldset");
        group.append(el("legend", q.question));
        if (q.hint) group.append(note(q.hint));
        const f = field(
          t.other,
          answers[state.preview.questions.indexOf(q)] || "",
          (v) => (answers[state.preview.questions.indexOf(q)] = v),
        );
        f.querySelector("input").maxLength = 500;
        const options = el("div", null, "actions");
        for (const option of q.options || [])
          options.append(
            button(option.label, () => {
              f.querySelector("input").value = option.label;
              answers[state.preview.questions.indexOf(q)] = option.label;
              persist();
            }),
          );
        group.append(options, f);
        body.append(group);
      }
      body.append(
        button(
          state.busy ? t.busy : t.continue,
          () => {
            if (answers.filter((v) => v?.trim()).length !== state.preview.questions.length) {
              state.error = t.invalid;
              render();
              return;
            }
            state.clarifications = [
              ...state.clarifications.filter((c) => c.stage !== state.preview.stage),
              ...state.preview.questions.map((q, i) => ({
                question: q.question,
                answer: answers[i].trim(),
                stage: state.preview.stage,
              })),
            ];
            state.askedStages = [...new Set([...state.askedStages, state.preview.stage])];
            preview();
          },
          true,
        ),
      );
    } else if (state.step === "review") {
      const d = state.preview.draft;
      body.append(note(t.summary), el("p", `${t.issueType}: ${state.preview.issueType.name}`, "issue-type"));
      const title = field(t.title, d.title, (v) => (d.title = v));
      title.querySelector("input").maxLength = 300;
      body.append(
        title,
        field(t.description, d.description, (v) => (d.description = v), true),
      );
      if (d.requiredFields || Object.keys(state.preview.requiredFieldMeta || {}).length) {
        body.append(
          note(t.requiredHint),
          field(
            t.required,
            state.requiredJson ?? JSON.stringify(d.requiredFields || {}, null, 2),
            (v) => (state.requiredJson = v),
            true,
          ),
        );
      }
      const actions = el("div", null, "actions");
      const createButton = button(state.busy ? t.busy : t.create, create, true);
      createButton.disabled ||= !state.authenticated;
      actions.append(createButton, button(t.newDraft, reset));
      body.append(actions);
      if (!state.authenticated) body.append(note(t.connectToCreate));
    } else {
      body.append(ticketLink());
      if (state.step === "done") {
        body.append(button(t.newDraft, reset));
        return;
      }
      body.append(el("h2", t.repos), note(t.reposHint));
      if (state.repos === null) {
        const load = button(state.busy ? t.busy : t.loadRepos, loadRepos);
        load.disabled ||= !state.authenticated;
        body.append(load);
        if (!state.authenticated) body.append(note(t.connectToAgent));
        return;
      }
      if (!state.repos.length) body.append(note(t.noRepos));
      for (const repo of state.repos) {
        const label = el("label", null, "check"),
          check = el("input");
        check.type = "checkbox";
        check.checked = state.selected.has(repo);
        check.disabled = state.busy;
        check.onchange = () => {
          if (check.checked) state.selected.add(repo);
          else state.selected.delete(repo);
          for (const b of body.querySelectorAll("[data-handoff]"))
            b.disabled = !state.selected.size || state.busy || !state.authenticated || state.jiraLinked === false;
          persist();
        };
        label.append(check, el("span", repo));
        body.append(label);
      }
      const actions = el("div", null, "actions");
      for (const [action, label] of [
        ["Plan", t.plan],
        ["Start", t.start],
      ]) {
        const b = button(label, () => handoff(action), action === "Plan");
        b.dataset.handoff = "true";
        b.disabled = !state.selected.size || state.busy || !state.authenticated || state.jiraLinked === false;
        actions.append(b);
      }
      body.append(actions);
    }
  }
  window.addEventListener("brief-seed", (event) => {
    if (event.detail.root !== projectRoot) {
      revision++;
      clearTimeout(saveTimer);
      state.busy = false;
      state.ready = false;
      state.error = t.changed;
      render();
      return;
    }
    incomingSeed = event.detail.seed;
    render();
  });
  window.addEventListener("brief-auth-changed", () => {
    if (!state.busy && state.ready) {
      void window
        .briefRequest("init")
        .then((data) => {
          if (!state.ready || state.busy) return;
          state.authenticated = data.authenticated !== false;
          if (!state.authenticated) {
            state.verified = false;
            state.jiraLinked = null;
          }
          render(false);
        })
        .catch(() => {});
    }
  });
  bootstrap();
})();
