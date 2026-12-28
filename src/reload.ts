import type { Plugin, PluginManifest } from "obsidian";
import type StudyFlow from "./main";

type RunningPlugin = Plugin & { buildVersion?: string };

// Obsidian exposes these methods at runtime, outside its public plugin API.
// The non-persisting pair keeps the user's list of enabled plugins intact.
interface PluginManager {
  disablePlugin(id: string): Promise<boolean | void>;
  enablePlugin(id: string): Promise<boolean | void>;
  manifests?: Record<string, PluginManifest>;
  getPlugin?(id: string): RunningPlugin | null;
  plugins?: Record<string, RunningPlugin>;
}

export function reloader(plugin: StudyFlow, dir: string) {
  const manager = (plugin.app as { plugins?: Partial<PluginManager> }).plugins;
  if (
    typeof manager?.disablePlugin !== "function" ||
    typeof manager.enablePlugin !== "function"
  )
    return;

  const disable = manager.disablePlugin.bind(manager);
  const enable = manager.enablePlugin.bind(manager);
  const original = { ...plugin.manifest, version: plugin.buildVersion, dir };
  const { id } = original;
  const current =
    typeof manager.getPlugin === "function"
      ? () => manager.getPlugin!(id)
      : manager.plugins
        ? () => manager.plugins?.[id]
        : undefined;

  async function start(manifest: PluginManifest) {
    // Refresh only this plugin's cached metadata. The directory belongs to
    // the local installation and must never come from the downloaded file.
    if (manager?.manifests)
      manager.manifests[id] = { ...manifest, dir: original.dir };
    if ((await enable(id)) === false) throw Error("Plugin failed to start");
    if (current) {
      const loaded = current();
      if (
        (loaded?.buildVersion ?? loaded?.manifest.version) !== manifest.version
      )
        throw Error("Unexpected running version");
    }
  }

  return {
    async activate(next: PluginManifest) {
      if ((await disable(id)) === false) throw Error("Plugin did not unload");
      await start(next);
    },
    async recover() {
      const running = current?.();
      if (running === plugin) return;
      if (running) await disable(id);
      await start(original);
    },
  };
}
