/**
 * The parts of the editor underneath that Coldwave does not start: tools for other kinds of
 * work than making a game (databases, containers, other machines, build systems of other
 * languages, Python's console, packages, plots, tests and Django, devices, notebooks, a web browser). Their code stays in the app; they are not
 * activated, so their windows, actions, editors and settings pages are not offered.
 *
 * One setting brings them all back at the next start.
 */
const LEFT_OUT: ReadonlySet<string> = new Set([
  "database",
  "services",
  "remote-dev",
  "ssh",
  "deployment",
  "build",
  "build-tools",
  "dotnet",
  "logcat",
  "preview",
  "profiler",
  "coverage",
  "graphql",
  "notebook",
  "browser",
  "web",
  "crew",
  "github",
  "http-client",
  "cucumber",
  "rails",
  "thymeleaf",
  "libraries",
  "dependencies",
  "run-anything",
  "python-console",
  "python-packages",
  "plots",
  "django",
  "pytest",
]);

const EVERY_TOOL_KEY = "coldwave.features.everyTool";

/** Whether the person asked for every tool of the editor underneath. */
export function everyTool(): boolean {
  try {
    return localStorage.getItem(EVERY_TOOL_KEY) === "1";
  } catch {
    return false;
  }
}

/** Takes effect at the next start: features are activated once. */
export function setEveryTool(on: boolean) {
  try {
    if (on) localStorage.setItem(EVERY_TOOL_KEY, "1");
    else localStorage.removeItem(EVERY_TOOL_KEY);
  } catch {
    // Nowhere to keep it: the short list stays.
  }
}

/** Whether Coldwave starts the feature `name`. */
export function featureStarts(name: string): boolean {
  return everyTool() || !LEFT_OUT.has(name);
}
