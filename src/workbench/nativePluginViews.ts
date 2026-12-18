import type { ComponentType } from "react";
import { create } from "zustand";

export interface NativePluginViewProps {
  pluginId: string;
  view: string;
  title: string;
}

/** Host-owned surfaces expose UI, never their data or credentials, to a declaring plugin. */
export const useNativePluginViews = create<{ providers: ReadonlyMap<string, ComponentType<NativePluginViewProps>> }>(
  () => ({ providers: new Map() }),
);

export function registerNativePluginView(id: string, component: ComponentType<NativePluginViewProps>): () => void {
  useNativePluginViews.setState((state) => ({ providers: new Map(state.providers).set(id, component) }));
  return () =>
    useNativePluginViews.setState((state) => {
      if (state.providers.get(id) !== component) return state;
      const providers = new Map(state.providers);
      providers.delete(id);
      return { providers };
    });
}
