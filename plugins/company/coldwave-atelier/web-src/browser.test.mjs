import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createDocument } from "./core.mjs";
import { parseLibrary } from "./library-import.mjs";
import { checkHeaderFlow } from "./header-browser.mjs";
const here = import.meta.dirname;
const repo = path.resolve(here, "../../../..");
const headerOnly = process.env.ATELIER_HEADER_ONLY;
const output = path.join(repo, "target/future-coordination/atelier", headerOnly ? "header-browser" : "browser");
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
f.strictRecovery=location.search.includes('strict-recovery');f.recovery={record:null,checkpointRevision:0,barrierToken:null};
f.recentsFail=location.search.includes('recents-fail');f.recentOpenFail=false;f.recentListGate=null;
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
if(op==='redo'&&f.holdNextHistory){f.holdNextHistory=false;f.heldHistory=true;await new Promise(resolve=>{f.releaseHistory=resolve;});f.heldHistory=false;}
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
if(f.recoveryFault?.method===r.method){const fault=f.recoveryFault;f.recoveryFault=null;send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,error:{code:fault.code,message:fault.message}})});return;}
if(f.strictRecovery&&r.method.startsWith('recovery.')){
const slot=f.recovery,p=r.params;let result,error;
if(r.method==='recovery.get')result={...slot,diskHash:'disk-hash',baseMatches:true};
else if(p.expectedRevision!==slot.checkpointRevision)error='stale';
else if(r.method==='recovery.checkpoint'){
if(slot.record&&(slot.record.generation!==p.generation||slot.record.version>p.version||(slot.record.pending&&slot.record.frameId!==p.frameId)))error='stale';
else{slot.checkpointRevision++;slot.record={...p,revision:slot.checkpointRevision};result={revision:slot.checkpointRevision};}}
else if(r.method==='recovery.delete'){
if(slot.record&&(slot.record.generation!==p.generation||slot.record.version>p.version||slot.record.draftText!==p.savedText))error='stale';
else{slot.checkpointRevision++;slot.record=null;slot.barrierToken=slot.checkpointRevision;result={deleted:true,revision:slot.checkpointRevision,barrierToken:slot.barrierToken};}}
else throw Error('Unsupported strict recovery operation');
send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,...(error?{error:{code:error,message:'the document changed in the meantime'}}:{result})})});return;}
if(r.method.startsWith('recovery.'))f.lifecycleEvents.push('call:'+r.method);let result={};if(r.method==='recovery.get')result={record:null,diskHash:'disk-hash',baseMatches:true};else if(r.method==='recovery.checkpoint')result={revision:1};else if(r.method==='recovery.delete')result={deleted:true};else if(r.method==='recents.list'){f.recentLists++;const failed=f.recentsFail;if(f.recentListGate)await f.recentListGate;if(failed){send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,error:{code:'io',message:'Fixture list unavailable'}})});return;}result={items:f.recents};}else if(r.method==='recents.record')f.recentRecords.push(r.params.kind);else if(r.method==='recents.open'){if(f.recentOpenFail){send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,error:{code:'io',message:'Fixture open temporarily unavailable'}})});return;}f.openedRecents.push(r.params.id);}else if(r.method==='command.create'||r.method==='command.open')f.commands.push(r.method);send(frame,{text:JSON.stringify({id:r.id,clientId:r.clientId,result})});if(r.method.startsWith('recovery.'))f.lifecycleEvents.push('reply:'+r.method);return;}
if(!m.call)return;let value,error,code;
try{if(m.op.startsWith('document.')&&m.op!=='document.get'&&(!frame.connected||frame.instance!==m.instance))throw Error('document.get handshake required');switch(m.op){
case 'document.get':if(f.noDocument)throw Object.assign(Error('No document'),{code:'no-document'});if(f.busyGets-->0)throw Object.assign(Error('Busy'),{code:'busy'});frame.connected=true;frame.instance=m.instance;send(frame,{theme:f.theme});value={...state(),target:frame.target,frameId:frame.target};break;
case 'document.lifecycle':frame.lifecycle=m.args.enabled;value=null;break;
case 'document.requests':frame.requests=m.args.enabled;value=null;break;
case 'document.resolveRecovery':value=state();break;
case 'document.pending':frame.pending=m.args.pending;value=null;break;
case 'document.replace':if(m.args.version!==f.version||m.args.generation!==f.generation)throw Error('stale');f.history.push(f.text);f.redo=[];f.text=m.args.text;f.version++;f.writes++;f.dirty=true;broadcast();value={generation:f.generation,version:f.version};break;
case 'document.save':f.documentSaveAttempts=(f.documentSaveAttempts??0)+1;if(f.heldHistory)throw Object.assign(Error('Wait for the document'),{code:'busy'});if(f.documentSaveError){const fault=f.documentSaveError;f.documentSaveError=null;throw Object.assign(Error(fault.message),{code:fault.code});}value=await lifecycle('save');break;
case 'document.undo':value=await lifecycle('undo');break;
case 'document.redo':value=await lifecycle('redo');break;
case 'clipboard.writeText':f.clipboard=m.args.text;value=null;break;
case 'clipboard.readText':value=f.clipboard;break;
case 'saveFile':f.saved.push({name:m.args.name,bytes:Array.from(m.args.bytes)});value=m.args.name;break;
case 'openFile':f.openRequests.push(m.args);value=f.nextImport??null;f.nextImport=null;break;
default:throw Error('Unsupported fixture op '+m.op);}}catch(reason){error=reason.message;code=reason.code;}
send(frame,{reply:m.call,...(error?{error,code}:{value})});});
</script></body></html>`;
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
    const file = path.resolve(here, "../web", "." + decodeURIComponent(url.pathname));
    if (!file.startsWith(path.resolve(here, "../web") + path.sep)) {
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
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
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
async function menuAction(frame, trigger, item) {
  await frame.getByRole("button", { name: trigger, exact: true }).click();
  await frame.getByRole("menuitem", { name: item, exact: true }).click();
  await expect(frame.getByRole("menu")).toHaveCount(0);
}

async function checkChromeMenus(frame, page) {
  const trigger = frame.getByRole("button", { name: "Document menu", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const first = frame.getByRole("menuitem", { name: "New drawing", exact: true });
  await expect(first).toBeFocused();
  await page.keyboard.press("End");
  await expect(frame.getByRole("menuitem", { name: "Import drawing", exact: true })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(frame.getByRole("menuitem", { name: "Open drawing", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(frame.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await frame.getByRole("button", { name: "Export", exact: true }).click();
  await expect(frame.getByRole("menuitemradio", { name: "Whole drawing", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(frame.getByRole("menuitemradio", { name: "Selected shapes", exact: true })).toBeDisabled();
  await frame.getByRole("toolbar", { name: "Drawing tools", exact: true }).click({ position: { x: 1, y: 1 } });
  await expect(frame.getByRole("menu")).toHaveCount(0);
  assert.equal(await page.evaluate(() => fixture.writes), 0, "Navigating chrome must not edit the scene");
}

async function expectReadable(locator) {
  await expect(locator).toBeInViewport({ ratio: 1 });
  const covered = await locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()]
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .flatMap((rect) =>
        [rect.left + 2, (rect.left + rect.right) / 2, rect.right - 2].flatMap((x) => {
          const hit = document.elementFromPoint(x, (rect.top + rect.bottom) / 2);
          return hit === element || element.contains(hit)
            ? []
            : [{ x, y: (rect.top + rect.bottom) / 2, hit: hit?.getAttribute("aria-label") ?? hit?.tagName }];
        }),
      );
  });
  assert.deepEqual(covered, [], "Library text must not be covered by floating canvas controls");
}

async function sidebarHeaderGeometry(frame) {
  return frame.locator(".default-sidebar .sidebar__header").evaluate((header) => {
    const rect = header.getBoundingClientRect();
    const actions = header.querySelector(".sidebar__header__buttons").getBoundingClientRect();
    const close = header.querySelector(".sidebar__close").getBoundingClientRect();
    return {
      height: rect.height,
      actionWidth: actions.width,
      actionHeight: actions.height,
      closeLeft: close.left - rect.left,
      closeTop: close.top - rect.top,
      closeWidth: close.width,
      closeHeight: close.height,
    };
  });
}

async function checkSidebarConsistency(frame, page) {
  const before = await page.evaluate(() => ({ text: fixture.text, writes: fixture.writes }));
  const sidebar = frame.locator(".default-sidebar");
  const tabs = sidebar.getByRole("tab");
  const panel = sidebar.getByRole("tabpanel");
  const importButton = frame.getByRole("button", { name: "Import library", exact: true });
  const notice = frame.getByRole("paragraph").filter({
    hasText: "Import a local .excalidrawlib file to use reusable shapes. Online browsing is unavailable here.",
  });
  const result = [];
  for (const [width, height] of [
    [1400, 1000],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    if (width === 390) await expect(frame.locator(".excalidraw")).toHaveClass(/excalidraw--mobile/);
    else await expect(frame.locator(".excalidraw")).not.toHaveClass(/excalidraw--mobile/);
    await expect(sidebar).toHaveCount(1);
    await expect(tabs).toHaveCount(2);
    await expect(panel).toHaveAttribute("data-testid", "library");
    await expect(importButton).toHaveCount(1);
    assert.equal((await importButton.innerText()).trim(), "", "Library Import must remain icon-only");
    await expect(importButton).toHaveAttribute(
      "title",
      "Import a local .excalidrawlib file to use reusable shapes. Online browsing is unavailable here.",
    );
    await importButton.click({ trial: true });
    await expect(notice).toHaveCount(0);
    const library = await sidebarHeaderGeometry(frame);
    assert.ok(library.height >= 32 && library.height <= 36, "Sidebar strip must stay compact");
    if (width === 1400) await expect(sidebar.locator(".sidebar__dock")).toBeVisible();
    await tabs.nth(1).focus();
    await expect(tabs.nth(1)).toBeFocused();
    await tabs.nth(1).press("ArrowLeft");
    await expect(panel).toHaveAttribute("data-testid", "search");
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(importButton).toHaveCount(0);
    await expect(notice).toHaveCount(0);
    await expect(sidebar.locator(".sidebar__dock")).toHaveCount(0);
    const input = panel.getByRole("textbox");
    await expect(input).toBeFocused();
    await input.fill("Precise");
    await expect(sidebar.locator(".layer-ui__result-item")).toHaveCount(1);
    const search = await sidebarHeaderGeometry(frame);
    for (const key of Object.keys(library))
      assert.ok(Math.abs(library[key] - search[key]) <= 1.01, JSON.stringify({ width, key, library, search }));
    await sidebar.getByRole("button", { name: "Close", exact: true }).click({ trial: true });
    await page.screenshot({ path: path.join(output, `sidebar-search-${width}.png`) });
    await tabs.nth(0).focus();
    await expect(tabs.nth(0)).toBeFocused();
    await tabs.nth(0).press("ArrowRight");
    await expect(panel).toHaveAttribute("data-testid", "library");
    await expect(tabs.nth(1)).toBeFocused();
    await expect(importButton).toHaveCount(1);
    await expect(notice).toHaveCount(0);
    await expect(sidebar.locator(".library-menu-items__no-items__hint")).toBeHidden();
    await expect(frame.getByRole("link", { name: "Browse libraries", exact: true })).toHaveCount(0);
    await page.screenshot({ path: path.join(output, `sidebar-library-${width}.png`) });
    await tabs.nth(1).focus();
    await expect(tabs.nth(1)).toBeFocused();
    await tabs.nth(1).press("ArrowLeft");
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sidebar).toHaveCount(0);
    await expect(frame.getByRole("toolbar", { name: "Drawing tools", exact: true })).toBeVisible();
    const trigger = frame.getByRole("button", { name: "Library", exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(sidebar).toHaveCount(1);
    await expect(panel).toHaveAttribute("data-testid", "library");
    const close = sidebar.getByRole("button", { name: "Close", exact: true });
    await close.focus();
    await expect(close).toBeFocused();
    await close.press("Enter");
    await expect(sidebar).toHaveCount(0);
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(sidebar).toHaveCount(1);
    await expect(panel).toHaveAttribute("data-testid", "library");
    result.push({ width, height, library, search, searchFocus: true, keyboardSwitchCloseReopen: true });
  }
  await page.setViewportSize({ width: 1400, height: 1000 });
  await expect(sidebar).toHaveCount(1);
  assert.deepEqual(
    await page.evaluate(() => ({ text: fixture.text, writes: fixture.writes })),
    before,
    "Sidebar navigation must not edit the drawing",
  );
  return result;
}

async function chromeLayout(frame) {
  return frame.evaluate(() => {
    const visible = (element) => element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
    const chrome = [...document.querySelectorAll('header, [role="toolbar"], [role="group"], [role="dialog"]')].filter(
      visible,
    );
    const controls = chrome
      .flatMap((element) => [element, ...element.querySelectorAll("button, input, select")])
      .filter(visible);
    const previousFocus = document.activeElement;
    const stockFocusable = [...document.querySelectorAll(".excalidraw .sidebar-trigger__label-element input")]
      .filter((element) => {
        if (element.disabled || element.tabIndex < 0) return false;
        element.focus({ preventScroll: true });
        return document.activeElement === element;
      })
      .map((element) => element.className);
    if (document.activeElement !== previousFocus && previousFocus instanceof HTMLElement)
      previousFocus.focus({ preventScroll: true });
    return {
      stockFocusable,
      documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      scrollY,
      geometry: [...document.querySelectorAll("html, body, #root, #root > *, .excalidraw")]
        .flatMap((element) => (element.matches(".excalidraw") ? [element.parentElement, element] : [element]))
        .map((element) => ({
          tag: element.tagName,
          className: element.className,
          top: element.getBoundingClientRect().top,
          bottom: element.getBoundingClientRect().bottom,
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
          offsetHeight: element.offsetHeight,
          scrollTop: element.scrollTop,
        })),
      outside: controls.flatMap((element) => {
        const box = element.getBoundingClientRect();
        return box.left < -1 || box.right > innerWidth + 1 || box.top < -1 || box.bottom > innerHeight + 1
          ? [
              {
                label: element.getAttribute("aria-label") ?? element.textContent.trim(),
                left: box.left,
                right: box.right,
                top: box.top,
                bottom: box.bottom,
              },
            ]
          : [];
      }),
      stockControls: [
        ...document.querySelectorAll(
          ".excalidraw .App-menu_top__left, .excalidraw .shapes-section, .excalidraw .sidebar-trigger__label-element, .excalidraw .App-top-bar, .excalidraw .App-bottom-bar, .excalidraw .layer-ui__wrapper__footer",
        ),
      ]
        .filter(visible)
        .map((element) => element.className),
    };
  });
}

const libraryGrid = (frame) => frame.locator('.library-unit__dragger[draggable="true"]:not(.library-unit__pulse)');
const librarySnapshot = (page) => page.evaluate(() => fixture.librarySnapshot());
const libraryCallCounts = (page, target) =>
  page.evaluate((target) => {
    const calls = fixture.libraryCalls.filter((call) => call.target === target);
    return {
      get: calls.filter((call) => call.method === "library.get").length,
      put: calls.filter((call) => call.method === "library.put").length,
    };
  }, target);
const documentSnapshot = (page) =>
  page.evaluate(() => ({
    text: fixture.text,
    version: fixture.version,
    dirty: fixture.dirty,
    writes: fixture.writes,
    history: fixture.history,
    redo: fixture.redo,
  }));
async function openLibrary(frame, ready = true) {
  await frame.locator(".excalidraw__canvas.interactive").waitFor();
  if (!(await frame.locator(".default-sidebar").count()))
    await frame.getByRole("button", { name: "Library", exact: true }).click();
  if (ready) await expect(frame.getByRole("button", { name: "Import library", exact: true })).toBeEnabled();
}
async function importFixtureLibrary(page, frame, item, success = true) {
  await page.evaluate((item) => {
    fixture.nextImport = {
      name: "persistent.excalidrawlib",
      data: new TextEncoder().encode(JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [item] })),
    };
  }, item);
  await frame.getByRole("button", { name: "Import library", exact: true }).click();
  if (success) await expect(frame.getByRole("button", { name: "Import library", exact: true })).toBeEnabled();
  else
    await expect(frame.getByRole("button", { name: "Import library", exact: true })).toHaveAttribute(
      "aria-busy",
      "false",
    );
}
async function changeLibraryThroughMenu(frame, label) {
  await frame.locator(".library-menu-dropdown-container .dropdown-menu-button").first().click();
  for (const id of ["lib-dropdown--load", "lib-dropdown--export", "lib-dropdown--remove"])
    await expect(frame.getByTestId(id)).toHaveCount(0);
  await frame.getByRole("button", { name: label, exact: true }).click();
  const dialog = frame.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
async function checkDrawingFontReadiness(legacyDocument) {
  fontFixtureText = JSON.stringify(legacyDocument);
  const results = [];
  for (const mode of ["terminal", "timeout"]) {
    const fontContext = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let fontRouteRestored = false;
    const requests = [];
    await fontContext.route("**/*", async (route) => {
      const url = route.request().url();
      if (!url.startsWith(origin + "/")) {
        external.push(url);
        return route.abort();
      }
      if (url.includes("/fonts/Nunito/") && url.endsWith(".woff2")) {
        const entry = { url, outcome: "success" };
        requests.push(entry);
        if (mode === "terminal" && !fontRouteRestored) {
          entry.outcome = "injected-network-failure";
          return route.abort("failed");
        }
        if (mode === "timeout") {
          entry.outcome = "held-until-retry";
          await held;
        }
      }
      return route.continue();
    });
    const fontPage = await fontContext.newPage();
    const expectedNetworkErrors = [];
    fontPage.on("pageerror", (error) => errors.push(error.message));
    fontPage.on("console", (message) => {
      if (message.type() === "error") expectedNetworkErrors.push(message.text());
    });
    try {
      await fontPage.goto(origin + "/fixture?fontlegacy", { waitUntil: "domcontentloaded" });
      await expect.poll(() => fontPage.frames().filter((frame) => frame.url().endsWith("/index.html")).length).toBe(1);
      let fontFrame = fontPage.frames().find((frame) => frame.url().endsWith("/index.html"));
      const retry = () => fontFrame.getByRole("button", { name: "Retry loading drawing font", exact: true });
      const textTool = () =>
        fontFrame
          .getByRole("toolbar", { name: "Drawing tools", exact: true })
          .getByRole("button", { name: "Text", exact: true });
      const notice =
        mode === "terminal"
          ? "The local drawing font failed to load. Close and reopen this drawing to try again."
          : "The local drawing font is still loading. Retry before editing.";
      await expect(fontFrame.getByRole("alert").filter({ hasText: notice })).toBeVisible({ timeout: 8000 });
      await expect(textTool()).toBeDisabled();
      assert.ok(requests.length > 0, "Font fault must reach an actual local font request");
      const before = await documentSnapshot(fontPage);
      assert.equal(before.writes, 0);
      assert.equal(before.text, fontFixtureText, "Unready engine must not stage normalized legacy text");
      const libraryTrigger = fontFrame.getByRole("button", { name: "Library", exact: true });
      if (await libraryTrigger.isDisabled()) {
        await expect(libraryTrigger).toBeDisabled();
        await expect(fontFrame.getByRole("button", { name: "Import library", exact: true })).toHaveCount(0);
      } else {
        await libraryTrigger.click();
        await expect(fontFrame.getByRole("button", { name: "Import library", exact: true })).toBeDisabled();
      }
      await fontFrame.getByRole("button", { name: "Save", exact: true }).click();
      await fontPage.waitForFunction(() => fixture.completedSaves === 1);
      assert.deepEqual(
        await documentSnapshot(fontPage),
        before,
        "Font failure must not change the document during Save",
      );
      await fontPage.screenshot({ path: path.join(output, `font-${mode}-blocked.png`) });
      if (mode === "terminal") {
        await expect(retry()).toHaveCount(0);
        await fontPage.evaluate(() => lifecycle("close"));
        fontRouteRestored = true;
        await fontPage.evaluate(() => {
          const previous = document.querySelector("iframe");
          fixture.frames.delete(previous.contentWindow);
          const next = previous.cloneNode();
          next.title = "Reopened drawing";
          previous.replaceWith(next);
        });
        await expect
          .poll(() => fontPage.frames().filter((frame) => frame.url().endsWith("/index.html")).length)
          .toBe(1);
        fontFrame = fontPage.frames().find((frame) => frame.url().endsWith("/index.html"));
      } else {
        await expect(retry()).toBeEnabled();
        release();
        await retry().focus();
        await expect(retry()).toBeFocused();
        await retry().press("Enter");
      }
      await expect(textTool()).toBeEnabled({ timeout: 8000 });
      await expect(fontFrame.getByRole("alert").filter({ hasText: notice })).toHaveCount(0);
      const afterReady = await documentSnapshot(fontPage);
      await textTool().click();
      await fontFrame.locator(".excalidraw__canvas.interactive").click({ position: { x: 240, y: 240 } });
      await fontFrame.locator("textarea:visible").fill("Recovered font text");
      await fontPage.keyboard.press("Escape");
      await fontPage.waitForFunction(() =>
        JSON.parse(fixture.text).scene.elements.some((element) => element.text === "Recovered font text"),
      );
      const text = await fontPage.evaluate(() =>
        JSON.parse(fixture.text).scene.elements.find((element) => element.text === "Recovered font text"),
      );
      const measured = await fontFrame.evaluate((text) => {
        const context = document.createElement("canvas").getContext("2d");
        context.font = "20px Nunito";
        return context.measureText(text).width;
      }, text.text);
      assert.equal(text.fontFamily, 6);
      assert.ok(Math.abs(text.width - measured) <= 1, "Recovered font must measure text before committing it");
      const afterCreation = await documentSnapshot(fontPage);
      await writeFile(
        path.join(output, `font-${mode}-transactions.json`),
        JSON.stringify({ before, afterReady, afterCreation }, null, 2),
      );
      const committedDocuments = [...afterCreation.history, afterCreation.text]
        .slice(afterReady.history.length + 1)
        .map((value) => JSON.parse(value));
      const normalized = JSON.parse(afterReady.text);
      const hadLegacyFont = normalized.scene.elements.some((element) => element.fontFamily === 2);
      if (hadLegacyFont) {
        normalized.revision++;
        for (const element of normalized.scene.elements) if (element.fontFamily === 2) element.fontFamily = 6;
        assert.deepEqual(
          committedDocuments[0],
          normalized,
          "The only extra post-readiness transaction may normalize legacy font2 to6",
        );
      }
      const expectedCreation = structuredClone(normalized);
      expectedCreation.revision++;
      expectedCreation.scene.elements.push(text);
      assert.deepEqual(
        committedDocuments.at(-1),
        expectedCreation,
        "Text creation must preserve every prior scene field",
      );
      assert.equal(committedDocuments.length, hadLegacyFont ? 2 : 1);
      assert.equal(afterCreation.writes, afterReady.writes + committedDocuments.length);
      await fontPage.screenshot({ path: path.join(output, `font-${mode}-recovered.png`) });
      results.push({
        mode,
        requests,
        expectedNetworkErrors,
        saveWithoutEditing: true,
        legacyFont2TextUnchangedWhileUnavailable: true,
        exactLegacyNormalizationTransactions: hadLegacyFont ? 1 : 0,
        textCreationTransactions: 1,
        recovery:
          mode === "terminal"
            ? "closed and recreated iframe with restored font route"
            : "actual delayed font response then keyboard Retry",
        width: text.width,
        measured,
      });
    } catch (reason) {
      await writeFile(
        path.join(output, `font-${mode}-failure.json`),
        JSON.stringify({ requests, expectedNetworkErrors, alerts: await fontPage.locator("iframe").count() }, null, 2),
      );
      await fontPage.screenshot({ path: path.join(output, `font-${mode}-failure.png`) }).catch(() => {});
      throw reason;
    } finally {
      release();
      await fontContext.close();
    }
  }
  return results;
}

async function checkNonemptyRemountDefaults(page) {
  await page.goto(origin + "/fixture");
  const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await frame.locator(".excalidraw__canvas.interactive").waitFor();
  const textTool = () =>
    frame
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Text", exact: true });
  await textTool().click();
  await frame.locator(".excalidraw__canvas.interactive").click({ position: { x: 200, y: 180 } });
  await frame.locator("textarea:visible").fill("Existing styled text");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() =>
    JSON.parse(fixture.text).scene.elements.some((e) => e.text === "Existing styled text"),
  );
  const old = await page.evaluate(() => {
    const doc = JSON.parse(fixture.text);
    const text = doc.scene.elements[0];
    text.fontFamily = 5;
    text.roughness = 2;
    fixture.text = JSON.stringify(doc);
    fixture.version++;
    fixture.dirty = false;
    fixture.history = [];
    fixture.redo = [];
    return { id: text.id, fontFamily: text.fontFamily, roughness: text.roughness };
  });
  await frame.goto(origin + "/index.html");
  await frame.locator(".excalidraw__canvas.interactive").waitFor();
  await textTool().click();
  await frame.locator(".excalidraw__canvas.interactive").click({ position: { x: 400, y: 400 } });
  await frame.locator("textarea:visible").fill("New text after reopen");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() =>
    JSON.parse(fixture.text).scene.elements.some((e) => e.text === "New text after reopen"),
  );
  const styles = await page.evaluate(() =>
    JSON.parse(fixture.text).scene.elements.map(({ id, text, fontFamily, roughness }) => ({
      id,
      text,
      fontFamily,
      roughness,
    })),
  );
  const existing = styles.find((e) => e.id === old.id);
  const created = styles.find((e) => e.text === "New text after reopen");
  assert.deepEqual({ id: existing.id, fontFamily: existing.fontFamily, roughness: existing.roughness }, old);
  assert.deepEqual({ fontFamily: created.fontFamily, roughness: created.roughness }, { fontFamily: 6, roughness: 0 });
  const textMeasurement = await frame.evaluate(async (text) => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    context.font = "20px Nunito";
    const measured = context.measureText(text).width;
    context.fontKerning = "none";
    return {
      text,
      font: context.font,
      measured,
      measuredWithoutKerning: context.measureText(text).width,
      loaded: document.fonts.check("20px Nunito"),
      fonts: [...document.fonts]
        .filter((font) => font.family.includes("Nunito"))
        .map((font) => ({ family: font.family, status: font.status })),
    };
  }, created.text);
  const storedText = await page.evaluate(() =>
    JSON.parse(fixture.text).scene.elements.find((element) => element.text === "New text after reopen"),
  );
  await page.screenshot({ path: path.join(output, "nonempty-remount-defaults.png") });
  assert.ok(
    Math.abs(storedText.width - textMeasurement.measured) <= 1,
    `New text width ${storedText.width} must match loaded Nunito ${textMeasurement.measured}`,
  );
  const legacyDocument = await page.evaluate(() => JSON.parse(fixture.text));
  legacyDocument.scene.elements[0].fontFamily = 2;
  const fontReadiness = await checkDrawingFontReadiness(legacyDocument);
  return { styles, existingStylesPreserved: true, textMeasurement, storedText, fontReadiness };
}
async function checkLibraryPersistence(page) {
  await page.evaluate(async () => {
    const { record } = await fixture.librarySnapshot();
    await fixture.libraryControl({
      method: "library.put",
      params: { expectedRevision: record.revision, libraryItems: [] },
    });
  });
  await page.goto(origin + "/fixture");
  let frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await frame.locator(".excalidraw__canvas.interactive").waitFor();
  await frame
    .getByRole("toolbar", { name: "Drawing tools", exact: true })
    .getByRole("button", { name: "Rectangle", exact: true })
    .click();
  const canvas = await frame.locator(".excalidraw__canvas.interactive").boundingBox();
  await page.mouse.move(canvas.x + 200, canvas.y + 180);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 340, canvas.y + 260, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
  await frame.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction(() => !fixture.dirty && fixture.completedSaves === 1);
  const drawing = await documentSnapshot(page);
  const selectedRectangle = JSON.parse(drawing.text).scene.elements[0];
  await frame
    .getByRole("toolbar", { name: "Drawing tools", exact: true })
    .getByRole("button", { name: "Select", exact: true })
    .click();
  await frame
    .locator(".excalidraw__canvas.interactive")
    .click({ position: { x: selectedRectangle.x, y: selectedRectangle.y + 10 } });
  await expect
    .poll(async () => {
      const read = await page.evaluate(() =>
        fixture.tool({ method: "scene_read", documentId: "target-0", scope: { kind: "document" } }),
      );
      return read.result?.selection ?? [];
    })
    .toContain(selectedRectangle.id);
  await openLibrary(frame);
  await frame.locator(".library-unit__pulse").click();
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(1);
  await expect(libraryGrid(frame)).toHaveCount(1);
  const added = (await librarySnapshot(page)).record;
  assert.deepEqual(
    await documentSnapshot(page),
    drawing,
    "Adding selected shapes to library must not edit the drawing",
  );
  await frame.goto(origin + "/index.html");
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(1);
  assert.deepEqual((await librarySnapshot(page)).record, added);
  assert.deepEqual(await documentSnapshot(page), drawing, "Hydration must not enter drawing history");
  await page.reload();
  frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(1);
  await page.evaluate(() => fixture.libraryControl({ control: "restart" }));
  await page.reload();
  frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(1);
  assert.deepEqual((await librarySnapshot(page)).record, added);
  const freshContext = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  try {
    await freshContext.route("**/*", (route) =>
      route
        .request()
        .url()
        .startsWith(origin + "/")
        ? route.continue()
        : route.abort(),
    );
    const freshPage = await freshContext.newPage();
    await freshPage.goto(origin + "/fixture");
    const freshFrame = freshPage.frames().find((item) => item.url().endsWith("/index.html"));
    await openLibrary(freshFrame);
    await expect(libraryGrid(freshFrame)).toHaveCount(1);
    assert.equal(await freshPage.evaluate(() => fixture.writes), 0);
  } finally {
    await freshContext.close();
  }
  const emptyDrawing = await documentSnapshot(page);
  const shape = added.libraryItems[0].elements[0];
  const item = (id) => ({
    id,
    status: "unpublished",
    created: Date.now(),
    elements: [{ ...shape, id: `${id}-shape` }],
  });
  await page.evaluate(() => {
    fixture.libraryBroadcastMode = "before";
    fixture.libraryReplyDelay = 40;
  });
  await importFixtureLibrary(page, frame, item("persist-import"));
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(2);
  await expect(libraryGrid(frame)).toHaveCount(2);
  assert.deepEqual(await documentSnapshot(page), emptyDrawing);
  await libraryGrid(frame)
    .first()
    .click({ modifiers: ["Shift"] });
  await changeLibraryThroughMenu(frame, "Remove");
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(1);
  await expect(libraryGrid(frame)).toHaveCount(1);
  const removed = (await librarySnapshot(page)).record;
  await frame.goto(origin + "/index.html");
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(1);
  assert.deepEqual((await librarySnapshot(page)).record, removed);
  await changeLibraryThroughMenu(frame, "Reset library");
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(0);
  const cleared = (await librarySnapshot(page)).record;
  await frame.goto(origin + "/index.html");
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(0);
  assert.deepEqual((await librarySnapshot(page)).record, cleared);
  assert.deepEqual(
    await documentSnapshot(page),
    emptyDrawing,
    "Import/remove/clear/remount must leave document history and dirty state unchanged",
  );
  await page.evaluate(() => {
    fixture.libraryBroadcastMode = "after";
    fixture.libraryReplyDelay = 0;
  });
  await importFixtureLibrary(page, frame, item("shared-base"));
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(1);
  await page.evaluate(() => {
    const first = document.querySelector("iframe");
    first.style.height = "50vh";
    const second = first.cloneNode();
    second.title = "Library peer";
    document.body.append(second);
  });
  await page.waitForFunction(() => fixture.frames.size === 2);
  const peer = page.frames().filter((item) => item.url().endsWith("/index.html"))[1];
  await openLibrary(peer);
  await expect(libraryGrid(peer)).toHaveCount(1);
  const beforeBroadcast = (await librarySnapshot(page)).record.revision;
  await importFixtureLibrary(page, frame, item("shared-next"));
  await expect(libraryGrid(peer)).toHaveCount(2);
  assert.equal(
    (await librarySnapshot(page)).record.revision,
    beforeBroadcast + 1,
    "Peer hydration must not echo a write",
  );
  await page.evaluate(() => {
    fixture.libraryDropTargets = ["target-1"];
  });
  await importFixtureLibrary(page, frame, item("committed-other"));
  await expect(libraryGrid(frame)).toHaveCount(3);
  const committed = (await librarySnapshot(page)).record;
  await importFixtureLibrary(page, peer, item("stale-local"), false);
  await expect(peer.getByRole("button", { name: "Reload saved library", exact: true })).toBeVisible();
  assert.deepEqual((await librarySnapshot(page)).record, committed, "Stale frame cannot overwrite committed library");
  assert.ok((await librarySnapshot(page)).log.some((entry) => entry.error === "stale"));
  const savesBeforeConflict = await page.evaluate(() => fixture.completedSaves);
  await peer.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction((count) => fixture.completedSaves === count + 1, savesBeforeConflict);
  await openLibrary(peer, false);
  await expect(peer.getByRole("button", { name: "Reload saved library", exact: true })).toBeVisible();

  const beforeReloadCalls = await libraryCallCounts(page, "target-1");
  await peer.getByRole("button", { name: "Reload saved library", exact: true }).click();
  await openLibrary(peer);
  assert.deepEqual(
    await libraryCallCounts(page, "target-1"),
    { get: beforeReloadCalls.get + 1, put: beforeReloadCalls.put },
    "Pointer Reload must dispatch once",
  );
  await expect(libraryGrid(peer)).toHaveCount(3);
  await expect(peer.getByRole("button", { name: "Reload saved library", exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    fixture.libraryDropTargets = [];
  });
  const beforeFailure = (await librarySnapshot(page)).record;
  await page.evaluate(() => fixture.libraryControl({ control: "fault", operation: "put", code: "denied" }));
  await importFixtureLibrary(page, frame, item("retry-local"), false);
  await expect(frame.getByRole("button", { name: "Retry library save", exact: true })).toBeVisible();
  assert.deepEqual(
    (await librarySnapshot(page)).record,
    beforeFailure,
    "Failed persistence must preserve stored items",
  );
  const savedBefore = await page.evaluate(() => fixture.completedSaves);
  await frame.getByRole("button", { name: "Save", exact: true }).click();
  await page.waitForFunction((count) => fixture.completedSaves === count + 1, savedBefore);
  await openLibrary(frame, false);
  await expect(frame.getByRole("button", { name: "Retry library save", exact: true })).toBeVisible();
  const closeAttempt = await page.evaluate(() =>
    lifecycle("close").then(
      () => ({ rejected: false }),
      (reason) => ({ rejected: true, message: reason.message }),
    ),
  );
  assert.equal(closeAttempt.rejected, true, "Close must veto unsaved library data");
  await expect(frame.locator(".excalidraw__canvas.interactive")).toBeVisible();
  assert.deepEqual((await librarySnapshot(page)).record, beforeFailure);

  const beforeRetryCalls = await libraryCallCounts(page, "target-0");
  await frame.getByRole("button", { name: "Retry library save", exact: true }).click();
  await expect.poll(async () => (await librarySnapshot(page)).record.libraryItems.length).toBe(4);
  await expect(libraryGrid(peer)).toHaveCount(4);
  await expect(frame.getByRole("button", { name: "Retry library save", exact: true })).toHaveCount(0);
  assert.deepEqual(
    await libraryCallCounts(page, "target-0"),
    { get: beforeRetryCalls.get + 1, put: beforeRetryCalls.put + 1 },
    "Pointer Retry must dispatch one readback and one write",
  );
  const beforeBadLoad = (await librarySnapshot(page)).record;
  const puts = (await librarySnapshot(page)).log.filter((entry) => entry.method === "library.put").length;
  await page.evaluate(() => fixture.libraryControl({ control: "fault", operation: "get", code: "invalid" }));
  await frame.goto(origin + "/index.html");
  await openLibrary(frame, false);
  await expect(frame.getByRole("button", { name: "Retry loading library", exact: true })).toBeVisible();
  await expect(frame.getByRole("button", { name: "Import library", exact: true })).toBeDisabled();
  assert.deepEqual((await librarySnapshot(page)).record, beforeBadLoad);
  assert.equal(
    (await librarySnapshot(page)).log.filter((entry) => entry.method === "library.put").length,
    puts,
    "Failed hydration must not persist an empty library",
  );
  const beforeLoadRetryCalls = await libraryCallCounts(page, "target-0");
  await frame.getByRole("button", { name: "Retry loading library", exact: true }).click();
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(4);
  assert.deepEqual(
    await libraryCallCounts(page, "target-0"),
    { get: beforeLoadRetryCalls.get + 1, put: beforeLoadRetryCalls.put },
    "Pointer load Retry must dispatch once",
  );
  for (const key of ["Enter", "Space"]) {
    await page.evaluate(() => fixture.libraryControl({ control: "fault", operation: "get", code: "failed" }));
    await frame.goto(origin + "/index.html");
    await openLibrary(frame, false);
    const retry = frame.getByRole("button", { name: "Retry loading library", exact: true });
    await expect(retry).toBeVisible();
    const beforeKeyboardRetry = await libraryCallCounts(page, "target-0");
    await retry.focus();
    await expect(retry).toBeFocused();
    await retry.press(key);
    await openLibrary(frame);
    await expect(libraryGrid(frame)).toHaveCount(4);
    assert.deepEqual(
      await libraryCallCounts(page, "target-0"),
      { get: beforeKeyboardRetry.get + 1, put: beforeKeyboardRetry.put },
      `${key} Retry must preserve native activation and dispatch once`,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const narrowSidebar = frame.locator(".default-sidebar");
  if ((await narrowSidebar.getAttribute("class")).includes("sidebar--docked"))
    await narrowSidebar.locator(".sidebar__dock").click();
  await expect(narrowSidebar).not.toHaveClass(/sidebar--docked/);
  const narrowBounds = await narrowSidebar.boundingBox();
  assert.ok(
    narrowBounds.x >= 0 && narrowBounds.x + narrowBounds.width <= 390,
    "Undocked notice panel must fit the narrow split",
  );
  await frame.getByRole("button", { name: "Save", exact: true }).click();
  await expect(frame.locator(".default-sidebar")).toHaveCount(0);
  await openLibrary(frame);
  await expect(libraryGrid(frame)).toHaveCount(4);
  await page.setViewportSize({ width: 1400, height: 1000 });
  assert.deepEqual((await librarySnapshot(page)).record, beforeBadLoad);
  assert.deepEqual(
    await documentSnapshot(page),
    emptyDrawing,
    "Library broadcasts/conflicts/retries must not touch documents",
  );
  await page.screenshot({ path: path.join(output, "library-persistence-splits.png") });
  return {
    backend: "file-backed fixture with CAS and simulated restart; not Rust/native persistence",
    addImportRemoveClear: true,
    iframePageAndContextRemount: true,
    restartFromFixtureFile: true,
    notificationsBeforeAndAfterReply: true,
    staleExplicitReload: true,
    failedSaveRetryPreservesData: true,
    documentSaveIndependentOfLibraryError: true,
    closeVetoKeepsLiveFrame: true,
    failedLoadDoesNotClear: true,
    noDocumentHistoryOrDirtyChanges: true,
    pointerNoticeActionsDispatchOnce: true,
    keyboardNoticeActivation: ["Enter", "Space"],
    outsideNoticeDismissesUndockedSidebar: true,
    revision: beforeBadLoad.revision,
  };
}

async function checkDocumentSaveErrors(page) {
  await page.goto(origin + "/fixture");
  const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await frame.locator(".excalidraw__canvas.interactive").waitFor();
  const save = frame.getByRole("button", { name: "Save", exact: true });
  const failure = frame.getByRole("alert").filter({ hasText: "The operation could not be completed." });
  for (const [index, code] of ["failed", "fixture-current-failure"].entries()) {
    await page.evaluate((code) => {
      fixture.documentSaveError = { code, message: `Fixture ${code}` };
    }, code);
    if (index === 0) await save.click();
    else {
      await save.focus();
      await save.press("Meta+s");
    }
    await page.waitForFunction((count) => fixture.documentSaveAttempts === count, index + 1);
    await expect(failure).toBeVisible();
    assert.equal(await page.evaluate(() => fixture.completedSaves), 0);
  }
  await save.click();
  await page.waitForFunction(() => fixture.completedSaves === 1 && !fixture.dirty);
  await expect(failure).toHaveCount(0);
  assert.equal(await page.evaluate(() => fixture.writes), 0, "Successful clean Save must not invent an edit");
  await page.evaluate(() => {
    fixture.recoveryFault = { method: "recovery.checkpoint", code: "failed", message: "Fixture recovery write failed" };
  });
  await frame
    .getByRole("toolbar", { name: "Drawing tools", exact: true })
    .getByRole("button", { name: "Rectangle", exact: true })
    .click();
  const canvas = await frame.locator(".excalidraw__canvas.interactive").boundingBox();
  await page.mouse.move(canvas.x + 200, canvas.y + 180);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 340, canvas.y + 260, { steps: 4 });
  await page.mouse.up();
  const recovery = frame
    .getByRole("alert")
    .filter({ hasText: "The recovery copy could not be saved. Export a copy before closing." });
  await expect(recovery).toBeVisible();
  await save.focus();
  await save.press("Meta+s");
  await page.waitForFunction(() => fixture.completedSaves === 2 && !fixture.dirty);
  await expect(recovery).toBeVisible();
  assert.equal(await page.evaluate(() => JSON.parse(fixture.text).scene.elements.length), 1);
  await page.screenshot({ path: path.join(output, "save-operation-error-scope.png") });
  return {
    injectedFailuresVisible: true,
    toolbarAndKeyboardSave: true,
    cleanAcknowledgedRetryClearsPriorSaveError: true,
    recoveryErrorPreserved: true,
    nativeRootCauseNotClaimed: true,
  };
}

async function checkRecentFailureRecovery(page) {
  await page.goto(origin + "/fixture?home&recents-fail");
  const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await expect(frame.getByRole("alert")).toContainText("Recent drawings could not be loaded.");
  const retry = frame.getByRole("button", { name: "Retry loading recent drawings", exact: true });
  await expect(retry).toBeEnabled();
  await expect(frame.getByText("No recent drawings", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: path.join(output, "home-recents-failed.png") });
  await page.evaluate(() => {
    fixture.recentsFail = false;
    fixture.recentListGate = new Promise((resolve) => {
      fixture.releaseRecentList = resolve;
    });
  });
  const before = await page.evaluate(() => fixture.recentLists);
  await retry.click();
  await expect(retry).toBeDisabled();
  await expect(retry).toHaveAttribute("aria-busy", "true");
  await page.waitForFunction((before) => fixture.recentLists === before + 1, before);
  await page.evaluate(() => {
    fixture.recentListGate = null;
    fixture.releaseRecentList();
  });
  await expect(retry).toHaveCount(0);
  await expect(frame.getByRole("alert")).toHaveCount(0);
  const firstPath = await page.evaluate(() => fixture.recents[0].path);
  const firstRow = frame.getByRole("button", { name: firstPath, exact: true });
  await expect(firstRow).toBeVisible();
  await page.evaluate(() => {
    fixture.recentsFail = true;
    document
      .querySelector("iframe")
      .contentWindow.postMessage({ tag: "openidea-view", text: JSON.stringify({ event: "recents.changed" }) }, "*");
  });
  await expect(retry).toBeVisible();
  await expect(firstRow).toBeVisible();
  await expect(frame.getByText("No recent drawings", { exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    fixture.recentsFail = false;
    fixture.recentListGate = new Promise((resolve) => {
      fixture.releaseRecentList = resolve;
    });
  });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect(retry).toBeDisabled();
  await expect(firstRow).toBeVisible();
  await page.evaluate(() => {
    fixture.recentListGate = null;
    fixture.releaseRecentList();
  });
  await expect(retry).toHaveCount(0);
  await page.evaluate(() => {
    fixture.recentOpenFail = true;
  });
  await firstRow.click();
  await expect(frame.getByRole("alert")).toHaveText("Could not open this drawing. Try again or use Open drawing.");
  await expect(firstRow).toBeEnabled();
  await expect(frame.getByText("This drawing is no longer available in this project.", { exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    fixture.recentOpenFail = false;
  });
  await firstRow.click();
  await page.waitForFunction(() => fixture.openedRecents.includes("recent-0"));
  await expect(frame.getByRole("alert")).toHaveCount(0);
  await page.screenshot({ path: path.join(output, "home-recents-recovered.png") });
  return {
    initialFailureIsNotEmpty: true,
    retryBusyDisablesControl: true,
    retainedRowsDuringFailureAndRetry: true,
    keyboardRetry: true,
    transientOpenNotMissingFile: true,
  };
}

async function checkSidebarThemeMetrics(page) {
  await page.goto(origin + "/fixture");
  const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
  await openLibrary(frame);
  const storedItems = (await librarySnapshot(page)).record.libraryItems.length;
  await expect(libraryGrid(frame)).toHaveCount(storedItems);
  if (storedItems) await changeLibraryThroughMenu(frame, "Reset library");
  await expect(libraryGrid(frame)).toHaveCount(0);
  const samples = [];
  for (const dark of [true, false])
    for (const compact of [false, true])
      for (const width of [900, 390]) {
        await page.setViewportSize({ width, height: 700 });
        await page.evaluate(
          ({ dark, compact }) => {
            document.documentElement.dataset.theme = dark ? "dark" : "light";
            document.documentElement.toggleAttribute("data-compact", compact);
            const probe = document.createElement("span");
            document.body.append(probe);
            const vars = {};
            for (const [dest, token] of Object.entries(themeColors)) {
              probe.style.color = "var(" + token + ")";
              vars[dest] = getComputedStyle(probe).color;
            }
            for (const [dest, token] of Object.entries(themeMetrics))
              vars[dest] = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
            probe.remove();
            fixture.theme = { dark, vars };
            for (const f of fixture.frames.values())
              f.window.postMessage({ tag: "openidea-view", theme: fixture.theme }, "*");
          },
          { dark, compact },
        );
        await openLibrary(frame);
        const empty = frame.locator(".library-menu-items__no-items__label");
        await expect(empty).toBeVisible();
        const expected = await frame.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          const probe = document.createElement("span");
          document.body.append(probe);
          probe.style.fontFamily = "var(--openidea-font-ui)";
          probe.style.color = "var(--openidea-fg-muted)";
          probe.style.backgroundColor = "var(--openidea-bg-input)";
          const s = getComputedStyle(probe);
          const result = {
            font: s.fontFamily,
            muted: s.color,
            input: s.backgroundColor,
            field: parseFloat(root.getPropertyValue("--openidea-field-height")),
            small: parseFloat(root.getPropertyValue("--openidea-font-size-small")),
            tiny: parseFloat(root.getPropertyValue("--openidea-font-size-tiny")),
          };
          probe.style.color = "var(--openidea-focus-ring)";
          result.focus = getComputedStyle(probe).color;
          probe.remove();
          return result;
        });
        await expect(empty).toHaveCSS("font-family", expected.font);
        await expect(empty).toHaveCSS("font-size", expected.small + "px");
        await expect(empty).toHaveCSS("color", expected.muted);
        await expect(empty).toHaveCSS("font-weight", "400");
        const item = {
          id: "token-item",
          status: "unpublished",
          created: 0,
          elements: [
            {
              id: "token-shape",
              type: "rectangle",
              x: 0,
              y: 0,
              width: 80,
              height: 40,
              angle: 0,
              strokeColor: "#1e1e1e",
              backgroundColor: "transparent",
              fillStyle: "solid",
              strokeWidth: 1,
              strokeStyle: "solid",
              roughness: 0,
              opacity: 100,
              groupIds: [],
              frameId: null,
              roundness: null,
              seed: 1,
              version: 1,
              versionNonce: 1,
              isDeleted: false,
              boundElements: null,
              updated: 0,
              link: null,
              locked: false,
            },
          ],
        };
        await importFixtureLibrary(page, frame, item);
        await expect(libraryGrid(frame)).toHaveCount(1);
        const heading = frame.locator(".library-menu-items-container__header").filter({ hasText: "Personal Library" });
        await expect(heading).toHaveCSS("font-family", expected.font);
        await expect(heading).toHaveCSS("font-size", expected.tiny + "px");
        await expect(heading).toHaveCSS("font-weight", "500");
        await expect(heading).toHaveCSS("color", expected.muted);
        const menu = frame.getByRole("button", { name: "Menu", exact: true });
        await expect(menu).toHaveAttribute("aria-haspopup", "menu");
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        const buttonHeight = await frame.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue("--openidea-button-height").trim(),
        );
        await expect(menu).toHaveCSS("height", buttonHeight);
        await menu.focus();
        await page.keyboard.press("Enter");
        await expect(menu).toHaveAttribute("aria-expanded", "true");
        await expect(frame.getByRole("button", { name: "Reset library", exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        const name = (dark ? "dark" : "light") + "-" + (compact ? "compact" : "normal") + "-" + width;
        await page.screenshot({ path: path.join(output, "tokens-" + name + "-library.png") });
        await frame.locator(".default-sidebar").getByRole("tab").nth(0).click();
        const field = frame.locator(".layer-ui__search-header .ExcTextField__input");
        const input = field.locator("input");
        await expect(field).toHaveCSS("height", expected.field + "px");
        await expect(field).toHaveCSS("background-color", expected.input);
        await expect(input).toHaveCSS("font-family", expected.font);
        await expect(input).toHaveCSS("font-size", expected.small + "px");
        await input.focus();
        await expect(field).toHaveCSS("outline-width", "2px");
        await expect(field).toHaveCSS("outline-style", "solid");
        await expect(field).toHaveCSS("outline-color", expected.focus);
        const geometry = await frame.evaluate(() => {
          const f = document.querySelector(".layer-ui__search-header .ExcTextField__input");
          const r = f.getBoundingClientRect();
          return {
            width: innerWidth,
            scroll: Math.max(document.body.scrollWidth, document.documentElement.scrollWidth),
            left: r.left,
            right: r.right,
            height: r.height,
          };
        });
        assert.ok(
          geometry.scroll <= width + 1 && geometry.left >= 0 && geometry.right <= width + 1,
          JSON.stringify(geometry),
        );
        await page.screenshot({ path: path.join(output, "tokens-" + name + "-search.png") });
        samples.push({ dark, compact, width, expected, geometry });
        await frame.locator(".default-sidebar").getByRole("tab").nth(1).click();
        await changeLibraryThroughMenu(frame, "Reset library");
        await expect(libraryGrid(frame)).toHaveCount(0);
      }
  assert.equal(await page.evaluate(() => fixture.writes), 0, "Library chrome and search must not edit the drawing");
  return samples;
}

const report = {
  evidence:
    "Chromium with real packaged Excalidraw and production frame bridge; document/native dialogs, durable storage and project recents are fixtures. Not native or release qualification.",
  startedAt: new Date().toISOString(),
  checks: {},
};
try {
  if (headerOnly) {
    report.checks.header = await checkHeaderFlow(page, origin, output, headerOnly !== "before");
  } else {
    await page.goto(origin + "/fixture");
    const frame = page.frames().find((item) => item.url().endsWith("/index.html"));
    await frame.locator(".excalidraw__canvas.interactive").waitFor({ timeout: 30_000 });
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => fixture.writes), 0, "Opening a blank document must not dirty it");
    report.checks.mountWithoutDirtying = true;
    const toolbar = frame.getByRole("banner", { name: "Atelier", exact: true });
    const palette = await toolbar.evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      foreground: getComputedStyle(element).color,
    }));
    const expected = await page.evaluate(() => fixture.theme.vars["--openidea-bg-header"]);
    assert.equal(palette.background, expected);
    const luminance = (rgb) =>
      rgb
        .match(/[\d.]+/g)
        .slice(0, 3)
        .map(Number)
        .map((v) => {
          if (!rgb.startsWith("color(")) v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (luminance(palette.foreground) + 0.05) / (luminance(palette.background) + 0.05);
    assert.ok(contrast > 4.5);
    report.checks.hostThemeTokens = { ...palette, contrast };
    await checkChromeMenus(frame, page);
    report.checks.chromeMenuKeyboardAndDismissal = true;
    const drawingTools = frame.getByRole("toolbar", { name: "Drawing tools", exact: true });
    const selectTool = drawingTools.getByRole("button", { name: "Select", exact: true });
    await selectTool.focus();
    await page.keyboard.press("ArrowRight");
    await expect(drawingTools.getByRole("button", { name: "Hand", exact: true })).toBeFocused();
    await page.keyboard.press("End");
    await expect(drawingTools.getByRole("button", { name: "Image", exact: true })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(selectTool).toBeFocused();
    report.checks.toolstripKeyboard = true;
    const resetZoom = frame.getByRole("button", { name: "Reset zoom", exact: true });
    await expect(resetZoom).toHaveText("100%");
    await frame.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect(resetZoom).not.toHaveText("100%");
    await resetZoom.click();
    await expect(resetZoom).toHaveText("100%");
    await frame.getByRole("button", { name: "Zoom out", exact: true }).click();
    await expect(resetZoom).not.toHaveText("100%");
    await resetZoom.click();
    await expect(resetZoom).toHaveText("100%");
    assert.equal(await page.evaluate(() => fixture.writes), 0, "Viewport changes must not edit the scene");
    report.checks.publicViewportControls = true;
    const rectangle = drawingTools.getByRole("button", { name: "Rectangle", exact: true });
    await rectangle.click();
    await expect(rectangle).toHaveAttribute("aria-pressed", "true");
    await expect(drawingTools.getByRole("button", { name: "Select", exact: true })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const propertiesButton = frame.getByRole("button", { name: "Shape properties", exact: true });
    await propertiesButton.click();
    const properties = frame.getByRole("dialog", { name: "Shape properties", exact: true });
    await properties.getByRole("spinbutton", { name: "Stroke width", exact: true }).fill("3");
    const opacity = properties.getByRole("slider", { name: "Opacity", exact: true });
    await opacity.focus();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await expect(opacity).toHaveValue("90");
    await page.keyboard.press("Escape");
    await expect(properties).toHaveCount(0);
    await expect(propertiesButton).toBeFocused();
    assert.equal(await page.evaluate(() => fixture.writes), 0, "Changing defaults must not edit a blank scene");
    await page.mouse.move(700, 450);
    await page.mouse.down();
    await page.mouse.move(900, 600, { steps: 10 });
    assert.equal(await page.evaluate(() => fixture.writes), 0, "Pointer moves must not create host transactions");
    await page.mouse.up();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
    assert.equal(await page.evaluate(() => fixture.writes), 1);
    report.checks.oneGestureOneTransaction = true;
    assert.equal(await page.evaluate(() => JSON.parse(fixture.text).scene.elements[0].type), "rectangle");
    report.checks.publicToolbarToolSelection = true;
    const drawnProperties = await page.evaluate(() => {
      const shape = JSON.parse(fixture.text).scene.elements[0];
      return { strokeWidth: shape.strokeWidth, opacity: shape.opacity, roughness: shape.roughness };
    });
    assert.deepEqual(drawnProperties, { strokeWidth: 3, opacity: 90, roughness: 0 });
    report.checks.publicShapeProperties = true;
    await page.keyboard.press("Meta+z");
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 0);
    assert.equal(await page.evaluate(() => fixture.writes), 1, "Undo must not append a renderer edit");
    report.checks.hostUndo = true;
    await page.keyboard.press("Meta+Shift+z");
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
    report.checks.hostRedo = true;
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(() => fixture.writes),
      1,
      "History restoration must not echo a normalization edit",
    );
    const base = await page.evaluate(() => ({ generation: fixture.generation, version: fixture.version }));
    const proposed = await page.evaluate(
      (base) =>
        fixture.tool({
          method: "scene_propose",
          documentId: "target-0",
          base,
          scope: { kind: "document" },
          operations: [
            {
              op: "create",
              element: {
                id: "ai-label",
                type: "text",
                text: "Offline Atelier",
                x: 500,
                y: 250,
                fontSize: 24,
                fontFamily: 5,
                roughness: 2,
              },
            },
          ],
        }),
      base,
    );
    assert.ok(proposed.result, JSON.stringify(proposed));
    await frame.getByRole("button", { name: "Apply proposal", exact: true }).click();
    await page.waitForFunction(() =>
      JSON.parse(fixture.text).scene.elements.some((element) => element.id === "ai-label"),
    );
    assert.equal(await page.evaluate(() => fixture.writes), 2);
    report.checks.approvedProposalOneTransaction = true;
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => fixture.writes), 2);
    await frame.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 1);
    assert.equal(await page.evaluate(() => fixture.writes), 2);
    await frame.getByRole("button", { name: "Redo", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 2);
    report.checks.oneStepProposalUndo = true;
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => !fixture.dirty);
    report.checks.saveDrains = true;
    await page.waitForFunction(
      () => fixture.recentRecords.includes("opened") && fixture.recentRecords.includes("saved"),
    );
    report.checks.fixtureRecentLifecycleRecords = true;
    await menuAction(frame, "Export", "Export SVG");
    await page.waitForFunction(() => fixture.saved.length > 0);
    const saved = await page.evaluate(() => fixture.saved[0]);
    assert.ok(new TextDecoder().decode(Uint8Array.from(saved.bytes)).includes("<svg"));
    report.checks.svgExport = true;
    await menuAction(frame, "Export", "Export PNG");
    await page.waitForFunction(() => fixture.saved.length === 2);
    assert.deepEqual(
      (await page.evaluate(() => fixture.saved[1].bytes)).slice(0, 8),
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
    report.checks.pngExport = true;
    await menuAction(frame, "Export", "Export Excalidraw");
    await page.waitForFunction(() => fixture.saved.length === 3);
    const interoperable = await page.evaluate(() =>
      JSON.parse(new TextDecoder().decode(Uint8Array.from(fixture.saved[2].bytes))),
    );
    assert.equal(interoperable.type, "excalidraw");
    assert.equal(interoperable.version, 2);
    await page.evaluate(() => {
      fixture.nextImport = { name: "roundtrip.excalidraw", data: Uint8Array.from(fixture.saved[2].bytes) };
    });
    await menuAction(frame, "Document menu", "Import drawing");
    await page.waitForFunction(() =>
      JSON.parse(fixture.text).provenance.some((entry) => entry.format === "excalidraw"),
    );
    assert.equal(await page.evaluate(() => JSON.parse(fixture.text).scene.elements.length), 2);
    report.checks.excalidrawRoundtrip = true;
    const beforeReload = await page.evaluate(() => fixture.writes);
    await frame.goto(origin + "/index.html");
    await frame.locator(".excalidraw__canvas.interactive").waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => fixture.writes), beforeReload);
    const read = await page.evaluate(() =>
      fixture.tool({ method: "scene_read", documentId: "target-0", scope: { kind: "document" } }),
    );
    assert.equal(read.result.elements.length, 2);
    const styled = read.result.elements.find((element) => element.id === "ai-label");
    assert.equal(styled.fontFamily, 5, "Existing text fonts must survive the new drawing defaults");
    assert.equal(styled.roughness, 2, "Existing hand-drawn styles must survive the new drawing defaults");
    report.checks.persistedStylesPreserved = true;
    report.checks.fixtureReopen = true;
    await frame.locator(".excalidraw__canvas.interactive").click({ position: { x: 1100, y: 500 } });
    await page.keyboard.press("Meta+a");
    await page.keyboard.press("Meta+c");
    await page.waitForFunction(() => fixture.clipboard.length > 0);
    const copied = await page.evaluate(() => fixture.clipboard);
    assert.equal(JSON.parse(copied).elements.length, 2);
    await frame.evaluate((text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, copied);
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 4);
    report.checks.shapeClipboardViaBridgeAndPasteEvent = true;
    await page.evaluate(() => {
      const first = document.querySelector("iframe");
      first.style.height = "50vh";
      const second = first.cloneNode();
      second.title = "Atelier split";
      document.body.append(second);
    });
    await page.waitForFunction(() => fixture.frames.size === 2);
    const other = page.frames().filter((item) => item.url().endsWith("/index.html"))[1];
    await other.locator(".excalidraw__canvas.interactive").waitFor();
    const splitRead = await page.evaluate(() =>
      fixture.tool({ method: "scene_read", documentId: "target-1", scope: { kind: "document" } }),
    );
    assert.equal(splitRead.result.elements.length, 4);
    const leftRead = await page.evaluate(() =>
      fixture.tool({ method: "scene_read", documentId: "target-0", scope: { kind: "document" } }),
    );
    assert.ok(leftRead.result.selection.length > 0);
    assert.equal(splitRead.result.selection.length, 0);
    const wrongSelection = await page.evaluate(
      (ids) => fixture.tool({ method: "scene_read", documentId: "target-1", scope: { kind: "selection", ids } }),
      leftRead.result.selection,
    );
    assert.equal(wrongSelection.error.code, "invalid-scope");
    report.checks.splitIdentityAndSelection = true;
    await other.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements.length === 2);
    const mirrored = await page.evaluate(() =>
      fixture.tool({ method: "scene_read", documentId: "target-0", scope: { kind: "document" } }),
    );
    assert.equal(mirrored.result.elements.length, 2);
    report.checks.splitSharedUndo = true;
    await page.evaluate(() => {
      const frames = document.querySelectorAll("iframe");
      fixture.frames.delete(frames[1].contentWindow);
      frames[1].remove();
      frames[0].style.height = "100vh";
    });
    report.fonts = await frame.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family);
    });
    assert.ok(report.fonts.some((font) => font.includes("Excalifont")));
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    report.consoleErrors = consoleErrors;
    assert.deepEqual(consoleErrors, []);
    report.checks.offlineFonts = true;
    report.checks.opaqueSandbox = await frame.evaluate(() => {
      try {
        return parent.document === null;
      } catch (error) {
        return error.name === "SecurityError";
      }
    });
    assert.equal(report.checks.opaqueSandbox, true);
    const finalPalette = await frame.getByRole("banner", { name: "Atelier", exact: true }).evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      foreground: getComputedStyle(element).color,
    }));
    assert.equal(finalPalette.background, expected);
    assert.equal(finalPalette.foreground, palette.foreground);
    report.checks.themeAfterReload = finalPalette;
    await page.screenshot({ path: path.join(output, "editor.png") });
    report.checks.compactChromeResponsive = [];
    const writesBeforeLayout = await page.evaluate(() => fixture.writes);
    for (const [width, height] of [
      [1400, 1000],
      [640, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      await frame.getByRole("toolbar", { name: "Drawing tools", exact: true }).waitFor();
      await frame.getByRole("button", { name: "Fit drawing", exact: true }).click();
      await page.waitForTimeout(150);
      const layout = await chromeLayout(frame);
      assert.ok(layout.documentWidth <= width + 1, JSON.stringify(layout));
      assert.deepEqual(layout.outside, [], JSON.stringify(layout));
      assert.deepEqual(layout.stockControls, [], "The canvas must not show duplicate stock toolbars or menus");
      assert.deepEqual(layout.stockFocusable, [], "Hidden stock Library controls must not receive keyboard focus");
      const screenshot = path.join(output, `editor-${width}.png`);
      await page.screenshot({ path: screenshot });
      report.checks.compactChromeResponsive.push({ width, height, ...layout, screenshot });
    }
    assert.equal(
      await page.evaluate(() => fixture.writes),
      writesBeforeLayout,
      "Fitting resized viewports must not edit the scene",
    );
    report.checks.publicFitToViewport = true;
    await frame.getByRole("button", { name: "Shape properties", exact: true }).click();
    const narrowProperties = await chromeLayout(frame);
    assert.deepEqual(narrowProperties.outside, [], JSON.stringify(narrowProperties));
    await page.screenshot({ path: path.join(output, "editor-390-properties.png") });
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1400, height: 1000 });
    await page.goto(origin + "/fixture?home");
    const home = page.frames().find((item) => item.url().endsWith("/index.html"));
    await home.getByRole("heading", { name: "Recent drawings", exact: true }).waitFor();
    assert.equal(await home.locator(".excalidraw__canvas.interactive").count(), 0);
    report.checks.explicitHomeView = true;
    const recentPaths = await page.evaluate(() => fixture.recents.map((item) => item.path));
    await home.getByRole("button", { name: recentPaths[0], exact: true }).waitFor();
    const renderedPaths = await home
      .getByRole("button")
      .evaluateAll(
        (buttons, paths) =>
          buttons.map((button) => button.getAttribute("aria-label")).filter((label) => paths.includes(label)),
        recentPaths,
      );
    assert.deepEqual(renderedPaths, recentPaths, "Home must retain the project backend's recent order");
    const search = home.getByRole("searchbox", { name: "Find drawing", exact: true });
    await search.fill("architecture");
    await expect(home.getByRole("button", { name: recentPaths[0], exact: true })).toBeVisible();
    await expect(home.getByRole("button", { name: recentPaths[1], exact: true })).toHaveCount(0);
    await search.fill("missing");
    await expect(home.getByRole("button", { name: recentPaths[3], exact: true })).toBeDisabled();
    await search.fill("");
    await home.getByRole("button", { name: recentPaths[0], exact: true }).click();
    await page.waitForFunction(() => fixture.openedRecents.includes("recent-0"));
    await home.getByRole("button", { name: "New drawing", exact: true }).click();
    await home.getByRole("button", { name: "Open drawing", exact: true }).click();
    await page.waitForFunction(
      () => fixture.commands.includes("command.create") && fixture.commands.includes("command.open"),
    );
    const priorLists = await page.evaluate(() => fixture.recentLists);
    await page.evaluate(() => {
      fixture.recents.unshift({
        id: "recent-added",
        path: "Newly saved.atelier.json",
        openedAt: Date.now(),
        savedAt: Date.now(),
        available: true,
      });
      document
        .querySelector("iframe")
        .contentWindow.postMessage({ tag: "openidea-view", text: JSON.stringify({ event: "recents.changed" }) }, "*");
    });
    await expect(home.getByRole("button", { name: "Newly saved.atelier.json", exact: true })).toBeVisible();
    assert.ok((await page.evaluate(() => fixture.recentLists)) > priorLists);
    report.checks.fixtureRecentHome = {
      ordered: true,
      filtered: true,
      missingDisabled: true,
      opensOpaqueId: true,
      commandDispatch: true,
      eventRefresh: true,
    };
    report.homeScreenshots = [];
    for (const [width, height] of [
      [1400, 1000],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const size = await home.evaluate(() => ({
        width: innerWidth,
        scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      }));
      assert.ok(size.scroll <= size.width + 1, JSON.stringify(size));
      const screenshot = path.join(output, `home-${width}.png`);
      await page.screenshot({ path: screenshot });
      report.homeScreenshots.push(screenshot);
    }
    await page.setViewportSize({ width: 1400, height: 1000 });
    report.checks.recentFailureRecovery = await checkRecentFailureRecovery(page);
    await page.goto(origin + "/fixture?busy");
    const joining = page.frames().find((item) => item.url().endsWith("/index.html"));
    await joining.locator(".excalidraw__canvas.interactive").waitFor();
    assert.equal(await joining.getByRole("heading", { name: "Recent drawings", exact: true }).count(), 0);
    report.checks.busyStartupRetries = true;
    await joining
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Text", exact: true })
      .click();
    await joining.locator(".excalidraw__canvas.interactive").click({ position: { x: 450, y: 280 } });
    await joining.locator("textarea:visible").fill("Precise text");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() =>
      JSON.parse(fixture.text).scene.elements.some((element) => element.text === "Precise text"),
    );
    const preciseText = await page.evaluate(() => {
      const element = JSON.parse(fixture.text).scene.elements.find((item) => item.text === "Precise text");
      return { fontFamily: element.fontFamily, roughness: element.roughness };
    });
    assert.deepEqual(preciseText, { fontFamily: 6, roughness: 0 });
    report.checks.newDrawingPrecisionDefaults = preciseText;
    await page.screenshot({ path: path.join(output, "new-drawing-defaults.png") });
    const beforeProperty = await page.evaluate(() => ({
      writes: fixture.writes,
      scene: JSON.parse(fixture.text).scene,
    }));
    await joining.getByRole("button", { name: "Shape properties", exact: true }).click();
    const selectedOpacity = joining.getByRole("slider", { name: "Opacity", exact: true });
    await selectedOpacity.focus();
    await page.keyboard.press("ArrowLeft");
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements[0]?.opacity === 90);
    assert.equal(await page.evaluate(() => fixture.writes), beforeProperty.writes + 1);
    await page.keyboard.press("Escape");
    await joining.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(fixture.text).scene.elements[0]?.opacity === 100);
    assert.deepEqual(await page.evaluate(() => JSON.parse(fixture.text).scene), beforeProperty.scene);
    report.checks.selectedPropertyOneTransactionAndUndo = true;
    const beforeImage = await page.evaluate(() => ({ writes: fixture.writes, scene: JSON.parse(fixture.text).scene }));
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const context = canvas.getContext("2d");
      context.fillStyle = "rgb(64, 128, 192)";
      context.fillRect(0, 0, 16, 16);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    const chooserReady = page.waitForEvent("filechooser");
    await joining
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Image", exact: true })
      .click();
    const chooser = await chooserReady;
    await chooser.setFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await expect(joining.locator(".excalidraw__canvas.interactive")).toHaveCSS("cursor", /^url\(/);
    await expect(joining.getByText("An image asset is missing from this drawing.", { exact: true })).toHaveCount(0);
    assert.equal(
      await page.evaluate(() => fixture.writes),
      beforeImage.writes,
      "Image cursor preview must not create a host edit",
    );
    await joining.locator(".excalidraw__canvas.interactive").click({ position: { x: 200, y: 220 } });
    await page.waitForFunction(() =>
      JSON.parse(fixture.text).scene.elements.some((element) => element.type === "image"),
    );
    const imageState = await page.evaluate(() => ({ writes: fixture.writes, scene: JSON.parse(fixture.text).scene }));
    const insertedImage = imageState.scene.elements.find((element) => element.type === "image");
    assert.equal(imageState.writes, beforeImage.writes + 1);
    assert.equal(imageState.scene.assets.length, 1);
    assert.equal(imageState.scene.assets[0].id, insertedImage.fileId);
    assert.ok(imageState.scene.assets[0].dataURL.startsWith("data:image/png;base64,"));
    await joining.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(
      () => !JSON.parse(fixture.text).scene.elements.some((element) => element.type === "image"),
    );
    assert.deepEqual(await page.evaluate(() => JSON.parse(fixture.text).scene), beforeImage.scene);
    report.checks.publicImagePickerOneTransactionAndUndo = true;
    const beforePreviewSave = await page.evaluate(() => fixture.writes);
    const secondChooserReady = page.waitForEvent("filechooser");
    await joining
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Image", exact: true })
      .click();
    await (
      await secondChooserReady
    ).setFiles({ name: "fixture.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await expect(joining.locator(".excalidraw__canvas.interactive")).toHaveCSS("cursor", /^url\(/);
    assert.equal(await page.evaluate(() => fixture.writes), beforePreviewSave);
    await joining.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => !fixture.dirty);
    await expect(joining.locator(".excalidraw__canvas.interactive")).not.toHaveCSS("cursor", /^url\(/);
    assert.equal(await page.evaluate(() => fixture.writes), beforePreviewSave);
    assert.deepEqual(await page.evaluate(() => JSON.parse(fixture.text).scene), beforeImage.scene);
    report.checks.publicImagePreviewSaveCancels = true;
    const precisionProposal = await page.evaluate(() =>
      fixture.tool({
        method: "scene_propose",
        documentId: "target-0",
        base: { generation: fixture.generation, version: fixture.version },
        scope: { kind: "document" },
        operations: [
          { op: "create", element: { id: "precise-ai-text", type: "text", text: "Normal AI text", x: 400, y: 400 } },
          {
            op: "create",
            element: { id: "precise-ai-box", type: "rectangle", x: 380, y: 370, width: 200, height: 90 },
          },
        ],
      }),
    );
    assert.ok(precisionProposal.result, JSON.stringify(precisionProposal));
    await joining.getByRole("button", { name: "Apply proposal", exact: true }).click();
    await page.waitForFunction(() =>
      JSON.parse(fixture.text).scene.elements.some((element) => element.id === "precise-ai-text"),
    );
    const aiDefaults = await page.evaluate(() =>
      JSON.parse(fixture.text)
        .scene.elements.filter((element) => element.id.startsWith("precise-ai-"))
        .map((element) => ({
          id: element.id,
          roughness: element.roughness,
          ...(element.type === "text" ? { fontFamily: element.fontFamily } : {}),
        })),
    );
    assert.deepEqual(aiDefaults, [
      { id: "precise-ai-text", roughness: 0, fontFamily: 6 },
      { id: "precise-ai-box", roughness: 0 },
    ]);
    report.checks.newAIShapesPrecisionDefaults = true;
    await page.screenshot({ path: path.join(output, "new-drawing-defaults.png") });
    await joining
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Select", exact: true })
      .click();
    await joining.locator(".excalidraw__canvas.interactive").click({ position: { x: 380, y: 390 } });
    await expect
      .poll(async () => {
        const read = await page.evaluate(() =>
          fixture.tool({ method: "scene_read", documentId: "target-0", scope: { kind: "document" } }),
        );
        return read.result?.selection ?? [];
      })
      .toContain("precise-ai-box");
    const writesBeforeLibrary = await page.evaluate(() => fixture.writes);
    await joining.getByRole("button", { name: "Library", exact: true }).click();
    await expect(joining.locator(".default-sidebar")).toBeVisible();
    await expect(joining.getByRole("tabpanel")).toHaveAttribute("data-testid", "library");
    await expect(joining.getByRole("tabpanel")).toBeVisible();
    assert.equal(await page.evaluate(() => fixture.writes), writesBeforeLibrary);
    report.checks.publicLibraryOpens = true;
    report.checks.sidebarConsistency = await checkSidebarConsistency(joining, page);
    await expect(joining.getByRole("link", { name: "Browse libraries", exact: true })).toHaveCount(0);
    await expect(joining.locator(".library-menu-dropdown-container .dropdown-menu-button")).toHaveCount(0);
    await expect(
      joining.getByText("Import local .excalidrawlib files. Online libraries are unavailable.", { exact: true }),
    ).toBeVisible();
    const importLibrary = joining.getByRole("button", { name: "Import library", exact: true });
    const libraryItems = joining.locator('.library-unit__dragger[draggable="true"]:not(.library-unit__pulse)');
    const libraryBefore = await page.evaluate(() => ({
      text: fixture.text,
      scene: JSON.parse(fixture.text).scene,
      writes: fixture.writes,
      requests: fixture.openRequests.length,
    }));
    await importLibrary.click();
    await page.waitForFunction((count) => fixture.openRequests.length === count + 1, libraryBefore.requests);
    await expect(importLibrary).toBeEnabled();
    await expect(joining.getByRole("alert")).toHaveCount(0);
    assert.equal(await page.evaluate(() => fixture.text), libraryBefore.text);
    await page.evaluate(() => {
      const elements = JSON.parse(fixture.text).scene.elements;
      const element = elements.find((element) => element.id === "precise-ai-box");
      const text = elements.find((element) => element.id === "precise-ai-text");
      fixture.nextImport = {
        name: "fixture.excalidrawlib",
        data: new TextEncoder().encode(
          JSON.stringify({
            type: "excalidrawlib",
            version: 2,
            libraryItems: [
              {
                id: "fixture-lib",
                status: "unpublished",
                created: Date.now(),
                elements: [
                  {
                    ...element,
                    id: "library-source-shape",
                    x: 0,
                    y: 0,
                    width: 125,
                    height: 75,
                    index: "a0",
                  },
                  { ...text, id: "library-source-text", fontFamily: 2, x: 10, y: 10, index: "a1" },
                ],
              },
            ],
          }),
        ),
      };
    });
    await importLibrary.click();
    await expect(libraryItems).toHaveCount(1);
    await expect(importLibrary).toBeEnabled();
    assert.equal(
      await page.evaluate(() => fixture.text),
      libraryBefore.text,
      "Importing library items must not edit the drawing",
    );
    assert.equal(await page.evaluate(() => fixture.writes), libraryBefore.writes);
    assert.deepEqual(await page.evaluate(() => fixture.openRequests.at(-1).filters[0].extensions), ["excalidrawlib"]);
    await libraryItems.first().click();
    await page.waitForFunction(
      (count) => JSON.parse(fixture.text).scene.elements.length === count + 2,
      libraryBefore.scene.elements.length,
    );
    const insertedLibrary = await page.evaluate(() => ({
      writes: fixture.writes,
      scene: JSON.parse(fixture.text).scene,
    }));
    assert.equal(insertedLibrary.writes, libraryBefore.writes + 1);
    const priorIds = new Set(libraryBefore.scene.elements.map((element) => element.id));
    const added = insertedLibrary.scene.elements.filter((element) => !priorIds.has(element.id));
    assert.equal(added.length, 2);
    assert.equal(
      added.find((element) => element.type === "text").fontFamily,
      6,
      "Legacy Helvetica library text must normalize before insertion",
    );
    const inserted = added.find((element) => element.type === "rectangle");
    assert.deepEqual(
      { type: inserted.type, width: inserted.width, height: inserted.height },
      { type: "rectangle", width: 125, height: 75 },
    );
    await joining.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(
      (count) => JSON.parse(fixture.text).scene.elements.length === count,
      libraryBefore.scene.elements.length,
    );
    assert.deepEqual(await page.evaluate(() => JSON.parse(fixture.text).scene), libraryBefore.scene);
    report.checks.localLibraryImportInsertAndUndo = true;
    await joining.getByRole("button", { name: "Library", exact: true }).click();
    await page.evaluate(() => {
      fixture.nextImport = { name: "invalid.excalidrawlib", data: new TextEncoder().encode("{invalid") };
    });
    await importLibrary.click();
    await expect(joining.getByRole("alert")).toHaveText(
      "Could not import this library. Choose a valid .excalidrawlib file with vector shapes, up to 3 MiB.",
    );
    const libraryHint = joining.getByRole("paragraph").filter({
      hasText: "Import a local .excalidrawlib file to use reusable shapes. Online browsing is unavailable here.",
    });
    await page.screenshot({ path: path.join(output, "editor-library-invalid-desktop.png") });
    await expect(libraryHint).toHaveCount(0);
    await expectReadable(joining.getByRole("alert"));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(joining.locator(".default-sidebar")).toHaveCount(1);
    await importLibrary.click({ trial: true });
    await page.screenshot({ path: path.join(output, "editor-library-invalid-390.png") });
    await expect(libraryHint).toHaveCount(0);
    await expectReadable(joining.getByRole("alert"));
    await page.setViewportSize({ width: 1400, height: 1000 });
    await expect(joining.locator(".default-sidebar")).toHaveCount(1);
    await expect(libraryItems).toHaveCount(1);
    assert.deepEqual(await page.evaluate(() => JSON.parse(fixture.text).scene), libraryBefore.scene);
    assert.equal(await page.evaluate(() => fixture.writes), libraryBefore.writes + 1);
    await importLibrary.click();
    await expect(importLibrary).toBeEnabled();
    await expect(joining.getByRole("alert")).toHaveCount(0);
    await expect(libraryItems).toHaveCount(1);
    report.checks.localLibraryCancelAndValidation = true;
    await expect(joining.locator(".library-menu-items-container__header--excal")).toBeHidden();
    await expect(joining.locator(".library-menu-items-container__header--excal + div:not([class])")).toBeHidden();
    await expect(joining.locator(".library-menu-items__no-items__hint")).toBeHidden();
    report.checks.emptyPublishedLibrarySectionHidden = true;
    await page.screenshot({ path: path.join(output, "editor-library.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(importLibrary).toBeVisible();
    await expect(joining.locator(".default-sidebar")).toHaveCount(1);
    await importLibrary.click({ trial: true });
    await expect(libraryHint).toHaveCount(0);
    const narrowLibrary = await joining.evaluate(() =>
      [...document.querySelectorAll('.default-sidebar,button[aria-label="Import library"]')].map((element) => {
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          width: innerWidth,
          height: innerHeight,
        };
      }),
    );
    assert.ok(
      narrowLibrary.every(
        (box) => box.left >= 0 && box.right <= box.width + 1 && box.top >= 0 && box.bottom <= box.height + 1,
      ),
      JSON.stringify(narrowLibrary),
    );
    await page.screenshot({ path: path.join(output, "editor-library-390.png") });
    await page.setViewportSize({ width: 1400, height: 1000 });
    await expect(joining.locator(".default-sidebar")).toHaveCount(1);
    const saves = await page.evaluate(() => fixture.completedSaves);
    await joining.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction((count) => fixture.completedSaves === count + 1, saves);
    const cleanSave = await page.evaluate(() => ({
      saves: fixture.completedSaves,
      writes: fixture.writes,
      event: fixture.lifecycleEvents.length,
    }));
    await joining.getByRole("button", { name: "Library", exact: true }).click();
    await importLibrary.focus();
    await joining.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction((count) => fixture.completedSaves === count + 1, cleanSave.saves);
    const cleanEvents = await page.evaluate((index) => fixture.lifecycleEvents.slice(index), cleanSave.event);
    assert.deepEqual(cleanEvents, [
      "hostReply:document.flush",
      "call:recovery.delete",
      "reply:recovery.delete",
      "call:recovery.get",
      "reply:recovery.get",
      "hostReply:document.checkpoint",
      "save:complete",
    ]);
    assert.equal(await page.evaluate(() => fixture.writes), cleanSave.writes);
    assert.equal(await page.evaluate(() => fixture.dirty), false);
    report.checks.cleanSaveWithLibraryFocused = { fixtureLifecycleEvents: cleanEvents };
    await page.goto(origin + "/fixture");
    const hiddenFrame = page.frames().find((item) => item.url().endsWith("/index.html"));
    await hiddenFrame.locator(".excalidraw__canvas.interactive").waitFor();
    await hiddenFrame
      .getByRole("toolbar", { name: "Drawing tools", exact: true })
      .getByRole("button", { name: "Text", exact: true })
      .click();
    await hiddenFrame.locator(".excalidraw__canvas.interactive").click({ position: { x: 450, y: 280 } });
    await hiddenFrame.locator("textarea:visible").fill("Hidden save draft");
    await page.waitForFunction(() => [...fixture.frames.values()].some((frame) => frame.pending));
    await page.evaluate(() => (document.querySelector("iframe").style.display = "none"));
    await page.waitForTimeout(100);
    const hiddenSave = await page.evaluate(async () => {
      const start = performance.now();
      return Promise.race([
        lifecycle("save").then(() => ({ kind: "saved", elapsed: performance.now() - start })),
        new Promise((resolve) =>
          setTimeout(() => resolve({ kind: "timeout", elapsed: performance.now() - start }), 1500),
        ),
      ]);
    });
    await page.evaluate(() => (document.querySelector("iframe").style.display = ""));
    assert.equal(hiddenSave.kind, "saved", "Hidden editors must finish Save before becoming visible again");
    assert.equal(await page.evaluate(() => fixture.dirty), false);
    assert.ok(
      await page.evaluate(() =>
        JSON.parse(fixture.text).scene.elements.some((element) => element.text === "Hidden save draft"),
      ),
    );
    report.checks.hiddenEditorSaveDrain = hiddenSave;
    await page.evaluate(async () => {
      const { record } = await fixture.librarySnapshot();
      await fixture.libraryControl({
        method: "library.put",
        params: { expectedRevision: record.revision, libraryItems: [] },
      });
    });
    await page.goto(origin + "/fixture");
    const publishedFrame = page.frames().find((item) => item.url().endsWith("/index.html"));
    await publishedFrame.locator(".excalidraw__canvas.interactive").waitFor();
    await publishedFrame.getByRole("button", { name: "Library", exact: true }).click();
    await page.evaluate(
      (element) => {
        fixture.nextImport = {
          name: "published.excalidrawlib",
          data: new TextEncoder().encode(
            JSON.stringify({
              type: "excalidrawlib",
              version: 2,
              libraryItems: [
                {
                  id: "published-fixture",
                  status: "published",
                  created: Date.now(),
                  elements: [{ ...element, id: "published-shape", index: "a0" }],
                },
              ],
            }),
          ),
        };
      },
      libraryBefore.scene.elements.find((element) => element.id === "precise-ai-box"),
    );
    await publishedFrame.getByRole("button", { name: "Import library", exact: true }).click();
    const publishedHeading = publishedFrame.locator(".library-menu-items-container__header--excal");
    await expect(publishedHeading).toBeVisible();
    await expect(
      publishedFrame.locator(
        '.library-menu-items-container__header--excal + .library-menu-items-container__grid .library-unit__dragger[draggable="true"]',
      ),
    ).toHaveCount(1);
    await expect(publishedFrame.locator(".library-menu-items__no-items__hint")).toBeVisible();
    await expect(publishedFrame.locator(".library-menu-items__no-items__hint")).not.toContainText("public repository");
    await expect(publishedFrame.getByRole("link", { name: "Browse libraries", exact: true })).toHaveCount(0);
    assert.equal(
      await page.evaluate(() => fixture.writes),
      0,
      "Importing a published local library must not edit the drawing",
    );
    assert.equal(await page.evaluate(() => JSON.parse(fixture.text).scene.elements.length), 0);
    report.checks.populatedPublishedLibraryPreserved = true;
    await page.screenshot({ path: path.join(output, "sidebar-published-library.png") });
    report.checks.nonemptyRemountDefaults = await checkNonemptyRemountDefaults(page);
    report.checks.personalLibraryPersistence = await checkLibraryPersistence(page);
    report.checks.documentSaveErrorScope = await checkDocumentSaveErrors(page);
    report.checks.sidebarThemeMetrics = await checkSidebarThemeMetrics(page);
  }
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(consoleErrors, []);
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = error.stack;
  report.errors = errors;
  report.external = external;
  report.libraryFixture = { record: fixtureLibraryStore, log: fixtureLibraryLog };
  report.host = await page.evaluate(() => ({
    writes: fixture.writes,
    version: fixture.version,
    text: fixture.text,
    history: fixture.history,
  }));
  console.error(error);
  process.exitCode = 1;
  await page.screenshot({ path: path.join(output, "failure.png") }).catch(() => {});
} finally {
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
