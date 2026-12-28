import { decodeUtf8, openZip } from "./zip";
import { type Config, paths, preset } from "./config";
import { roots } from "./layout";
import { isImageRoot, mapPack, type Entry } from "./pack-layout";
import { previewPack, type Preview } from "./ui/pack-preview";
import { Notice, TFile, TFolder, type Plugin } from "obsidian";
import { msg } from "./ui/controls";

const v6Folders = preset(true).folders;
const generalFolders = preset(false).folders;

function isOsJunk(path: string) {
  const parts = path.replace(/\/$/, "").split("/");
  const base = parts[parts.length - 1] ?? "";
  return (
    parts[0] === "__MACOSX" ||
    base === ".DS_Store" ||
    base === "Thumbs.db" ||
    base === "desktop.ini" ||
    base.startsWith("._")
  );
}

function safeSegment(s: string) {
  return (
    !!s &&
    s === s.trim() &&
    !Array.from(s).some((c) => c.charCodeAt(0) < 32) &&
    !/^[.]|[.]$|[\\:*?"<>|]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)
  );
}

function allowedRoot(first: string, c: Config) {
  const numbered = /^\d{2}-(.+)$/.exec(first)?.[1];
  const configuredRoots = paths
    .slice(0, 3)
    .map((k) => c.folders[k].split("/")[0])
    .filter((seg) => seg && !seg.includes("{subject}"));
  const imageRoots = [
    v6Folders.images,
    generalFolders.images.split("/")[0],
    c.folders.images.split("/")[0],
    "Images",
  ].filter((seg) => seg && !seg.includes("{subject}"));
  const valid = new Set([
    ...roots.values(),
    v6Folders.concepts,
    v6Folders.examples,
    v6Folders.mistakes,
    generalFolders.concepts.split("/")[0],
    "Concepts",
    "Examples",
    "Mistakes",
    ...configuredRoots,
    ...imageRoots,
    ...c.subjects,
  ]);
  return valid.has(first) || (!!numbered && c.subjects.includes(numbered));
}

// Study packs contain UTF-8 paths and stored or deflated entries.
export function installStudyPack(
  plugin: Plugin,
  config: () => Config,
  preview = previewPack,
) {
  const t = (cn: string, en: string) => msg(config().zh)(cn, en);
  const vault = plugin.app.vault;
  const limit = 32 * 1024 * 1024;
  const check = (
    ok: unknown,
    message = t("资料包格式不支持或文件已损坏", "Unsupported or damaged ZIP"),
  ) => {
    if (!ok) throw Error(message);
  };
  async function unpack(file: File, c: Config) {
    check(
      file.size <= limit && file.size >= 22,
      t("请选择 32 MB 以内的 ZIP 资料包", "Select a ZIP up to 32 MiB"),
    );
    const rawItems = openZip(await file.arrayBuffer(), c.zh).filter(
      (item) => !isOsJunk(item.path),
    );
    // Unwrap a single safe outer archive folder when users zip a parent folder.
    const fileItems = rawItems.filter((item) => !item.dir);
    const topFolders = new Set(
      fileItems.map((item) => item.path.split("/")[0]),
    );
    let stripPrefix = "";
    if (topFolders.size === 1) {
      const [onlyRoot] = topFolders;
      if (
        safeSegment(onlyRoot) &&
        !allowedRoot(onlyRoot, c) &&
        fileItems.every((item) => item.path.startsWith(onlyRoot + "/"))
      ) {
        const innerRoots = fileItems.map((item) => item.path.split("/")[1]);
        if (innerRoots.every((seg) => seg && allowedRoot(seg, c)))
          stripPrefix = onlyRoot + "/";
      }
    }
    const entries: Entry[] = [],
      seen = new Set();
    let total = 0;
    for (const item of rawItems) {
      const path =
        stripPrefix && item.path.startsWith(stripPrefix)
          ? item.path.slice(stripPrefix.length)
          : item.path;
      if (!path) continue;
      const dir = path.endsWith("/"),
        parts = (dir ? path.slice(0, -1) : path).split("/");
      check(
        allowedRoot(parts[0], c) &&
          path.length <= 230 &&
          parts.every(safeSegment),
        t(
          "不支持此目录或路径，请检查资料包目录结构",
          "Invalid path. Check the study pack folder structure",
        ),
      );
      if (dir) {
        check(!item.size);
        continue;
      }
      const key = path.normalize("NFC").toLowerCase();
      check(!seen.has(key), t("包内有重复文件", "Duplicate file in pack"));
      seen.add(key);
      const image = !!isImageRoot(path, c);
      check(
        parts.length >= 2 &&
          (image ? /\.(png|jpe?g|webp)$/i : /\.md$/i).test(path),
        t("不支持的文件：", "Unsupported file: ") + path,
      );
      total += item.size;
      check(
        item.size > 0 && total <= limit,
        t(
          "文件为空或解压后超过 32 MB",
          "Empty file or expanded size over 32 MiB",
        ),
      );
      const data = await item.read();
      if (!image) check(!decodeUtf8(data).includes("\0"));
      entries.push({ path, data, image });
    }
    check(
      entries.some((e) => !e.image),
      t("未找到可导入的学习笔记", "No importable study notes found"),
    );
    return entries.sort((a, b) => Number(b.image) - Number(a.image));
  }
  let busy = false;
  async function run(file: File | undefined) {
    if (busy || !file) return;
    busy = true;
    const createdFiles: TFile[] = [];
    try {
      // Preflight the entire archive before creating folders or files.
      const c = config();
      const entries = mapPack(await unpack(file, c), c);
      const pending: Entry[] = [];
      const plan: Preview = { add: [], skip: [], conflict: [] };
      const conflicts = new Set<string>();
      const addConflict = (path: string) => {
        if (!conflicts.has(path)) {
          conflicts.add(path);
          plan.conflict.push(path);
        }
      };
      const destinations = new Set(
        entries.map((e) => e.path.normalize().toLowerCase()),
      );
      for (const e of entries) {
        let folder = "";
        for (const part of e.path.split("/").slice(0, -1)) {
          folder = folder ? folder + "/" + part : part;
          const node = vault.getAbstractFileByPath(folder);
          if (
            destinations.has(folder.normalize().toLowerCase()) ||
            (node && !(node instanceof TFolder))
          )
            addConflict(folder);
        }
        const existing = vault.getAbstractFileByPath(e.path);
        if (existing instanceof TFile) {
          const old = new Uint8Array(await vault.readBinary(existing));
          const identical =
            old.length === e.data.length &&
            old.every((x, i) => x === e.data[i]);
          if (identical) plan.skip.push(e.path);
          else addConflict(e.path);
        } else if (existing || (await vault.adapter.exists(e.path))) {
          addConflict(e.path);
        } else {
          plan.add.push(e.path);
          pending.push(e);
        }
      }
      if (
        !(await preview(plugin.app, c.zh, plan)) ||
        plan.conflict.length ||
        !pending.length
      )
        return;
      check(
        c === config(),
        t(
          "配置已更改，请重新选择资料包",
          "Configuration changed. Select the pack again.",
        ),
      );
      for (const e of pending)
        check(
          !(await vault.adapter.exists(e.path)),
          t("路径已存在：", "Path already exists: ") + e.path,
        );
      for (const { path, data, image } of pending) {
        let folder = "";
        for (const part of path.split("/").slice(0, -1)) {
          folder = folder ? folder + "/" + part : part;
          if (!(await vault.adapter.exists(folder)))
            await vault.createFolder(folder);
        }
        check(
          !(await vault.adapter.exists(path)),
          t("路径已存在：", "Path already exists: ") + path,
        );
        const created = image
          ? await vault.createBinary(path, data.buffer)
          : await vault.create(path, decodeUtf8(data));
        if (created) createdFiles.push(created);
      }
      const written = createdFiles.length || pending.length;
      new Notice(
        "StudyFlow · " +
          t(
            "已导入 " +
              pending.filter((e) => !e.image).length +
              " 篇笔记、" +
              pending.filter((e) => e.image).length +
              " 张图片，跳过 " +
              (entries.length - written) +
              " 个相同文件",
            "Imported " +
              written +
              " files, skipped " +
              (entries.length - written) +
              " identical files",
          ),
        7000,
      );
    } catch (err) {
      let leftover = 0;
      if (createdFiles.length && typeof vault.trash === "function") {
        for (const f of [...createdFiles].reverse()) {
          try {
            await vault.trash(f, false);
          } catch {
            leftover++;
          }
        }
      } else {
        leftover = createdFiles.length;
      }
      const status = createdFiles.length
        ? leftover === 0
          ? t("已自动回滚本次写入，导入停止。", "Rolled back partial writes. ")
          : t(
              "写入中断，仍有 " + leftover + " 个文件未回滚。",
              "Stopped with " + leftover + " files not rolled back. ",
            )
        : "";
      new Notice(
        "StudyFlow · " +
          status +
          ((err instanceof Error && err.message) ||
            t("解压失败，请检查 ZIP 是否完整", "Cannot decompress ZIP")),
        10000,
      );
    } finally {
      busy = false;
    }
  }
  function choose() {
    if (busy) return;
    const doc =
      (globalThis as { activeDocument?: Document }).activeDocument ?? document;
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ".zip,application/zip,application/x-zip-compressed";
    input.onchange = () => run(input.files?.[0]);
    input.click();
  }
  const title = t("导入 ZIP 资料包", "Import ZIP study pack");
  plugin.addCommand({ id: "import-study-zip", name: title, callback: choose });
  plugin.addRibbonIcon("file-archive", "StudyFlow · " + title, choose);
  return () => busy;
}
