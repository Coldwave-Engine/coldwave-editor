/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;
const webServer = process.env.OPENIDEA_WEB_SERVER;

// A browser run on its own port keeps its bundled dependencies in a folder of its own (`cacheDir`
// below). Upstream's tests load a dependency by the default folder's name, so the server answers
// that name from the run's folder.
const DEFAULT_DEPS = "/node_modules/.vite/deps/";
function ownPortDeps(port: string): Plugin {
  return {
    name: "coldwave-own-port-deps",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith(DEFAULT_DEPS))
          request.url = `/node_modules/.vite-e2e/${port}/deps/${request.url.slice(DEFAULT_DEPS.length)}`;
        next();
      });
    },
  };
}

export default defineConfig(() => ({
  // Relative asset URLs keep both desktop bundles and reverse-proxied web deployments subpath-agnostic.
  base: "./",
  // Concurrent native, browser and unit runs must not replace each other's optimized dependencies.
  cacheDir: process.env.OPENIDEA_E2E_PORT
    ? `node_modules/.vite-e2e/${process.env.OPENIDEA_E2E_PORT}`
    : process.env.VITEST
      ? "node_modules/.vite-vitest"
      : "node_modules/.vite",
  plugins: [react(), ...(process.env.OPENIDEA_E2E_PORT ? [ownPortDeps(process.env.OPENIDEA_E2E_PORT)] : [])],
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      // `invoke` with remote-development routing (src/platform/tauriCore.ts).
      {
        find: /^@tauri-apps\/api\/core$/,
        replacement: fileURLToPath(new URL("./src/platform/tauriCore.ts", import.meta.url)),
      },
    ],
  },
  // Tauri: keep Rust errors visible, fixed port, don't watch the backend.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host } : undefined,
    ...(webServer
      ? {
          proxy: {
            "/api": {
              target: webServer,
              ws: true,
            },
          },
        }
      : {}),
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/crates/**",
        "**/target/**",
        // The packages' sources and builds (not `src/features/plugins`).
        `${fileURLToPath(new URL("./plugins", import.meta.url))}/**`,
      ],
    },
  },
  // The app's own entry only: plugins' web pages (`plugins/**/web-src`) are
  // separate projects with their own dependencies, never part of this bundle.
  optimizeDeps: { entries: ["index.html"] },
  build: {
    target: "safari15.4",
    // The packaged app carries no source maps (scripts/release-build.ts sets the variable).
    sourcemap: process.env.COLDWAVE_SOURCEMAPS !== "0",
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "perf/**/*.test.ts", "evals/**/*.test.ts", "scripts/**/*.test.ts"],
  },
}));
