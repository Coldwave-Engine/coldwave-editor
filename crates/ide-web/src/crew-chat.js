(function (origin, initialTaskChatEnabled) {
  if (location.origin !== origin || window.top !== window || window.__coldwaveCrewChat) return;
  const fetch = window.fetch.bind(window),
    Source = window.EventSource;
  const generation = crypto.randomUUID(),
    pending = new Map(),
    streams = new Map(),
    taskSelections = [],
    createdTasks = new Set();
  const encoder = new TextEncoder();
  let closed = false,
    selected = null,
    taskChatEnabled = initialTaskChatEnabled === true;
  const id = (value) =>
    typeof value === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(value) && value !== "." && value !== "..";
  const avatarPath = (value) => {
    if (typeof value !== "string" || !value.startsWith("/crew-avatars/") || !value.endsWith(".png")) return false;
    const stem = value.slice("/crew-avatars/".length, -".png".length);
    if (stem.length <= 9 || stem.at(-9) !== "-") return false;
    return id(stem.slice(0, -9)) && /^[a-fA-F0-9]{8}$/.test(stem.slice(-8));
  };
  const size = (value) => encoder.encode(value).length;
  const fail = (status, code) => {
    throw { status, code };
  };
  const pick = (value, keys) =>
    Object.fromEntries(keys.filter((key) => value?.[key] !== undefined).map((key) => [key, value[key]]));
  const memberKeys = [
    "id",
    "name",
    "handle",
    "title",
    "team",
    "team_display_name",
    "supervisor",
    "avatar_url",
    "can_message",
    "archived",
    "state",
    "status",
    "shift_task_id",
  ];
  const taskKeys = [
    "id",
    "title",
    "state",
    "state_detail",
    "status",
    "created_at",
    "updated_at",
    "finished_at",
    "member_id",
    "result_ready",
    "prompt",
    "kind",
    "model",
    "effort",
    "device_id",
    "merged_at",
  ];
  const taskCapabilities = (value) => {
    const task = value.task;
    const owner = value.is_owner === true && typeof task?.device_id === "string" && !!task.device_id;
    const active = ["QUEUED", "DISPATCHED", "PREPARING", "RUNNING", "AWAITING_USER", "DELIVERING"].includes(
      task?.state,
    );
    const openMR =
      Array.isArray(task?.mrs) && task.mrs.length
        ? task.mrs.some((mr) => mr.state === "opened")
        : !!task?.mr_url && !task.merged_at;
    const legacyFollowup = task?.state === "DONE" && !task.output && !task.merged_at && openMR;
    return {
      can_message: owner && (active || legacyFollowup),
      can_answer: owner && active,
      // Retention is checked by the server when refinement is submitted.
      can_refine:
        owner &&
        task.state === "DONE" &&
        task.kind !== "crew" &&
        task.output?.mode === "result" &&
        task.output.channel !== "action" &&
        task.result_ready === true &&
        task.completion_reason === "result_submitted" &&
        !!task.result &&
        task.result.revision === task.output.revision &&
        !!task.finished_at,
    };
  };
  const answersValid = (answers) =>
    Array.isArray(answers) &&
    answers.length <= 32 &&
    answers.every(
      (row) =>
        Array.isArray(row) &&
        row.length <= 32 &&
        row.every((answer) => typeof answer === "string" && size(answer) <= 4000),
    ) &&
    answers.reduce((total, row) => total + row.reduce((n, answer) => n + size(answer), 0), 0) <= 16000;
  const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
  const shortText = (value, limit) =>
    typeof value === "string" && size(value) <= limit && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
  const draftKeys = [
    "team",
    "prompt",
    "projectIds",
    "mode",
    "source",
    "model",
    "effort",
    "deviceId",
    "autoMr",
    "autoFix",
    "targetBranch",
  ];
  function validDraft(value, creating) {
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.keys(value).some((key) => !draftKeys.includes(key)) ||
      !shortText(value.team, 256) ||
      (creating && !value.team.trim()) ||
      typeof value.prompt !== "string" ||
      size(value.prompt) > 16000 ||
      value.prompt.includes("\0") ||
      !Array.isArray(value.projectIds) ||
      value.projectIds.length > 32 ||
      !value.projectIds.every(positiveId) ||
      new Set(value.projectIds).size !== value.projectIds.length ||
      !["work", "plan"].includes(value.mode) ||
      (value.model != null && !shortText(value.model, 256)) ||
      (value.effort != null && !["low", "medium", "high"].includes(value.effort)) ||
      (value.deviceId != null && value.deviceId !== "" && !id(value.deviceId)) ||
      (value.autoMr != null && typeof value.autoMr !== "boolean") ||
      (value.autoFix != null && typeof value.autoFix !== "boolean") ||
      (value.targetBranch != null && !shortText(value.targetBranch, 256))
    )
      return false;
    const source = value.source;
    if (source == null) return !creating || !!value.prompt.trim();
    if (typeof source !== "object" || Array.isArray(source)) return false;
    const keys = { describe: ["kind"], gitlab: ["kind", "issueIid"], jira: ["kind", "jiraKey"], mr: ["kind", "mrUrl"] }[
      source.kind
    ];
    if (!Array.isArray(keys) || Object.keys(source).some((key) => !keys.includes(key))) return false;
    if (source.kind === "describe") return !creating || !!value.prompt.trim();
    if (source.kind === "gitlab") return positiveId(source.issueIid) && value.projectIds.length > 0;
    if (source.kind === "jira")
      return (
        typeof source.jiraKey === "string" &&
        source.jiraKey.length <= 128 &&
        /^[A-Z0-9_]+-[0-9]+$/.test(source.jiraKey) &&
        value.projectIds.length > 0
      );
    return shortText(source.mrUrl, 2048) && !!source.mrUrl.trim() && value.mode === "work";
  }
  async function taskOptions(team, projectId, signal) {
    if ((team != null && !shortText(team, 256)) || (projectId != null && !positiveId(projectId)))
      fail(400, "invalid_request");
    const [teamRows, modelRows, deviceRows] = await Promise.all([
      json("/api/teams", signal),
      json("/api/models", signal),
      json("/api/devices", signal),
    ]);
    if (
      ![teamRows, modelRows, deviceRows].every((rows) => Array.isArray(rows) && rows.length <= 500) ||
      teamRows.some((row) => !shortText(row?.name, 256) || !row.name.trim()) ||
      modelRows.some((row) => !shortText(row?.id, 256) || !row.id.trim()) ||
      deviceRows.some((row) => !id(row?.id))
    )
      fail(0, "invalid_response");
    const teams = teamRows
      .filter((row) => row.member === true)
      .map((row) => pick(row, ["name", "display_name", "member"]));
    const selectedTeam = team || teams[0]?.name || "";
    if (selectedTeam && !teams.some((row) => row.name === selectedTeam)) fail(403, "authorization_changed");
    let repositories = [],
      defaults = {};
    if (selectedTeam) {
      const path = encodeURIComponent(selectedTeam);
      const repos = await json(`/api/teams/${path}/repos`, signal);
      if (!Array.isArray(repos) || repos.length > 5000 || repos.some((repo) => !positiveId(repo?.id)))
        fail(0, "invalid_response");
      repositories = repos.map((repo) => pick(repo, ["id", "path", "name", "default_branch"]));
      // Imported sources may reference repositories outside the cached team inventory.
      const knownProject = projectId && repos.some((repo) => repo.id === projectId);
      const resolved = await json(
        `/api/resolved?team=${path}${knownProject ? `&project_id=${projectId}` : ""}`,
        signal,
      );
      defaults = pick(resolved?.settings, ["auto_mr", "auto_fix", "default_model", "default_effort", "model_routing"]);
    }
    return {
      team: selectedTeam,
      teams,
      repositories,
      defaults,
      models: modelRows.map((model) => pick(model, ["id", "name", "provider", "unavailable", "until"])),
      devices: deviceRows.map((device) =>
        pick(device, ["id", "name", "online", "capacity", "running", "task_outputs"]),
      ),
    };
  }
  function taskBody(input) {
    const source = input.source || { kind: "describe" };
    const body = {
      team: input.team,
      prompt: input.prompt.trim(),
      kind: input.mode === "plan" ? "plan" : source.kind === "describe" ? "custom" : "coding",
      project_ids: input.projectIds,
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
      ...(input.deviceId ? { device_id: input.deviceId } : {}),
      ...(typeof input.autoMr === "boolean" ? { auto_mr: input.autoMr } : {}),
      ...(typeof input.autoFix === "boolean" ? { auto_fix: input.autoFix } : {}),
      ...(input.projectIds.length && input.targetBranch?.trim() ? { target_branch: input.targetBranch.trim() } : {}),
    };
    if (source.kind === "gitlab") body.issue_iid = source.issueIid;
    if (source.kind === "jira") body.jira_key = source.jiraKey;
    if (source.kind === "mr") {
      body.kind = "adopt";
      body.mr_url = source.mrUrl;
      delete body.project_ids;
      delete body.target_branch;
      delete body.auto_mr;
    }
    return body;
  }
  const eventKeys = [
    "kind",
    "text",
    "status",
    "part_id",
    "msg_id",
    "parent",
    "role",
    "delta",
    "at",
    "tool",
    "ask",
    "meta",
  ];
  const closeSource = (stream) => {
    if (stream && !stream.ended) {
      stream.ended = true;
      stream.source.close();
    }
  };
  const stop = (subscription) => {
    closeSource(streams.get(subscription));
    streams.delete(subscription);
  };
  const reset = () => {
    for (const subscription of streams.keys()) stop(subscription);
    taskSelections.length = 0;
    createdTasks.clear();
    taskChatEnabled = false;
    capabilities();
  };
  function check(signal) {
    if (closed || signal.aborted) fail(0, "cancelled");
    if (location.origin !== origin) fail(401, "authorization_changed");
  }
  async function json(path, signal, body) {
    check(signal);
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Crew": "1" },
      signal,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) reset();
      fail(
        response.status,
        response.status === 401 || response.status === 403 ? "authorization_changed" : "request_failed",
      );
    }
    if (!response.body) fail(0, "invalid_response");
    const reader = response.body.getReader(),
      chunks = [];
    let bytes = 0;
    try {
      while (true) {
        const part = await reader.read();
        check(signal);
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 750000) fail(0, "response_too_large");
        chunks.push(part.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const buffer = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      buffer.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
    } catch {
      fail(0, "invalid_response");
    }
  }
  let inflightMe = null;
  async function account(expected, signal) {
    check(signal);
    if (!inflightMe) {
      inflightMe = fetch("/api/me", {
        method: "GET",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Crew": "1" },
      })
        .then(async (response) => {
          if (!response.ok) return { ok: false, status: response.status, body: null };
          if (!response.body) return { ok: true, status: response.status, body: null };
          const reader = response.body.getReader(),
            chunks = [];
          let bytes = 0;
          try {
            while (true) {
              const part = await reader.read();
              if (part.done) break;
              bytes += part.value.byteLength;
              if (bytes > 750000) return { ok: true, status: response.status, tooLarge: true };
              chunks.push(part.value);
            }
          } finally {
            await reader.cancel().catch(() => {});
          }
          const buffer = new Uint8Array(bytes);
          let offset = 0;
          for (const chunk of chunks) {
            buffer.set(chunk, offset);
            offset += chunk.byteLength;
          }
          try {
            return {
              ok: true,
              status: response.status,
              body: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer)),
            };
          } catch {
            return { ok: true, status: response.status, invalid: true };
          }
        })
        .finally(() => {
          inflightMe = null;
        });
    }
    const result = await Promise.race([
      inflightMe,
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("cancelled"), { status: 0 })), {
          once: true,
        });
      }),
    ]);
    check(signal);
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) reset();
      fail(result.status, result.status === 401 || result.status === 403 ? "authorization_changed" : "request_failed");
    }
    if (result.tooLarge) fail(0, "response_too_large");
    if (result.invalid || !result.body) fail(0, "invalid_response");
    const me = result.body;
    if (typeof me?.username !== "string" || !me.username.trim() || me.username !== expected) {
      reset();
      fail(401, "authorization_changed");
    }
    check(signal);
  }
  async function member(memberId, signal) {
    if (!id(memberId)) fail(400, "invalid_request");
    const value = await json(`/api/crew/${memberId}`, signal);
    if (value?.id !== memberId) fail(403, "authorization_changed");
    return value;
  }
  const sailorPalettes = [
    { band: "#1d3557", bg: "#e6eef9" },
    { band: "#1f6f78", bg: "#e3f1f2" },
    { band: "#b23a48", bg: "#f8e9eb" },
    { band: "#5c3d8f", bg: "#efe9f8" },
    { band: "#2f6b45", bg: "#e5f2e9" },
    { band: "#94621a", bg: "#f7eedd" },
  ];
  function sailorSvg(seed) {
    let h = 0;
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const p = sailorPalettes[h % sailorPalettes.length];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="${p.bg}"/><path fill="${p.band}" d="M8.5 66c1.6-11 11-18 23.5-18s21.9 7 23.5 18z"/><path fill="none" stroke="#ffffff" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.3" d="M21.5 50.5 32 60l10.5-9.5"/><path fill="none" stroke="#ffffff" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.4" opacity="0.85" d="M25.6 49.8 32 55.6l6.4-5.8"/><path fill="#e9bf9f" d="M27 43.5h10v5.5a5 5 0 0 1-10 0z"/><circle fill="#f7d6bb" cx="19.3" cy="34.5" r="2.7"/><circle fill="#f7d6bb" cx="44.7" cy="34.5" r="2.7"/><circle fill="#f7d6bb" cx="32" cy="33.5" r="13"/><g transform="rotate(-7 32 22)"><path fill="#ffffff" stroke="#cfd6e2" stroke-width="1" d="M19.4 26c0-7.6 5.6-12.8 12.6-12.8S44.6 18.4 44.6 26z"/><path fill="${p.band}" d="M19.5 22.6h25v3.3h-25z"/><rect fill="#ffffff" stroke="#cfd6e2" stroke-width="1" x="16.2" y="24.9" width="31.6" height="5.2" rx="2.6"/><g fill="none" stroke="${p.band}" stroke-width="1.25" stroke-linecap="round"><circle cx="32" cy="15.9" r="1.05"/><path d="M32 17v4.1M30.3 18.3h3.4M29.7 19.7c.4 1.2 1.3 1.8 2.3 1.8s1.9-.6 2.3-1.8"/></g></g><circle fill="#2a2622" cx="27.3" cy="35" r="1.65"/><circle fill="#2a2622" cx="36.7" cy="35" r="1.65"/><circle fill="#ffffff" cx="27.8" cy="34.5" r="0.5"/><circle fill="#ffffff" cx="37.2" cy="34.5" r="0.5"/><circle fill="#f08f7a" opacity="0.5" cx="24.4" cy="38.9" r="2.1"/><circle fill="#f08f7a" opacity="0.5" cx="39.6" cy="38.9" r="2.1"/><path fill="none" stroke="#2a2622" stroke-width="1.6" stroke-linecap="round" d="M28.6 39.6c1.9 1.8 4.9 1.8 6.8 0"/></svg>`;
  }
  async function rasterizeToPngDataUrl(src) {
    if (typeof Image !== "function" || typeof document?.createElement !== "function") return null;
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 64, 64);
    const out = canvas.toDataURL("image/png");
    return out.startsWith("data:image/png;base64,") && out.length <= 350000 ? out : null;
  }
  async function memberAvatar(memberId, path, signal) {
    if (!id(memberId) || (path !== undefined && path !== null && path !== "" && !avatarPath(path)))
      fail(400, "invalid_request");
    if (path && avatarPath(path)) {
      const response = await fetch(path, {
        method: "GET",
        credentials: "same-origin",
        redirect: "error",
        cache: "force-cache",
        signal,
      });
      check(signal);
      if (response.status === 401 || response.status === 403) {
        reset();
        fail(response.status, "authorization_changed");
      }
      if (response.ok && response.body) {
        const reader = response.body.getReader(),
          chunks = [];
        let bytes = 0;
        try {
          while (true) {
            const part = await reader.read();
            check(signal);
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > 1050000) break;
            chunks.push(part.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        if (bytes >= 24 && bytes <= 1050000) {
          const buffer = new Uint8Array(bytes);
          let offset = 0;
          for (const chunk of chunks) {
            buffer.set(chunk, offset);
            offset += chunk.byteLength;
          }
          const isPng =
            buffer[0] === 0x89 &&
            buffer[1] === 0x50 &&
            buffer[2] === 0x4e &&
            buffer[3] === 0x47 &&
            buffer[12] === 0x49 &&
            buffer[13] === 0x48 &&
            buffer[14] === 0x44 &&
            buffer[15] === 0x52;
          if (isPng) {
            if (typeof URL?.createObjectURL === "function" && typeof Blob === "function") {
              const objectUrl = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
              try {
                const scaled = await rasterizeToPngDataUrl(objectUrl);
                if (scaled) return { avatarDataUrl: scaled };
              } catch {
                // Fall back to direct base64 when under the inline PNG cap.
              } finally {
                URL.revokeObjectURL?.(objectUrl);
              }
            }
            if (bytes <= 256 * 1024 && typeof btoa === "function") {
              let binary = "";
              for (let i = 0; i < buffer.length; i += 0x8000)
                binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
              return { avatarDataUrl: `data:image/png;base64,${btoa(binary)}` };
            }
          }
        }
      }
    }
    try {
      const fallback = await rasterizeToPngDataUrl(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sailorSvg(memberId))}`,
      );
      return { avatarDataUrl: fallback };
    } catch {
      return { avatarDataUrl: null };
    }
  }
  async function task(taskId, signal) {
    if (!id(taskId)) fail(400, "invalid_request");
    const value = await json(`/api/tasks/${taskId}`, signal);
    if (value?.task?.id !== taskId) fail(403, "authorization_changed");
    return value;
  }
  function selectTask(event, created) {
    const value = event.detail,
      state = window.__coldwaveCrewState;
    if (
      closed ||
      location.origin !== origin ||
      window.top !== window ||
      value?.version !== 1 ||
      !id(value.taskId) ||
      state?.state !== "ready" ||
      typeof state.account !== "string" ||
      !state.account.trim()
    )
      return;
    const key = JSON.stringify([state.account, value.taskId]);
    if (created && createdTasks.has(key)) return;
    for (let i = taskSelections.length - 1; i >= 0; i--)
      if (taskSelections[i].account !== state.account) taskSelections.splice(i, 1);
    if (taskSelections.some((item) => item.account === state.account && item.taskId === value.taskId)) return;
    if (taskSelections.length >= 16) return;
    taskSelections.push({ kind: "task", taskId: value.taskId, account: state.account, handoffId: crypto.randomUUID() });
    if (created) {
      createdTasks.add(key);
      if (createdTasks.size > 64) createdTasks.delete(createdTasks.values().next().value);
    }
  }
  window.addEventListener("crew:new-task", (event) => {
    const value = event.detail,
      state = window.__coldwaveCrewState;
    if (
      closed ||
      location.origin !== origin ||
      window.top !== window ||
      value?.version !== 1 ||
      state?.state !== "ready" ||
      typeof state.account !== "string" ||
      !state.account.trim()
    )
      return;
    const draft = value.draft === undefined ? { team: "", prompt: "", projectIds: [], mode: "work" } : value.draft;
    if (!validDraft(draft, false)) return;
    for (let i = taskSelections.length - 1; i >= 0; i--)
      if (taskSelections[i].account !== state.account) taskSelections.splice(i, 1);
    const encoded = JSON.stringify(draft);
    if (
      taskSelections.length >= 16 ||
      taskSelections.some((item) => item.kind === "newTask" && JSON.stringify(item.draft) === encoded)
    )
      return;
    taskSelections.push({
      kind: "newTask",
      draft: JSON.parse(encoded),
      account: state.account,
      handoffId: crypto.randomUUID(),
    });
  });
  window.addEventListener("crew:task-created", (event) => selectTask(event, true));
  window.addEventListener("crew:open-task", (event) => selectTask(event, false));
  function capabilities() {
    if (closed || location.origin !== origin || window.top !== window) return;
    window.dispatchEvent(
      new CustomEvent("crew:host-capabilities", {
        detail: {
          version: 1,
          taskChat: taskChatEnabled && window.__coldwaveCrewState?.state === "ready",
          taskComposer: taskChatEnabled && window.__coldwaveCrewState?.state === "ready",
        },
      }),
    );
  }
  window.addEventListener("crew:host-capabilities-request", (event) => {
    if (event.detail?.version === 1) capabilities();
  });
  function currentSelection() {
    const inputs = [...document.querySelectorAll(".member-workspace-compose textarea[id^='member-message-']")].filter(
      (input) => !input.readOnly && !input.disabled,
    );
    if (inputs.length === 1) {
      const memberId = inputs[0].id.slice("member-message-".length),
        draft = inputs[0].value;
      if (id(memberId) && typeof draft === "string" && size(draft) <= 16000) return { memberId, draft };
      return null;
    }
    if (inputs.length) return null;
    const match = /^\/(?:teams\/[A-Za-z0-9_.-]+\/)?crew\/([A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_.-]+)?\/?$/.exec(
      location.pathname,
    );
    if (!match || !id(match[1])) return null;
    const dockInputs = [
      ...document.querySelectorAll(".crew-page .crew-act .dock .dock-inner .composer textarea"),
    ].filter((input) => !input.readOnly && !input.disabled);
    if (dockInputs.length === 1 && !new URLSearchParams(location.search).has("task")) {
      const draft = dockInputs[0].value;
      if (typeof draft === "string" && size(draft) <= 16000) return { memberId: match[1], draft };
    }
    return { memberId: match[1] };
  }
  function push(stream, event) {
    if (stream.overflow) return;
    const bytes = size(JSON.stringify(event));
    if (bytes > 700000 || stream.bytes + bytes > 750000 || stream.queue.length >= 200) {
      closeSource(stream);
      stream.overflow = true;
      return;
    }
    stream.bytes += bytes;
    stream.queue.push(event);
  }
  async function operation(scope, op, signal, attempt) {
    if (!scope || typeof scope.account !== "string" || !op || typeof op.kind !== "string") fail(400, "invalid_request");
    if (op.kind === "streamStop") {
      const stream = streams.get(op.subscriptionId);
      if (stream && stream.account !== scope.account) fail(401, "authorization_changed");
      stop(op.subscriptionId);
      return { ok: true };
    }
    check(signal);
    if (op.kind === "selection" && op.pending && !selected && !taskSelections.length) return null;
    await account(scope.account, signal);
    let result;
    if (op.kind === "selection") {
      const candidate = op.pending ? selected || taskSelections[0] : currentSelection();
      if (!candidate) return null;
      if (op.pending && candidate.account !== scope.account) {
        taskSelections.length = 0;
        fail(401, "authorization_changed");
      }
      if (candidate.kind === "task") {
        try {
          await task(candidate.taskId, signal);
        } catch (error) {
          if ([401, 403, 404].includes(error?.status)) {
            const index = taskSelections.indexOf(candidate);
            if (index >= 0) taskSelections.splice(index, 1);
          }
          throw error;
        }
      } else if (candidate.kind !== "newTask") {
        const value = await member(candidate.memberId, signal);
        if (value.can_message !== true || value.archived === true) fail(403, "authorization_changed");
      }
      result = { kind: "member", ...candidate, account: scope.account };
      await account(scope.account, signal);
      if (op.pending && selected === candidate) selected = null;
      return result;
    }
    if (op.kind === "newTaskHandoffComplete") {
      if (!id(op.handoffId)) fail(400, "invalid_request");
      const index = taskSelections.findIndex(
        (item) => item.kind === "newTask" && item.handoffId === op.handoffId && item.account === scope.account,
      );
      if (index >= 0) taskSelections.splice(index, 1);
      return { ok: true, cleared: index >= 0 };
    }
    if (op.kind === "taskHandoffComplete") {
      if (!id(op.taskId) || !id(op.handoffId)) fail(400, "invalid_request");
      const index = taskSelections.findIndex(
        (item) => item.taskId === op.taskId && item.handoffId === op.handoffId && item.account === scope.account,
      );
      if (index >= 0) taskSelections.splice(index, 1);
      return { ok: true, cleared: index >= 0 };
    }
    if (op.kind === "handoffComplete") {
      if (!id(op.memberId) || typeof op.draft !== "string" || size(op.draft) > 16000) fail(400, "invalid_request");
      return { ok: true, cleared: window.__coldwaveCrewChatControls?.complete(op.memberId, op.draft) === true };
    }
    if (op.kind === "controls") {
      taskChatEnabled = op.enabled === true;
      window.__coldwaveCrewChatControls?.setEnabled(taskChatEnabled, op.label);
      capabilities();
      return { ok: true };
    }
    if (["member", "memberAvatar", "work", "shifts", "send", "memberAnswer"].includes(op.kind) && !id(op.memberId))
      fail(400, "invalid_request");
    if (["task", "taskSend", "taskAnswer", "streamStart"].includes(op.kind) && !id(op.taskId))
      fail(400, "invalid_request");
    if (["streamStart", "streamPoll"].includes(op.kind) && !id(op.subscriptionId)) fail(400, "invalid_request");
    if (op.kind === "taskOptions") result = await taskOptions(op.team, op.projectId, signal);
    else if (op.kind === "taskCreate") {
      if (!validDraft(op.input, true)) fail(400, "invalid_request");
      const input = op.input,
        options = await taskOptions(input.team, input.projectIds[0], signal);
      if (
        !options.devices.length ||
        (input.deviceId && !options.devices.some((device) => device.id === input.deviceId))
      )
        fail(409, "device_unavailable");
      if (input.model && input.model !== "auto" && !options.models.some((model) => model.id === input.model))
        fail(409, "model_unavailable");
      await account(scope.account, signal);
      // Creation has no idempotency key; any ambiguous POST outcome must be reviewed, never replayed.
      attempt.sent = true;
      const created = await json("/api/tasks", signal, taskBody(input));
      if (!id(created?.id) || created.owner !== scope.account) fail(0, "acceptance_unconfirmed");
      result = pick(created, ["id", "title", "state"]);
    } else if (op.kind === "members") {
      if (typeof op.query !== "string" || size(op.query) > 200) fail(400, "invalid_request");
      const value = await json(`/api/crew/dashboard?q=${encodeURIComponent(op.query)}`, signal);
      if (
        !Array.isArray(value?.members) ||
        value.members.length > 500 ||
        value.members.some((member) => !id(member?.id))
      )
        fail(0, "invalid_response");
      result = { members: value.members.map((member) => pick(member, memberKeys)) };
    } else if (op.kind === "member") result = pick(await member(op.memberId, signal), memberKeys);
    else if (op.kind === "memberAvatar") result = await memberAvatar(op.memberId, op.avatarUrl, signal);
    else if (op.kind === "work") {
      const value = await json(`/api/crew/${op.memberId}/work`, signal);
      if (!Array.isArray(value?.asks) || value.asks.length > 200) fail(0, "invalid_response");
      result = {
        asks: value.asks.map((ask) => {
          const picked = pick(ask, [
            "id",
            "kind",
            "channel",
            "to",
            "ladder",
            "state",
            "title",
            "text",
            "question",
            "questions",
            "options",
            "status",
            "task_id",
            "member_id",
            "addressee",
            "can_answer",
            "can_dismiss",
            "answer",
            "outcome",
          ]);
          if (Array.isArray(picked.ladder))
            picked.ladder = picked.ladder.slice(0, 10).map((rung) => pick(rung, ["to", "state", "asked_at"]));
          if (Array.isArray(picked.to))
            picked.to = picked.to.filter((entry) => typeof entry === "string" && entry.length <= 256).slice(0, 32);
          return picked;
        }),
      };
    } else if (op.kind === "shifts") {
      const value = await json(`/api/crew/${op.memberId}/shifts`, signal);
      if (!Array.isArray(value) || value.length > 50 || value.some((task) => !id(task?.id)))
        fail(0, "invalid_response");
      result = value.map((task) => pick(task, taskKeys));
    } else if (op.kind === "task") {
      const value = await task(op.taskId, signal);
      result = {
        task: {
          ...pick(value.task, taskKeys),
          ...(value.task.output ? { output: pick(value.task.output, ["mode", "channel"]) } : {}),
        },
        is_owner: value.is_owner === true,
        ...taskCapabilities(value),
      };
    } else if (op.kind === "taskSend" || op.kind === "taskAnswer") {
      if (
        op.kind === "taskSend" &&
        (typeof op.text !== "string" ||
          !op.text.trim() ||
          size(op.text) > 16000 ||
          !["message", "rework"].includes(op.mode))
      )
        fail(400, "invalid_request");
      if (op.kind === "taskAnswer" && (!id(op.askId) || op.askId.startsWith("crw_") || !answersValid(op.answers)))
        fail(400, "invalid_request");
      const value = await task(op.taskId, signal);
      if (value.is_owner !== true) fail(403, "authorization_changed");
      const rights = taskCapabilities(value);
      const allowed =
        op.kind === "taskAnswer" ? rights.can_answer : op.mode === "rework" ? rights.can_refine : rights.can_message;
      if (!allowed) fail(409, "task_not_active");
      await account(scope.account, signal);
      // This endpoint has no idempotency key. Never retry an uncertain POST.
      attempt.sent = true;
      result = await json(
        `/api/tasks/${op.taskId}/message`,
        signal,
        op.kind === "taskAnswer" ? { ask_id: op.askId, answers: op.answers } : { text: op.text, kind: op.mode },
      );
      if (result?.ok !== true) fail(0, "acceptance_unconfirmed");
      result = { ok: true };
    } else if (op.kind === "send") {
      if (!id(op.clientId) || typeof op.text !== "string" || !op.text.trim() || size(op.text) > 16000)
        fail(400, "invalid_request");
      const value = await member(op.memberId, signal);
      if (value.can_message !== true || value.archived === true) fail(403, "authorization_changed");
      await account(scope.account, signal);
      attempt.sent = true;
      result = await json(`/api/crew/${op.memberId}/message`, signal, { text: op.text, client_id: op.clientId });
      if (
        result?.ok !== true ||
        !Number.isSafeInteger(result.item_id) ||
        result.item_id < 1 ||
        typeof result.duplicate !== "boolean"
      )
        fail(0, "acceptance_unconfirmed");
      result = pick(result, ["ok", "item_id", "duplicate"]);
    } else if (op.kind === "memberAnswer") {
      const hasAnswers = op.answers !== undefined,
        hasText = op.text !== undefined;
      const singleAnswer =
        Array.isArray(op.answers) &&
        (op.answers.length === 0 ||
          (op.answers.length === 1 &&
            Array.isArray(op.answers[0]) &&
            op.answers[0].length === 1 &&
            typeof op.answers[0][0] === "string" &&
            !!op.answers[0][0].trim() &&
            size(op.answers[0][0]) <= 3000));
      const textAnswer = typeof op.text === "string" && !!op.text.trim() && size(op.text) <= 3000;
      if (!id(op.askId) || hasAnswers === hasText || (hasAnswers ? !singleAnswer : !textAnswer))
        fail(400, "invalid_request");
      const current = await member(op.memberId, signal);
      if (current.archived === true) fail(403, "authorization_changed");
      const work = await json(`/api/crew/${op.memberId}/work`, signal);
      if (!Array.isArray(work?.asks) || work.asks.length > 200) fail(0, "invalid_response");
      const ask = work.asks.find((item) => item?.id === op.askId);
      if (!ask || (ask.member_id !== undefined && ask.member_id !== op.memberId)) fail(404, "ask_not_found");
      if (ask.state !== "open" && ask.status !== "open") fail(409, "ask_not_open");
      const dismiss = hasAnswers && op.answers.length === 0;
      const userLower = scope.account.toLowerCase();
      const isSupervisor = typeof current.supervisor === "string" && current.supervisor.toLowerCase() === userLower;
      const inTo =
        Array.isArray(ask.to) && ask.to.some((entry) => typeof entry === "string" && entry.toLowerCase() === userLower);
      const inLadder =
        Array.isArray(ask.ladder) &&
        ask.ladder.some(
          (rung) =>
            rung?.asked_at &&
            typeof rung.to === "string" &&
            (rung.to.replace(/^@/, "").toLowerCase() === userLower || (rung.to === "supervisor" && isSupervisor)),
        );
      const derivedAllowed = isSupervisor || inTo || inLadder;
      const allowed = dismiss
        ? ask.can_dismiss !== undefined
          ? ask.can_dismiss === true
          : derivedAllowed && ask.kind !== "approval"
        : ask.can_answer !== undefined
          ? ask.can_answer === true
          : derivedAllowed;
      if (!allowed) fail(403, "authorization_changed");
      await account(scope.account, signal);
      attempt.sent = true;
      result = await json(
        `/api/crew/asks/${op.askId}/answer`,
        signal,
        hasAnswers ? { answers: op.answers } : { text: op.text },
      );
      if (result?.ok !== true) fail(0, "acceptance_unconfirmed");
      result = { ok: true };
    } else if (op.kind === "streamStart") {
      if (!Number.isSafeInteger(op.after) || op.after < 0 || streams.has(op.subscriptionId) || streams.size >= 4)
        fail(400, "invalid_request");
      const value = await json(`/api/tasks/${op.taskId}`, signal);
      if (value?.task?.id !== op.taskId) fail(403, "authorization_changed");
      await account(scope.account, signal);
      const source = new Source(`/api/tasks/${op.taskId}/events?after=${op.after}`);
      const stream = {
        source,
        signal,
        account: scope.account,
        taskId: op.taskId,
        queue: [],
        bytes: 0,
        batch: 0,
        retained: null,
        overflow: false,
        ended: false,
      };
      streams.set(op.subscriptionId, stream);
      const active = () => !closed && !stream.ended && streams.get(op.subscriptionId) === stream;
      source.onopen = () => {
        if (active()) push(stream, { type: "opened" });
      };
      source.addEventListener("replayed", () => {
        if (active()) push(stream, { type: "replayed" });
      });
      source.onmessage = (message) => {
        if (!active()) return;
        try {
          if (size(message.data) > 700000) throw new Error();
          const eventId = Number(message.lastEventId),
            value = JSON.parse(message.data);
          if (
            !Number.isSafeInteger(eventId) ||
            eventId < 0 ||
            !value ||
            typeof value !== "object" ||
            Array.isArray(value)
          )
            throw new Error();
          push(stream, { type: "event", id: eventId, event: pick(value, eventKeys) });
        } catch {
          closeSource(stream);
          push(stream, { type: "error" });
        }
      };
      source.onerror = () => {
        if (!active()) return;
        closeSource(stream);
        push(stream, { type: "error" });
      };
      result = { taskId: op.taskId, subscriptionId: op.subscriptionId, generation };
    } else if (op.kind === "streamPoll") {
      const stream = streams.get(op.subscriptionId);
      if (!stream) fail(409, "stream_closed");
      if (stream.account !== scope.account) {
        stop(op.subscriptionId);
        fail(401, "authorization_changed");
      }
      if (op.ack && stream.retained && op.ack.generation === generation && op.ack.batch === stream.retained.batch) {
        stream.bytes -= stream.retained.bytes;
        stream.retained = null;
      }
      if (stream.overflow && !stream.retained && !stream.queue.length) {
        stop(op.subscriptionId);
        fail(409, "resync_required");
      }
      if (!stream.retained) {
        const events = stream.queue.splice(0);
        stream.retained = {
          batch: ++stream.batch,
          events,
          bytes: events.reduce((sum, event) => sum + size(JSON.stringify(event)), 0),
        };
      }
      result = {
        generation,
        batch: stream.retained.batch,
        events: stream.retained.events,
        taskId: stream.taskId,
        subscriptionId: op.subscriptionId,
      };
    } else fail(400, "invalid_request");
    if (op.kind !== "streamPoll" && op.kind !== "streamStart") await account(scope.account, signal);
    return result;
  }
  async function request(requestId, scope, op) {
    if (!id(requestId) || pending.has(requestId) || pending.size >= 32)
      return { status: 400, body: { code: "invalid_request" } };
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 25000);
    pending.set(requestId, controller);
    const attempt = { sent: false };
    try {
      return { status: 200, body: await operation(scope, op, controller.signal, attempt) };
    } catch (error) {
      if (op?.kind === "streamStart" && streams.get(op.subscriptionId)?.signal === controller.signal)
        stop(op.subscriptionId);
      if (attempt.sent) return { status: 0, body: { code: "acceptance_unconfirmed" } };
      return {
        status: Number.isInteger(error?.status) ? error.status : 0,
        body: { code: error?.code ?? (controller.signal.aborted ? "cancelled" : "request_failed") },
      };
    } finally {
      clearTimeout(timer);
      pending.delete(requestId);
    }
  }
  Object.defineProperty(window, "__coldwaveCrewChat", {
    value: Object.freeze({
      request,
      cancel: (requestId) => pending.get(requestId)?.abort(),
      select: (memberId, draft) => {
        if (!id(memberId) || (draft !== undefined && (typeof draft !== "string" || size(draft) > 16000))) return false;
        const state = window.__coldwaveCrewState;
        if (state?.state !== "ready" || typeof state.account !== "string" || !state.account.trim()) return false;
        selected = { kind: "member", memberId, account: state.account, ...(draft === undefined ? {} : { draft }) };
        return true;
      },
    }),
  });
  window.addEventListener(
    "pagehide",
    () => {
      closed = true;
      reset();
      for (const request of pending.values()) request.abort();
      pending.clear();
      selected = null;
    },
    { once: true },
  );
});
