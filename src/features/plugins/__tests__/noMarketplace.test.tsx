/**
 * Coldwave publishes no plugin index, and the app asks nobody else's. The plugin host is
 * given no default marketplace, so nothing is listed or fetched until the person sets an
 * index of their own, and the Plugins page says so in plain words.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryPluginsBackend, sampleCatalog, setPluginsBackend } from "../backend";
import { PluginsPage } from "../PluginsPage";
import { defineBuiltinUiPoints } from "../points";
import { refreshMarket, setMarketUrl, usePlugins } from "../store";

const host = readFileSync("src-tauri/src/commands/plugin.rs", "utf8");
/** The code alone: a comment may name what the code must not do. */
const code = host
  .split("\n")
  .filter((line) => !/^\s*\/\//.test(line))
  .join("\n");

describe("the plugin host the app starts", () => {
  it("is given no marketplace of anyone's", () => {
    expect(code).not.toMatch(/set_default_market_url\(\s*Some/);
    expect(code).not.toMatch(/OFFICIAL_MARKET_INDEX|OFFICIAL_INDEX/);
    expect(code).not.toMatch(/https?:\/\/[^"\s]*plugins-index/);
  });

  it("asks a marketplace on its timer only when one is set", () => {
    const timer = code.slice(code.indexOf("market_due"));
    expect(timer).toMatch(/if host\.market_url\(\)\.is_some\(\)\s*&& let Err\(e\) = host\.refresh_market\(\)/);
    // The one fetch in the loop is the guarded one.
    expect(timer.match(/refresh_market\(\)/g)).toHaveLength(1);
  });
});

describe("the Plugins page with no marketplace set", () => {
  let undefinePoints = () => {};
  const market = vi.fn(async () => []);

  beforeEach(() => {
    undefinePoints = defineBuiltinUiPoints();
    market.mockClear();
    setPluginsBackend({ ...createMemoryPluginsBackend([], sampleCatalog()), market });
    usePlugins.setState({
      plugins: [],
      loaded: false,
      catalog: null,
      market: null,
      marketUrl: null,
      marketError: null,
    });
  });

  afterEach(() => {
    cleanup();
    undefinePoints();
    setPluginsBackend(null);
  });

  it("says so in the list, beside the local packages, and asks nothing of one", async () => {
    render(<PluginsPage />);
    const list = await screen.findByRole("list", { name: "Available plugins" });
    expect(await within(list).findByText("No plugin marketplace is set")).toBeInTheDocument();
    // A local package fills the details, which is why the list has to say it.
    await waitFor(() => expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument());
    expect(within(list).getByText("No plugin marketplace is set")).toBeInTheDocument();
    await refreshMarket(true);
    expect(market).not.toHaveBeenCalled();
    expect(usePlugins.getState().market).toBeNull();
    expect(usePlugins.getState().marketError).toBeNull();
  });

  it("says nothing of the kind when the marketplace could not be read", async () => {
    setPluginsBackend({
      ...createMemoryPluginsBackend([], sampleCatalog()),
      marketUrl: () => Promise.reject({ kind: "unavailable", message: "Index unreachable", data: null }),
    });
    render(<PluginsPage />);
    const list = await screen.findByRole("list", { name: "Available plugins" });
    expect(await within(list).findByText("Index unreachable")).toBeInTheDocument();
    expect(within(list).queryByText("No plugin marketplace is set")).not.toBeInTheDocument();
  });

  it("reads a marketplace once the person sets one, and stops saying there is none", async () => {
    render(<PluginsPage />);
    const list = await screen.findByRole("list", { name: "Available plugins" });
    await within(list).findByText("No plugin marketplace is set");
    await act(() => setMarketUrl("https://plugins.example/index.json"));
    expect(market).toHaveBeenCalledWith(true);
    await waitFor(() => expect(within(list).queryByText("No plugin marketplace is set")).not.toBeInTheDocument());
  });
});
