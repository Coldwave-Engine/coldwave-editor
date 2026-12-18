import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { registerNativePluginView, useNativePluginViews } from "@/workbench/nativePluginViews";
import { NativeView } from "./NativeView";

afterEach(() => useNativePluginViews.setState({ providers: new Map() }));
describe("host-owned plugin views", () => {
  it("renders only registered providers and reacts to provider removal", () => {
    const dispose = registerNativePluginView("test.workspace", ({ pluginId }) => <div>{pluginId}</div>);
    render(<NativeView provider="test.workspace" pluginId="example.plugin" view="data" title="Data" />);
    expect(screen.getByText("example.plugin")).toBeVisible();
    act(dispose);
    expect(screen.getByText("This native workspace is unavailable")).toBeVisible();
  });
  it("does not let disposal of an old registration remove a replacement", () => {
    const old = registerNativePluginView("test.workspace", () => <div>old</div>);
    registerNativePluginView("test.workspace", () => <div>current provider</div>);
    old();
    render(<NativeView provider="test.workspace" pluginId="example.plugin" view="data" title="Data" />);
    expect(screen.getByText("current provider")).toBeVisible();
  });
  it("treats an unknown provider as unavailable rather than resolving plugin-supplied paths", () => {
    render(<NativeView provider="../../private" pluginId="example.plugin" view="data" title="Data" />);
    expect(screen.getByText("This native workspace is unavailable")).toBeVisible();
  });
});
