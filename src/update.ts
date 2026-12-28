import {
  type DataAdapter,
  Platform,
  requestUrl,
  requireApiVersion,
} from "obsidian";
import type StudyFlow from "./main";
import { msg } from "./ui/controls";
import { reloader } from "./reload";
import { decodeUtf8, openZip } from "./zip";

const downloads =
  "https://raw.githubusercontent.com/Linyueying/obsidian-study-flow/main/downloads/";
const id = "studyflow";
// Commit the version marker last. No remote names become local paths.
const files = ["styles.css", "main.js", "manifest.json"] as const;
type FileName = (typeof files)[number];
type Bundle = Record<FileName, string>;
type Translate = ReturnType<typeof msg>;
export interface Release {
  version: string;
  minAppVersion: string;
  isDesktopOnly: boolean;
  sha256: string;
}

export class UpdateError extends Error {}

// SemVer compares digit-only identifiers numerically, including dev.9 vs dev.10.
// Build metadata is valid in a download name but does not affect precedence.
function parseVersion(text: string) {
  const match =
    typeof text === "string" &&
    text.length <= 100 &&
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(
      text,
    );
  if (!match) throw Error("Invalid version");
  const core = match.slice(1, 4),
    pre = match[4]?.split(".") ?? [];
  if ([...core, ...pre].some((v) => /^0\d+$/.test(v)))
    throw Error("Invalid version");
  return { core, pre };
}
function compareParts(a: string[], b: string[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i],
      y = b[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x),
      ny = /^\d+$/.test(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (nx && x.length !== y.length) return x.length - y.length;
    return x < y ? -1 : 1;
  }
  return a.length - b.length;
}
export function newer(version: string, current: string) {
  const a = parseVersion(version),
    b = parseVersion(current);
  const core = compareParts(a.core, b.core);
  if (core) return core > 0;
  if (!a.pre.length || !b.pre.length) return b.pre.length > 0;
  return compareParts(a.pre, b.pre) > 0;
}

async function download(file: string, limit: number, t: Translate) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      requestUrl({ url: downloads + file, throw: false }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Timeout")), 30000);
      }),
    ]);
    if (
      result.status !== 200 ||
      !result.arrayBuffer.byteLength ||
      result.arrayBuffer.byteLength > limit
    )
      throw Error("Download failed");
    return result.arrayBuffer;
  } catch {
    throw new UpdateError(
      t(
        "无法从 GitHub 下载，请检查网络后重试。",
        "Could not download from GitHub. Check your connection and try again.",
      ),
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function checkUpdate(
  current: string,
  zh: boolean,
): Promise<Release | null> {
  const t = msg(zh);
  const data = await download("latest.json?t=" + Date.now(), 16384, t);
  const info = JSON.parse(decodeUtf8(new Uint8Array(data)));
  if (
    info?.id !== id ||
    typeof info.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(info.sha256) ||
    typeof info.minAppVersion !== "string" ||
    !/^\d+\.\d+\.\d+$/.test(info.minAppVersion) ||
    typeof info.isDesktopOnly !== "boolean"
  )
    throw Error("Invalid update metadata");
  if (!newer(info.version, current)) return null;
  if (info.isDesktopOnly && Platform.isMobile)
    throw new UpdateError(
      t("新版仅支持桌面端。", "The new version requires desktop Obsidian."),
    );
  if (!requireApiVersion(info.minAppVersion))
    throw new UpdateError(
      t(
        "请先将 Obsidian 更新到 " + info.minAppVersion + " 或更高版本。",
        "Update Obsidian to " + info.minAppVersion + " or later first.",
      ),
    );
  if (!globalThis.crypto?.subtle || typeof DecompressionStream === "undefined")
    throw new UpdateError(
      t(
        "此设备无法校验或解压更新，请从 GitHub 手动安装。",
        "This device cannot verify or unpack updates. Install manually from GitHub.",
      ),
    );
  return info;
}

async function getBundle(release: Release, zh: boolean): Promise<Bundle> {
  const t = msg(zh);
  const archive = await download(
    "studyflow-" + release.version + ".zip",
    5 * 1024 * 1024,
    t,
  );
  const digest = await crypto.subtle.digest("SHA-256", archive);
  const hash = Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  if (hash !== release.sha256) throw Error("Checksum mismatch");
  const entries = openZip(archive, zh);
  const allowed = new Set([...files, "LICENSE"].map((name) => id + "/" + name));
  let total = 0;
  for (const entry of entries) {
    total += entry.size;
    if (!allowed.delete(entry.path) || !entry.size || total > 10 * 1024 * 1024)
      throw Error("Unexpected ZIP entry");
  }
  const bundle = {} as Bundle;
  for (const name of files) {
    const entry = entries.find((e) => e.path === id + "/" + name);
    if (!entry) throw Error("Incomplete package");
    const text = decodeUtf8(await entry.read());
    if (!text.trim() || text.includes("\0")) throw Error("Invalid file");
    bundle[name] = text;
  }
  const manifest = JSON.parse(bundle["manifest.json"]);
  if (
    manifest.id !== id ||
    manifest.version !== release.version ||
    manifest.minAppVersion !== release.minAppVersion ||
    (manifest.isDesktopOnly ?? false) !== release.isDesktopOnly
  )
    throw Error("Unexpected plugin manifest");
  return bundle;
}

function pluginDir(plugin: StudyFlow) {
  const prefix = plugin.app.vault.configDir + "/plugins/";
  const dir = plugin.manifest.dir ?? prefix + id;
  const name = dir.slice(prefix.length);
  if (
    plugin.manifest.id !== id ||
    !dir.startsWith(prefix) ||
    !name ||
    name.startsWith(".") ||
    /[\\/:]/.test(name)
  )
    throw Error("Invalid plugin directory");
  return dir;
}

// Use the adapter's atomic read/modify/write for each file. If a sync changed
// a file after the snapshot, neither the update nor rollback may replace it.
async function replaceBundle(
  adapter: DataAdapter,
  dir: string,
  current: string,
  bundle: Bundle,
  t: Translate,
  activate: () => Promise<void>,
  recover: () => Promise<void>,
) {
  const before = {} as Bundle;
  const applied: FileName[] = [];
  const backup = dir + "/studyflow-backup-" + Date.now() + ".json";
  let removeBackup = false;
  let activating = false;
  try {
    for (const name of files)
      before[name] = await adapter.read(dir + "/" + name);
    const local = JSON.parse(before["manifest.json"]);
    if (local.id !== id || local.version !== current)
      throw new UpdateError(
        t(
          "本机版本已变动，请在第三方插件中重新启用 StudyFlow。",
          "The installed version changed. Toggle StudyFlow off and on in Community plugins.",
        ),
      );
    const snapshot = JSON.stringify(before);
    if (await adapter.exists(backup)) throw Error("Backup conflict");
    await adapter.write(backup, snapshot);
    if ((await adapter.read(backup)) !== snapshot)
      throw Error("Backup incomplete");
    removeBackup = true;
    for (const name of files) {
      if (before[name] === bundle[name]) continue;
      const path = dir + "/" + name;
      await adapter.process(path, (text) => {
        if (text !== before[name]) throw Error("File changed");
        applied.push(name);
        return bundle[name];
      });
      if ((await adapter.read(path)) !== bundle[name])
        throw Error("Write incomplete");
    }
    // Keep the previous files available until the new plugin has loaded.
    activating = true;
    await activate();
  } catch (err) {
    let restored = true;
    for (const name of applied.reverse()) {
      const path = dir + "/" + name;
      try {
        if ((await adapter.read(path)) === before[name]) continue;
        await adapter.process(path, (text) => {
          if (text !== bundle[name]) throw Error("File changed");
          return before[name];
        });
        if ((await adapter.read(path)) !== before[name]) restored = false;
      } catch {
        restored = false;
      }
    }
    if (!restored) {
      removeBackup = false;
      throw new UpdateError(
        t(
          "无法完整恢复，请重新安装插件。原文件备份位于 ",
          "Recovery incomplete. Reinstall StudyFlow. Original files backed up at ",
        ) + backup,
      );
    }
    if (activating) {
      try {
        await recover();
      } catch {
        removeBackup = false;
        throw new UpdateError(
          t(
            "旧版文件已恢复，请在第三方插件中重新启用 StudyFlow。",
            "Previous files restored. Re-enable StudyFlow in Community plugins.",
          ),
        );
      }
      if (!(err instanceof UpdateError))
        throw new UpdateError(
          t(
            "新版无法启动，已恢复原版本。",
            "Could not start the new version. Restored the previous version.",
          ),
        );
    }
    if (err instanceof UpdateError) throw err;
    throw new UpdateError(
      t(
        "未能安装更新，请检查存储空间和同步状态。",
        "Could not install. Check available storage and sync status.",
      ),
    );
  } finally {
    if (removeBackup) await adapter.remove(backup).catch(() => {});
  }
}

export async function installUpdate(
  plugin: StudyFlow,
  release: Release,
  zh: boolean,
  beforeReload: () => Promise<void>,
) {
  const current = plugin.buildVersion;
  if (!newer(release.version, current)) throw Error("Not an upgrade");
  const dir = pluginDir(plugin);
  const bundle = await getBundle(release, zh);
  await beforeReload();
  const reload = reloader(plugin, dir);
  let started = false;
  await replaceBundle(
    plugin.app.vault.adapter,
    dir,
    current,
    bundle,
    msg(zh),
    async () => {
      await beforeReload();
      if (!reload) return;
      started = true;
      await reload.activate(JSON.parse(bundle["manifest.json"]));
    },
    async () => {
      if (started) await reload?.recover();
    },
  );
  return !!reload;
}
