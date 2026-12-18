import { VerbatimTextContext } from "@/platform/i18n";
import { EmptyState } from "@/ui";
import { useNativePluginViews, type NativePluginViewProps } from "@/workbench/nativePluginViews";

export function NativeView({ provider, ...props }: NativePluginViewProps & { provider: string }) {
  const Body = useNativePluginViews((state) => state.providers.get(provider));
  return (
    <VerbatimTextContext.Provider value={false}>
      {Body ? <Body {...props} /> : <EmptyState title="This native workspace is unavailable" />}
    </VerbatimTextContext.Provider>
  );
}
