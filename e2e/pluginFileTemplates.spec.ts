import { expect, ipcCalls, stubDesktop, test } from "./fixtures";

test("plugin templates keep exact names and collect variables before creation", async ({ workbench: page }) => {
  await stubDesktop(page);
  await page.evaluate(async () => {
    window.__ipc.handlers.fs_create_file = () => null;
    window.__ipc.handlers.fs_probe = () => ({ size: 0, binary: false, tooLarge: false });
    window.__ipc.handlers.project_roots = () => ({ detected: [] });
    const module = "/src/workbench/contributions.ts";
    const { addContributedFileTemplate } = await import(/* @vite-ignore */ module);
    for (const [id, fileName, variables] of [
      ["ignore", ".dockerignore", []],
      [
        "attributes",
        ".gitattributes",
        [
          { name: "FILTER", prompt: "Attribute filter" },
          { name: "PATTERN", prompt: "File pattern" },
        ],
      ],
    ]) {
      addContributedFileTemplate({
        id: `plugin.fixture.${id}`,
        name: String(fileName),
        icon: "file",
        extension: "txt",
        nameStyle: "asis",
        fileName,
        variables,
        reformat: false,
        kinds: [{ id: "file", label: String(fileName), body: "" }],
      });
    }
    const storeModule = "/src/features/templates/files/store.ts";
    const { fileTemplates, saveFileTemplate } = await import(/* @vite-ignore */ storeModule);
    // Older saved customizations contain the body but none of the new declaration fields.
    const legacy = { ...fileTemplates().find((t: { id: string }) => t.id === "plugin.fixture.attributes") };
    delete legacy.fileName;
    delete legacy.variables;
    delete legacy.inferPackage;
    saveFileTemplate(legacy);
    const actions = "/src/platform/actions.ts";
    const { executeAction } = await import(/* @vite-ignore */ actions);
    await executeAction("templates.new.plugin.fixture.ignore", { directory: "/dev/acme-api" });
  });
  await expect.poll(async () => (await ipcCalls(page, "fs_create_file")).length).toBe(1);
  expect((await ipcCalls(page, "fs_create_file"))[0]).toEqual({ path: "/dev/acme-api/.dockerignore" });
  await expect(page.getByRole("dialog", { name: "New .dockerignore" })).not.toBeVisible();
  const open = async () =>
    page.evaluate(async () => {
      const module = "/src/platform/actions.ts";
      const { executeAction } = await import(/* @vite-ignore */ module);
      await executeAction("templates.new.plugin.fixture.attributes", { directory: "/dev/acme-api" });
    });
  await open();
  const dialog = page.getByRole("dialog", { name: "New .gitattributes" });
  await expect(dialog.getByRole("textbox")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog.getByText("Enter a value for each variable")).toBeVisible();
  await dialog.getByLabel("Attribute filter").fill("lfs");
  await dialog.getByLabel("File pattern").fill("*.bin");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await ipcCalls(page, "fs_create_file")).toHaveLength(1);
  await open();
  await dialog.getByLabel("Attribute filter").fill("lfs");
  await dialog.getByLabel("File pattern").fill("*.bin");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect.poll(async () => (await ipcCalls(page, "fs_create_file")).length).toBe(2);
  expect((await ipcCalls(page, "fs_create_file"))[1]).toEqual({ path: "/dev/acme-api/.gitattributes" });
});

// The native file/renderer services are controlled fixtures; projection, command routing,
// template creation and editor selection use the production workbench.
test("a plugin drawing is initialized before its registered custom editor opens", async ({ workbench: page }) => {
  await stubDesktop(page);
  await page.evaluate(async () => {
    const documentModule = "/src/editor/core/backend.ts";
    const { docBackend } = await import(/* @vite-ignore */ documentModule);
    const documents = docBackend();
    window.__ipc.handlers.fs_create_file_bytes = ({ path, data }) => {
      documents.files.set(path, new TextDecoder().decode(new Uint8Array(data as number[])));
      return null;
    };
    window.__ipc.handlers.fs_probe = () => ({ size: 200, binary: false, tooLarge: false });
    window.__ipc.handlers.project_roots = () => ({ detected: [] });
    const backendModule = "/src/features/plugins/backend.ts";
    const storeModule = "/src/features/plugins/store.ts";
    const runtimeModule = "/src/features/plugins/runtimeUi.tsx";
    const { createMemoryPluginsBackend, setPluginsBackend } = await import(/* @vite-ignore */ backendModule);
    const { usePlugins } = await import(/* @vite-ignore */ storeModule);
    const { handleRuntimeEvent } = await import(/* @vite-ignore */ runtimeModule);
    const base = createMemoryPluginsBackend();
    const installed = (await base.list()).plugins[0];
    setPluginsBackend({
      ...base,
      webPageUrl: async () => "data:text/html,<p>Drawing renderer fixture</p>",
      readFileBytes: async (path: string) => new TextEncoder().encode(documents.files.get(path)),
    });
    usePlugins.setState({
      plugins: [{ ...installed, id: "coldwave.atelier", status: "inactive" }],
      ui: [
        {
          pluginId: "coldwave.atelier",
          point: "customEditors",
          key: "drawing",
          decl: {
            id: "drawing",
            title: "Atelier",
            patterns: ["*.atelier.json"],
            priority: "default",
            layout: "tab",
            web: "web/index.html",
          },
        },
      ],
    });
    handleRuntimeEvent({
      type: "executeCommand",
      requestId: "drawing-create",
      id: "templates.newFromTemplate",
      arg: JSON.stringify({
        directory: "/dev/acme-api",
        template: {
          id: "plugin.coldwave.atelier.drawing",
          name: "Atelier Drawing",
          icon: "edit",
          extension: "atelier.json",
          nameStyle: "asis",
          reformat: false,
          initializeBeforeOpen: true,
          kinds: [
            {
              id: "drawing",
              label: "Drawing",
              body: '{"format":"atelier","schemaVersion":1,"documentId":"browser-fixture","revision":0,"scene":{"elements":[],"assets":[]},"provenance":[]}',
            },
          ],
        },
      }),
      chain: ["coldwave.atelier"],
    });
  });
  const dialog = page.getByRole("dialog", { name: "New Atelier Drawing", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).fill("Architecture.atelier.json");
  await dialog.getByLabel("Name", { exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('iframe[data-plugin-webview="coldwave.atelier"]')).toBeVisible();
  expect(await ipcCalls(page, "fs_create_file")).toHaveLength(0);
  const writes = await ipcCalls(page, "fs_create_file_bytes");
  expect(writes).toHaveLength(1);
  expect(writes[0]!.path).toBe("/dev/acme-api/Architecture.atelier.json");
  expect(JSON.parse(new TextDecoder().decode(new Uint8Array(writes[0]!.data as number[])))).toMatchObject({
    format: "atelier",
    documentId: "browser-fixture",
  });
  const selected = await page.evaluate(async () => {
    const module = "/src/workbench/contributions.ts";
    const { editorService } = await import(/* @vite-ignore */ module);
    return editorService().activeInput();
  });
  expect(selected).toMatchObject({
    kind: "pluginEditor",
    path: "/dev/acme-api/Architecture.atelier.json",
    data: { pluginId: "coldwave.atelier", editorId: "drawing", web: true },
  });
  await expect(page.getByRole("tablist", { name: "Editor tabs" }).getByRole("tab")).toHaveCount(1);
});
