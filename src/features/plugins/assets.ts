import { pluginsBackend } from "./backend";

type Assets = [string, string][];
interface Consumer {
  generation: number;
  active: boolean;
  assets?: string;
  load: () => void;
}
const consumers = new Set<Consumer>();

/** Keeps package assets current without disposing the view that uses them. */
export function watchPluginAssets(
  pluginId: string,
  prefix: string,
  receive: (assets: Assets) => void,
  failed: (error: unknown) => void,
): () => void {
  const consumer: Consumer = {
    generation: 0,
    active: true,
    load() {
      const generation = ++consumer.generation;
      void pluginsBackend()
        .assets(pluginId, prefix)
        .then((assets) => {
          if (!consumer.active || generation !== consumer.generation) return;
          const signature = JSON.stringify(assets);
          if (signature === consumer.assets) return;
          receive(assets);
          consumer.assets = signature;
        })
        .catch((error: unknown) => {
          if (consumer.active && generation === consumer.generation) failed(error);
        });
    },
  };
  consumers.add(consumer);
  consumer.load();
  return () => {
    consumer.active = false;
    consumers.delete(consumer);
  };
}

/** A new plugin snapshot may replace files while its manifest and version stay identical. */
export function refreshPluginAssets() {
  for (const consumer of consumers) consumer.load();
}
