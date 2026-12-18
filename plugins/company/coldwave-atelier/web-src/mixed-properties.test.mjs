import { en, zh } from "./text.mjs";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createDocument } from "./core.mjs";
import { parseLibrary } from "./library-import.mjs";
const here = import.meta.dirname;
const repo = path.resolve(here, "../../../..");
const output = path.join(
  repo,
  "target/future-coordination/atelier/mixed-properties",
  process.env.MIXED_RUN ?? "candidate",
);
await mkdir(output, { recursive: true });
// This file-backed server is a deterministic fixture, not the Rust plugin storage implementation.
const fixtureLibraryFile = path.join(output, "mock-library-storage.json");
let fixtureLibraryStore = { schemaVersion: 1, revision: 0, libraryItems: [] };
await writeFile(fixtureLibraryFile, JSON.stringify(fixtureLibraryStore));
let fixtureLibraryQueue = Promise.resolve();
const fixtureLibraryFaults = { get: null, put: null };
const fixtureLibraryLog = [];
const libraryResult = (request) => {
  const work = fixtureLibraryQueue.then(async () => {
    if (request.control === "restart") {
      fixtureLibraryStore = JSON.parse(await readFile(fixtureLibraryFile, "utf8"));
      return { result: fixtureLibraryStore };
    }
    if (request.control === "fault") {
      fixtureLibraryFaults[request.operation] = request.code;
      return { result: true };
    }
    const method = request.method;
    const operation = method === "library.get" ? "get" : "put";
    const entry = { method, expectedRevision: request.params?.expectedRevision };
    fixtureLibraryLog.push(entry);
    const reject = (code) => {
      entry.error = code;
      return { error: { code, message: `Fixture library ${code}` } };
    };
    const fault = fixtureLibraryFaults[operation];
    if (fault) {
      fixtureLibraryFaults[operation] = null;
      return reject(fault);
    }
    if (method === "library.get") {
      entry.revision = fixtureLibraryStore.revision;
      return { result: fixtureLibraryStore };
    }
    const params = request.params;
    if (
      method !== "library.put" ||
      !Number.isSafeInteger(params?.expectedRevision) ||
      params.expectedRevision < 0 ||
      !Array.isArray(params.libraryItems)
    )
      return reject("invalid");
    if (params.expectedRevision !== fixtureLibraryStore.revision) return reject("stale");
    let items;
    try {
      items = params.libraryItems.length
        ? parseLibrary(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: params.libraryItems }))
        : [];
    } catch {
      return reject("invalid");
    }
    const next = { schemaVersion: 1, revision: fixtureLibraryStore.revision + 1, libraryItems: items };
    await writeFile(fixtureLibraryFile, JSON.stringify(next));
    fixtureLibraryStore = next;
    entry.revision = next.revision;
    return { result: next };
  });
  fixtureLibraryQueue = work.catch(() => {});
  return work;
};

const bridge = await readFile(path.join(repo, "src/features/plugins/views/frame-bridge.js"), "utf8");
const rust = await readFile(path.join(repo, "src-tauri/src/plugin_web.rs"), "utf8");
const csp = /const HTML_CSP: &str = "([\s\S]*?)";/.exec(rust)[1].replace(/\\\n\s*/g, "");
const tokens = await readFile(path.join(repo, "src/styles/tokens.css"), "utf8");
const frameSource = await readFile(path.join(repo, "src/features/plugins/views/frame.ts"), "utf8");
const themeTokens = (name) => {
  const source = new RegExp(String.raw`const ${name} = \{([\s\S]*?)\} as const;`).exec(frameSource);
  assert.ok(source, `Missing production theme token map: ${name}`);
  return Object.fromEntries(
    [...source[1].matchAll(/"(--openidea-[^"]+)": "(--[^"]+)"/g)].map((match) => [match[1], match[2]]),
  );
};
const themeColors = themeTokens("FRAME_THEME_TOKENS");
const themeMetrics = themeTokens("FRAME_METRIC_TOKENS");
let fontFixtureText = null;
const html = `<!doctype html><html data-theme="dark"><head><style>${tokens}</style></head><body style="margin:0"><iframe sandbox="allow-scripts" allow="clipboard-read; clipboard-write" title="Atelier" style="width:100vw;height:100vh;border:0" src="/index.html"></iframe><script>
const TAG='openidea-view';
window.fixture={text:${JSON.stringify(JSON.stringify(createDocument("fixture-doc")))},generation:'generation-1',version:0,dirty:false,history:[],redo:[],writes:0,frames:new Map(),calls:new Map(),next:0,clipboard:'',saved:[]};
const f=fixture;
f.noDocument=location.search.includes("home");f.busyGets=location.search.includes("busy")?2:0;
f.commands=[];f.openedRecents=[];f.recentRecords=[];f.recentLists=0;f.openRequests=[];f.lifecycleEvents=[];f.completedSaves=0;
f.libraryCalls=[];f.libraryDropTargets=[];f.libraryBroadcastMode='before';f.libraryReplyDelay=0;
f.libraryControl=async(request)=>{const response=await fetch('/fixture-library',{method:'POST',body:JSON.stringify(request)});return response.json();};
f.librarySnapshot=async()=>{const response=await fetch('/fixture-library');return response.json();};

f.recents=['diagrams/Architecture.atelier.json','Roadmap.atelier.json','flows/Checkout.atelier.json','Missing.atelier.json','Notes.atelier.json','Archive.atelier.json'].map((path,index)=>({id:'recent-'+index,path,openedAt:Date.now()-index*60000,savedAt:index===0?Date.now():null,available:index!==3}));
f.theme={dark:true,vars:{}};
const themeColors=${JSON.stringify(themeColors)},themeMetrics=${JSON.stringify(themeMetrics)};
const colorProbe=document.createElement('span');document.body.append(colorProbe);
for(const [dest,token] of Object.entries(themeColors)){colorProbe.style.color='var('+token+')';f.theme.vars[dest]=getComputedStyle(colorProbe).color;}
for(const [dest,token] of Object.entries(themeMetrics)){const value=getComputedStyle(document.documentElement).getPropertyValue(token).trim();if(value&&value.length<=400&&!/[<>{};\\\\]/.test(value))f.theme.vars[dest]=value;}
colorProbe.remove();
const state=()=>({text:f.text,generation:f.generation,version:f.version,dirty:f.dirty,readOnly:false,name:'fixture.atelier.json'});
const send=(frame,m)=>frame.window.postMessage({tag:TAG,...m},'*');
const broadcast=()=>{for(const frame of f.frames.values())send(frame,{document:state()});};
const hostCall=(frame,op,args)=>new Promise((resolve,reject)=>{const id='host-'+(++f.next);f.calls.set(id,{resolve,reject,op});send(frame,{hostCall:id,op,args});});
f.tool=async(request)=>{const frame=[...f.frames.values()].find(x=>x.target===request.documentId);const text=await hostCall(frame,'document.request',{target:frame.target,request:JSON.stringify(request)});return JSON.parse(text);};
const lifecycle=async(op)=>{const frames=[...f.frames.values()].filter(x=>x.lifecycle);try{await Promise.all(frames.map(frame=>hostCall(frame,'document.flush',{requestId:'flush',reason:op==='close'?'close':op==='save'?'save':'history'})));}catch(reason){for(const frame of frames)send(frame,{documentResume:true});throw reason;}
if(op==='save'){f.dirty=false;await Promise.all(frames.map(frame=>hostCall(frame,'document.checkpoint',{kind:'saved',state:state()})));}
else if(op!=='close'){const from=op==='undo'?f.history:f.redo,to=op==='undo'?f.redo:f.history;if(from.length){to.push(f.text);f.text=from.pop();f.version++;f.dirty=true;broadcast();}}
for(const frame of frames)send(frame,{documentResume:true});if(op==='save'){f.completedSaves++;f.lifecycleEvents.push('save:complete');}return state();};
addEventListener('message',async(e)=>{const m=e.data;if(m?.tag!==TAG||!e.source||![...document.querySelectorAll('iframe')].some(element=>element.contentWindow===e.source))return;
let frame=f.frames.get(e.source);if(!frame){frame={window:e.source,target:'target-'+f.frames.size,lifecycle:false};f.frames.set(e.source,frame);send(frame,{theme:f.theme});}
if(m.hostReply){const pending=f.calls.get(m.hostReply);f.calls.delete(m.hostReply);f.lifecycleEvents.push('hostReply:'+pending.op);m.error?pending.reject(Error(m.error)):pending.resolve(m.value);return;}
if(m.text){const r=JSON.parse(m.text);if(r.method.startsWith('library.')){
f.libraryCalls.push({target:frame.target,method:r.method,params:r.params});const response=await f.libraryControl({method:r.method,params:r.params??{}});
const changed=()=>{if(r.method==='library.put'&&response.result)for(const peer of f.frames.values())if(!f.libraryDropTargets.includes(peer.target))send(peer,{text:JSON.stringify({event:'library.changed',revision:response.result.revision})});};
if(f.libraryBroadcastMode==='before')changed();if(f.libraryReplyDelay)await new Promise(resolve=>setTimeout(resolve,f.libraryReplyDelay));
send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,...response})});if(f.libraryBroadcastMode==='after')changed();return;}
if(f.recoveryFault?.method===r.method){const fault=f.recoveryFault;f.recoveryFault=null;send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,error:{code:fault.code,message:fault.message}})});return;}if(r.method.startsWith('recovery.'))f.lifecycleEvents.push('call:'+r.method);let result={};if(r.method==='recovery.get')result={record:null,diskHash:'disk-hash',baseMatches:true};else if(r.method==='recovery.checkpoint')result={revision:1};else if(r.method==='recovery.delete')result={deleted:true};else if(r.method==='recents.list'){f.recentLists++;result={items:f.recents};}else if(r.method==='recents.record')f.recentRecords.push(r.params.kind);else if(r.method==='recents.open')f.openedRecents.push(r.params.id);else if(r.method==='command.create'||r.method==='command.open')f.commands.push(r.method);send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,result})});if(r.method.startsWith('recovery.'))f.lifecycleEvents.push('reply:'+r.method);return;}
if(!m.call)return;f.observedOps??=[];f.observedOps.push(m.op);let value,error,code;
try{if(m.op.startsWith('document.')&&m.op!=='document.get'&&(!frame.connected||frame.instance!==m.instance))throw Error('document.get handshake required');switch(m.op){
case 'document.get':if(f.noDocument)throw Object.assign(Error('No document'),{code:'no-document'});if(f.busyGets-->0)throw Object.assign(Error('Busy'),{code:'busy'});frame.connected=true;frame.instance=m.instance;send(frame,{theme:f.theme});value={...state(),target:frame.target,frameId:frame.target};break;
case 'document.lifecycle':frame.lifecycle=m.args.enabled;value=null;break;
case 'document.requests':frame.requests=m.args.enabled;value=null;break;
case 'document.resolveRecovery':value=state();break;
case 'document.pending':frame.pending=m.args.pending;value=null;break;
case 'document.replace':if(m.args.version!==f.version||m.args.generation!==f.generation)throw Error('stale');f.history.push(f.text);f.redo=[];f.text=m.args.text;f.version++;f.writes++;f.dirty=true;broadcast();value={generation:f.generation,version:f.version};break;
case 'document.save':f.documentSaveAttempts=(f.documentSaveAttempts??0)+1;if(f.documentSaveError){const fault=f.documentSaveError;f.documentSaveError=null;throw Object.assign(Error(fault.message),{code:fault.code});}value=await lifecycle('save');break;
case 'document.undo':value=await lifecycle('undo');break;
case 'document.redo':value=await lifecycle('redo');break;
case 'clipboard.writeText':f.clipboard=m.args.text;value=null;break;
case 'clipboard.readText':value=f.clipboard;break;
case 'saveFile':f.saved.push({name:m.args.name,bytes:Array.from(m.args.bytes)});value=m.args.name;break;
case 'openFile':f.openRequests.push(m.args);value=f.nextImport??null;f.nextImport=null;break;
default:throw Error('Unsupported fixture op '+m.op);}}catch(reason){error=reason.message;code=reason.code;}
send(frame,{reply:m.call,...(error?{error,code}:{value})});});
</script></body></html>`;
const assetRoot = process.env.MIXED_ASSETS ?? path.resolve(here, "../web");
let origin;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/fixture-library") {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET") {
        await fixtureLibraryQueue;
        res.end(JSON.stringify({ record: fixtureLibraryStore, log: fixtureLibraryLog }));
      } else {
        let body = "";
        for await (const chunk of req) body += chunk;
        res.end(JSON.stringify(await libraryResult(JSON.parse(body))));
      }
      return;
    }
    if (url.pathname === "/fixture") {
      res.setHeader("Content-Type", "text/html");
      res.end(
        url.searchParams.has("fontlegacy") && fontFixtureText
          ? html.replace(
              `window.fixture={text:${JSON.stringify(JSON.stringify(createDocument("fixture-doc")))}`,
              `window.fixture={text:${JSON.stringify(fontFixtureText)}`,
            )
          : html,
      );
      return;
    }
    const file = path.resolve(assetRoot, "." + decodeURIComponent(url.pathname));
    if (!file.startsWith(assetRoot + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    let data = await readFile(file);
    const ext = path.extname(file);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Content-Type",
      {
        ".html": "text/html",
        ".js": "text/javascript",
        ".css": "text/css",
        ".woff2": "font/woff2",
        ".wasm": "application/wasm",
      }[ext] ?? "application/octet-stream",
    );
    if (ext === ".html") {
      res.setHeader(
        "Content-Security-Policy",
        csp.replaceAll("openidea-plugin: http://openidea-plugin.localhost", origin),
      );
      data = Buffer.from(
        data.toString().replace("<head>", `<head><script>(${bridge.trim().replace(/;$/, "")})(null);</script>`),
      );
    }
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  locale: process.env.MIXED_LOCALE ?? "en-US",
  viewport: { width: 1400, height: 1000 },
});
const external = [],
  errors = [],
  consoleErrors = [];
await context.route("**/*", (route) => {
  if (
    route
      .request()
      .url()
      .startsWith(origin + "/")
  )
    return route.continue();
  external.push(route.request().url());
  return route.abort();
});
const page = await context.newPage();
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

const tx = process.env.MIXED_LOCALE?.startsWith("zh") ? zh : en;
const keys = ["strokeColor", "backgroundColor", "strokeWidth", "opacity"];
const report = {
  checks: [],
  evidence: "Packaged Chromium renderer, production frame bridge, fixture host. Native color picker not qualified.",
};
async function check(name, run) {
  try {
    await run();
    report.checks.push({ name, passed: true });
    console.log("PASS", name);
  } catch (error) {
    report.checks.push({ name, passed: false, error: error.stack });
    console.log("FAIL", name, error.message);
  }
}
const stylesOf = () =>
  page.evaluate(
    (keys) => JSON.parse(fixture.text).scene.elements.map((e) => Object.fromEntries(keys.map((k) => [k, e[k]]))),
    keys,
  );
async function fresh(fillMode = "mixed") {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto(origin + "/fixture");
  const frame = page.frames().find((f) => f.url().endsWith("/index.html"));
  await expect(frame.getByRole("button", { name: tx.tools.rectangle, exact: true })).toBeEnabled();
  await frame.getByRole("button", { name: tx.tools.rectangle, exact: true }).click();
  await page.mouse.move(500, 350);
  await page.mouse.down();
  await page.mouse.move(700, 500, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
  await page.evaluate((fillMode) => {
    const doc = JSON.parse(fixture.text),
      first = doc.scene.elements[0];
    Object.assign(first, {
      strokeColor: "#ff0000",
      backgroundColor: fillMode === "filled" ? "#ffaaaa" : "transparent",
      strokeWidth: 1,
      opacity: 20,
    });
    const second = {
      ...structuredClone(first),
      id: "second-mixed",
      index: "a1",
      x: first.x + 260,
      strokeColor: "#0000ff",
      backgroundColor: "#aaaaff",
      strokeWidth: 5,
      opacity: 80,
    };
    doc.scene.elements = [first, second];
    fixture.text = JSON.stringify(doc);
    fixture.version++;
    fixture.history = [];
    fixture.redo = [];
    fixture.writes = 0;
    fixture.dirty = false;
    for (const frame of fixture.frames.values())
      frame.window.postMessage(
        {
          tag: "openidea-view",
          document: {
            text: fixture.text,
            generation: fixture.generation,
            version: fixture.version,
            dirty: false,
            readOnly: false,
            name: "fixture.atelier.json",
          },
        },
        "*",
      );
  }, fillMode);
  await page.waitForTimeout(150);
  await frame.getByRole("button", { name: tx.tools.selection, exact: true }).click();
  await page.mouse.click(1100, 700);
  await page.keyboard.press("Meta+a");
  await frame.getByRole("button", { name: tx.properties, exact: true }).click();
  const dialog = frame.getByRole("dialog", { name: tx.properties, exact: true });
  await expect(dialog).toBeVisible();
  return { frame, dialog };
}
async function expectMixed(dialog) {
  const width = dialog.getByRole("spinbutton", { name: tx.strokeWidth, exact: true });
  await expect(width).toHaveValue("");
  await expect(width).toHaveAttribute("placeholder", tx.mixed);
  await expect(width).toHaveAttribute("aria-valuetext", tx.mixed);
  await expect(dialog.getByRole("slider", { name: tx.opacity, exact: true })).toHaveAttribute(
    "aria-valuetext",
    tx.mixed,
  );
  for (const label of [tx.stroke, tx.fill]) {
    const input = dialog.getByLabel(label, { exact: true });
    await expect(input).toHaveAccessibleDescription(tx.mixed);
    await expect(input).toBeEnabled();
  }
  await expect(dialog.getByText(tx.mixed, { exact: true })).toHaveCount(3);
}
async function setColor(input, value) {
  await input.evaluate((el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}
try {
  await check("Mixed values are explicit, localized, accessible and non-mutating", async () => {
    const { dialog } = await fresh();
    await expectMixed(dialog);
    const checkbox = dialog.getByRole("checkbox", { name: tx.noFill, exact: true });
    assert.equal(await checkbox.evaluate((el) => el.indeterminate), true);
    await expect(checkbox).not.toBeChecked();
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => fixture.writes), 0);
  });
  await check("Different filled colors keep No fill unchecked, not indeterminate", async () => {
    const { dialog } = await fresh("filled");
    await expectMixed(dialog);
    const checkbox = dialog.getByRole("checkbox", { name: tx.noFill, exact: true });
    assert.equal(await checkbox.evaluate((el) => el.indeterminate), false);
    await expect(checkbox).not.toBeChecked();
  });
  for (const [property, value] of [
    ["strokeWidth", 4],
    ["strokeColor", "#008800"],
    ["backgroundColor", "#ffff00"],
    ["opacity", 100],
    ["backgroundColor", "transparent"],
  ]) {
    await check(`Edit ${property}=${value} preserves other styles and one Undo restores both`, async () => {
      const { frame, dialog } = await fresh(),
        before = await stylesOf();
      if (property === "strokeWidth")
        await dialog.getByRole("spinbutton", { name: tx.strokeWidth, exact: true }).fill(String(value));
      else if (property === "opacity") {
        await dialog.getByRole("slider", { name: tx.opacity, exact: true }).focus();
        await page.keyboard.press("End");
      } else if (value === "transparent") await dialog.getByRole("checkbox", { name: tx.noFill, exact: true }).click();
      else await setColor(dialog.getByLabel(property === "strokeColor" ? tx.stroke : tx.fill, { exact: true }), value);
      await page.waitForFunction(() => fixture.writes >= 1, null, { timeout: 3000 });
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => fixture.writes), 1);
      assert.deepEqual(
        await stylesOf(),
        before.map((style) => ({ ...style, [property]: value })),
      );
      await page.keyboard.press("Escape");
      await frame.getByRole("button", { name: tx.undo, exact: true }).click();
      await expect.poll(stylesOf).toEqual(before);
      assert.equal(await page.evaluate(() => fixture.history.length), 0);
      await page.mouse.click(1100, 700);
      await page.keyboard.press("Meta+a");
      await frame.getByRole("button", { name: tx.properties, exact: true }).click();
      await expectMixed(frame.getByRole("dialog", { name: tx.properties, exact: true }));
    });
  }
  await check("Single selection clears mixed indicators", async () => {
    const { frame } = await fresh();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.mouse.click(500, 400);
    await frame.getByRole("button", { name: tx.properties, exact: true }).click();
    const dialog = frame.getByRole("dialog", { name: tx.properties, exact: true });
    await expect(dialog.getByRole("spinbutton", { name: tx.strokeWidth, exact: true })).toHaveValue("1");
    await expect(dialog.getByRole("slider", { name: tx.opacity, exact: true })).toHaveValue("20");
    await expect(dialog.getByText(tx.mixed, { exact: true })).toHaveCount(0);
    assert.equal(
      await dialog.getByRole("checkbox", { name: tx.noFill, exact: true }).evaluate((el) => el.indeterminate),
      false,
    );
    assert.equal(await page.evaluate(() => fixture.writes), 0);
  });
  await check("Mixed popup fits and exposes focus in both themes at narrow width", async () => {
    const { dialog } = await fresh();
    await page.setViewportSize({ width: 390, height: 900 });
    for (const dark of [true, false]) {
      await page.evaluate((dark) => {
        document.documentElement.dataset.theme = dark ? "dark" : "light";
        const probe = document.createElement("span");
        document.body.append(probe);
        for (const [dest, token] of Object.entries(themeColors)) {
          probe.style.color = "var(" + token + ")";
          fixture.theme.vars[dest] = getComputedStyle(probe).color;
        }
        probe.remove();
        fixture.theme.dark = dark;
        for (const frame of fixture.frames.values())
          frame.window.postMessage({ tag: "openidea-view", theme: fixture.theme }, "*");
      }, dark);
      await expectMixed(dialog);
      await dialog.getByLabel(tx.stroke, { exact: true }).focus();
      const bounds = await dialog.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
      await page.screenshot({ path: path.join(output, `mixed-${dark ? "dark" : "light"}-390.png`) });
    }
  });
} finally {
  report.passed = report.checks.every((c) => c.passed);
  report.errors = errors;
  report.external = external;
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
  if (!report.passed) process.exitCode = 1;
}
