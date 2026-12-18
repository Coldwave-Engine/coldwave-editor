// The editor's one count of its own speed, put in the page before any of the page's own scripts
// run (src-tauri/src/measure_probe.rs), in every build. "The editor's own speed" in the dock and
// `pnpm measure:speed` both read it, so the panel and the script never disagree.
//
// Two levels. Always, at the cost of a few integer increments an event and nothing kept:
//
//   commits             React's commits (React's own commit hook, which React calls when one is
//                       there as it loads), and what came just before each: the backend call
//                       answered within 20 ms, else "other"
//   calls               every call to the backend by command: how many, answered, the bytes
//                       sent and the bytes read back (the calls go out by the page's fetch)
//   came, drawn         the game's pictures that came and that were drawn on its canvas, and
//                       the bytes that came (the page says so: `picture`, `drew`)
//   usable              when the page's first commit, the start screen and the game's canvas came
//
// While watching (`watch(true)`: the panel open, or the script), more, each list bounded:
//
//   rendered, tops      the components each commit rendered, and where on the page each part
//                       drawn again from its top is (its first element's test id, else its class,
//                       and its component's name), with the parts drawn under it (`topParts`)
//   pictures, drawn     each picture that came (its step, size, bytes, when the door sent it and
//                       how long the engine took) and each drawn (its step, when, its area)
//   beats               a worker's beat every 20 ms, as the page took it: a gap is the page busy
//
// Only counts, command names, sizes and times: never what a call sent or got, never a file's
// name, never a word of the page. Read with `window.__coldwaveCount.read()`, started again with
// `.reset()`.
(function () {
  if (window.__coldwaveCount) return;
  const now = () => performance.now();
  /** The most entries a watched list keeps; past it, the older half goes. */
  const KEPT = 4096;
  const keep = (list, item) => {
    list.push(item);
    if (list.length > KEPT) list.splice(0, KEPT / 2);
  };
  let watching = false;
  const fresh = () => ({
    since: now(),
    commits: 0,
    lastCommit: 0,
    // Commits by what came just before them: the backend call answered within 20 ms, else "other".
    commitsAfter: {},
    calls: {},
    came: 0,
    cameBytes: 0,
    drawnCount: 0,
    // While watching: since when parts were counted, and where they were drawn again.
    watchedSince: watching ? now() : null,
    rendered: 0,
    tops: {},
    // The parts drawn under each such place, and the redraws in which every part drew nothing.
    topParts: {},
    blankCommits: 0,
    // The panel's own commits, left out of every count above.
    ownCommits: 0,
    pictures: [],
    drawn: [],
    beats: [],
  });
  let c = fresh();
  /** The backend call whose answer was read last, and when. */
  let answeredCommand = "";
  let answeredAt = -1e9;
  const usable = { firstCommit: null, landing: null, canvas: null };
  const OWN = '[data-testid="studio-self-panel"]';

  // Where on the page a part drawn again from its top is: the test id of its first element or
  // the nearest above it, and the part's own label (`displayName`, src/features/studio/placeNames.ts;
  // on a memo, the memo's). Never the function's name, which the production build makes up
  // (`ve`), never a class the build made up, and never its words: they can name a person's file.
  const labelOf = (type) => (type && typeof type !== "string" && type.displayName) || "";
  const nameOf = (fiber) => labelOf(fiber.elementType) || labelOf(fiber.type);
  const where = (fiber) => {
    const name = nameOf(fiber);
    for (let f = fiber; f; f = f.child) {
      const el = f.stateNode;
      if (el && el.nodeType === 1) {
        const named = el.closest("[data-testid]");
        const place = named ? named.getAttribute("data-testid") : "";
        return [place, name].filter(Boolean).join(" ") || el.tagName.toLowerCase();
      }
    }
    return name ? `(nothing drawn) ${name}` : "(nothing drawn)";
  };
  const ownPart = (fiber) => {
    for (let f = fiber; f; f = f.child) {
      const el = f.stateNode;
      if (el && el.nodeType === 1) return el.closest(OWN) !== null;
    }
    return false;
  };
  // A component rendered in a commit carries React's PerformedWork flag (1), and its parents
  // carry it among their subtree's flags; a subtree without it was not rendered.
  const stack = [];
  const commitTops = [];
  const commitParts = [];
  /** The components `root`'s commit rendered, and where its tops are; null: only the panel's own. */
  const walk = (root) => {
    let n = 0;
    let own = true;
    commitTops.length = commitParts.length = stack.length = 0;
    // Each fiber with the index of the top it was drawn under, -1 under none.
    stack.push(root, -1);
    while (stack.length) {
      let top = stack.pop();
      const f = stack.pop();
      if ((f.flags & 1) !== 0) {
        n++;
        if (top < 0) {
          top = commitTops.push(f) - 1;
          commitParts.push(0);
          if (own && !ownPart(f)) own = false;
        }
        commitParts[top]++;
      }
      if (f.subtreeFlags & 1) for (let child = f.child; child; child = child.sibling) stack.push(child, top);
    }
    if (own && commitTops.length) return null;
    let drew = false;
    for (let i = 0; i < commitTops.length; i++) {
      const at = String(where(commitTops[i])).slice(0, 60);
      if (!at.startsWith("(nothing drawn)")) drew = true;
      c.tops[at] = (c.tops[at] || 0) + 1;
      c.topParts[at] = (c.topParts[at] || 0) + commitParts[i];
    }
    // A redraw whose every part drew nothing on the page.
    if (!drew) c.blankCommits++;
    return n;
  };
  let renderers = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject: () => ++renderers,
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      if (watching) {
        const n = walk(root.current);
        if (n === null) {
          c.ownCommits++;
          return;
        }
        c.rendered += n;
      }
      c.commits++;
      c.lastCommit = now();
      const by = c.lastCommit - answeredAt < 20 ? answeredCommand : "other";
      c.commitsAfter[by] = (c.commitsAfter[by] || 0) + 1;
      if (usable.firstCommit === null) usable.firstCommit = c.lastCommit;
    },
  };

  // The backend's calls: Tauri sends each by fetch to `ipc://localhost/<command>`, a channel's
  // large messages too (`plugin:__TAURI_CHANNEL__|fetch`). Only the sizes are read.
  const plainFetch = window.fetch.bind(window);
  const sizeOf = (body) =>
    body == null ? 0 : typeof body === "string" ? body.length : (body.byteLength ?? body.size ?? 0);
  const READS = ["arrayBuffer", "json", "text"];
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input && input.url;
    if (!url || !/^ipc:|ipc\.localhost/.test(url)) return plainFetch(input, init);
    const command = decodeURIComponent(url.replace(/^.*?localhost\//, "").split("?")[0]);
    const row = (c.calls[command] ??= {
      calls: 0,
      answered: 0,
      failed: 0,
      sent: 0,
      got: 0,
      first: now(),
      firstAnswer: 0,
      last: 0,
    });
    row.calls++;
    row.sent += sizeOf(init && init.body);
    return plainFetch(input, init).then(
      (response) => {
        row.answered++;
        row.last = now();
        if (!row.firstAnswer) row.firstAnswer = row.last;
        for (const read of READS) {
          const plain = response[read].bind(response);
          response[read] = () =>
            plain().then((got) => {
              answeredCommand = command;
              answeredAt = now();
              row.got +=
                read === "arrayBuffer"
                  ? got.byteLength
                  : read === "text"
                    ? got.length
                    : Number(response.headers.get("content-length")) || 0;
              return got;
            });
        }
        return response;
      },
      (failure) => {
        // A call the page never had an answer to ("Load failed"): the start's failure page names it.
        row.failed++;
        throw failure;
      },
    );
  };

  // The start screen, until it comes, a game's picture is drawn (a game's window has no start
  // screen) or two minutes pass: nothing is watched after.
  const landing = new MutationObserver(() => {
    if (document.querySelector('[data-testid="start-landing"]')) {
      usable.landing = now();
      landing.disconnect();
    }
  });
  const begin = () => {
    landing.observe(document.documentElement, { subtree: true, childList: true });
    setTimeout(() => landing.disconnect(), 120_000);
  };
  if (document.documentElement) begin();
  else document.addEventListener("readystatechange", begin, { once: true });

  // A worker beats every 20 ms while watching; the page notes each beat as it takes it. The
  // worker's timers are its own, so a gap between beats the page took is the page busy.
  let worker = null;
  const beat = () => keep(c.beats, now());
  const beating = (on) => {
    if (on && !worker) {
      try {
        const source = "setInterval(() => postMessage(0), 20)";
        worker = new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));
        worker.onmessage = beat;
      } catch {
        worker = null; // no worker: no beats, and the script says so
      }
    } else if (!on && worker) {
      worker.terminate();
      worker = null;
    }
  };

  window.__coldwaveCount = Object.freeze({
    /** Starts counting again from now. */
    reset() {
      c = fresh();
    },
    /** Counts the costlier things too while `on`: from now, and the lists forgotten when it ends. */
    watch(on) {
      if (!!on === watching) return;
      watching = !!on;
      c.watchedSince = watching ? now() : null;
      c.rendered = 0;
      c.tops = {};
      c.topParts = {};
      c.blankCommits = 0;
      c.ownCommits = 0;
      c.pictures = [];
      c.drawn = [];
      c.beats = [];
      beating(watching);
    },
    watching: () => watching,
    /** A picture of the game came: its step, its bytes as they came, and what the door said of it. */
    picture(step, bytes, sentAt, ms, width, height, same) {
      c.came++;
      c.cameBytes += bytes;
      if (watching)
        keep(c.pictures, {
          step,
          bytes,
          png: bytes,
          width,
          height,
          same: !!same,
          sentAt: sentAt || 0,
          ms: ms || 0,
          came: performance.timeOrigin + now(),
        });
    },
    /** A picture was drawn on the game's canvas, of `area` pixels. */
    drew(step, area) {
      c.drawnCount++;
      if (usable.canvas === null) {
        usable.canvas = now();
        landing.disconnect();
      }
      if (watching) keep(c.drawn, { step, at: performance.timeOrigin + now(), area });
    },
    /** Every count, copied: `lists` false leaves out the watched lists, a number keeps their last that many. */
    read(lists = true) {
      const tail = (list) => (lists === true ? list : typeof lists === "number" ? list.slice(-lists) : []);
      const copy = JSON.parse(
        JSON.stringify({ ...c, pictures: tail(c.pictures), drawn: tail(c.drawn), beats: tail(c.beats) }),
      );
      return { ...copy, watching, now: now(), timeOrigin: performance.timeOrigin, usable: { ...usable }, renderers };
    },
  });
})();
