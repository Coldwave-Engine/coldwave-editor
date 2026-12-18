import { useMemo } from "react";
import { tx } from "@/platform/i18n";
import { Button, EmptyState } from "@/ui";
import { executeAction } from "@/platform/actions";
import type { EditorInput } from "@/workbench/contributions";
import { pluginTabIcon } from "./pluginTabIcon";
import { usePlugins } from "../store";
import { checkedViewTabInput, type PluginViewTabData } from "./viewTab";
import { WebView } from "./WebView";

export function pluginViewTabTitle(input: EditorInput): string {
  const title = (input.data as Partial<PluginViewTabData> | undefined)?.title;
  return typeof title === "string" && title.length <= 256 ? title : input.key;
}

export function pluginViewTabIcon(input: EditorInput): string {
  return pluginTabIcon(input, "plugin");
}

export function PluginViewTab({ input }: { input: EditorInput }) {
  const plugins = usePlugins((state) => state.plugins);
  const declarations = usePlugins((state) => state.ui);
  const data = useMemo(() => {
    try {
      return checkedViewTabInput(input, { plugins, ui: declarations });
    } catch {
      return null;
    }
  }, [input, plugins, declarations]);
  if ((input.data as Partial<PluginViewTabData> | undefined)?.pluginId === "coldwave.crew")
    return (
      <EmptyState
        title="Continue in Crew"
        actions={<Button onClick={() => void executeAction("crew.open")}>{tx("Open Crew")}</Button>}
      />
    );
  if (!data) return <EmptyState title={tx("Invalid content editor configuration")} />;
  return (
    <WebView
      key={`${data.pluginId}/${data.view}`}
      pluginId={data.pluginId}
      view={data.view}
      label={data.title}
      initialState={data.state}
    />
  );
}
