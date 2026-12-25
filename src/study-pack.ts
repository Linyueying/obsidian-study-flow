import { type Config } from "./config";
import { roots } from "./layout";
import { mapPack, type Entry } from "./pack-layout";
import { previewPack, type Preview } from "./ui/pack-preview";
import { Notice, TFile, TFolder, type Plugin } from "obsidian";
import { msg } from "./ui/controls";

// High-school V6 packs contain UTF-8 paths and stored or deflated entries.
export function installStudyPack(
  plugin: Plugin,
  config: () => Config,
  preview = previewPack,
) {
  const zh = config().zh;
  const t = msg(zh);
  const vault = plugin.app.vault;
  const limit = 32 * 1024 * 1024;
  const check = (
    ok: unknown,
    msg = t("资料包格式不支持或文件已损坏", "Unsupported or damaged ZIP"),
  ) => {
    if (!ok) throw Error(msg);
  };
  const decode = (b: Uint8Array) =>
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);
  const table = Uint32Array.from({ length: 256 }, (_, v) => {
    for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
    return v;
  });
  function crc(bytes: Uint8Array) {
    let v = 0xffffffff;
    for (const b of bytes) v = (v >>> 8) ^ table[(v ^ b) & 255];
    return ~v >>> 0;
  }
  async function inflate(src: Uint8Array<ArrayBuffer>, size: number) {
    let ds;
    try {
      ds = new DecompressionStream("deflate-raw");
    } catch {
      throw Error(
        t(
          "请更新 Obsidian 或 Android 系统 WebView 后重试",
          "Update Obsidian or Android System WebView",
        ),
      );
    }
    const reader = new Blob([src]).stream().pipeThrough(ds).getReader();
    const out = new Uint8Array(size);
    let pos = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        check(pos + value.length <= size);
        out.set(value, pos);
        pos += value.length;
      }
      check(pos === size);
      return out;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  async function unpack(file: File) {
    check(
      file.size <= limit && file.size >= 22,
      t("请选择 32 MB 以内的 ZIP 资料包", "Select a ZIP up to 32 MiB"),
    );
    const bytes = new Uint8Array(await file.arrayBuffer()),
      view = new DataView(bytes.buffer);
    const u16 = (i: number) => view.getUint16(i, true),
      u32 = (i: number) => view.getUint32(i, true);
    let end = bytes.length - 22;
    while (
      end >= 0 &&
      end >= bytes.length - 65557 &&
      (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
    )
      end--;
    check(end >= 0 && u32(end) === 0x06054b50 && u32(end + 4) === 0);
    const count = u16(end + 10),
      central = u32(end + 16);
    check(
      count <= 256 && count === u16(end + 8) && central + u32(end + 12) === end,
    );
    const entries: Entry[] = [],
      seen = new Set();
    let pos = central,
      total = 0;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= end && u32(pos) === 0x02014b50);
      const flags = u16(pos + 8),
        method = u16(pos + 10),
        sum = u32(pos + 16),
        compressed = u32(pos + 20),
        size = u32(pos + 24),
        len = u16(pos + 28),
        local = u32(pos + 42);
      check(
        !(flags & 1) &&
          (method === 0 || method === 8) &&
          local + 30 <= central &&
          u32(local) === 0x04034b50,
      );
      // Use only the validated central name for vault writes.
      const path = decode(bytes.subarray(pos + 46, pos + 46 + len));
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      check(
        start + compressed <= central &&
          method === u16(local + 8) &&
          flags === u16(local + 6) &&
          path ===
            decode(bytes.subarray(local + 30, local + 30 + u16(local + 26))),
      );
      pos += 46 + len + u16(pos + 30) + u16(pos + 32);
      check(pos <= end);
      const dir = path.endsWith("/"),
        parts = (dir ? path.slice(0, -1) : path).split("/");
      check(
        [
          ...roots.values(),
          "03-课程笔记",
          "04-典型例题",
          "05-错题与薄弱点",
          "90-附件",
        ].includes(parts[0]) &&
          path.length <= 230 &&
          parts.every(
            (s) =>
              s &&
              s === s.trim() &&
              !Array.from(s).some((c) => c.charCodeAt(0) < 32) &&
              !/^[.]|[.]$|[\\:*?"<>|]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(
                s,
              ),
          ),
        t(
          "不支持此目录或路径，请使用高考资料包",
          "Invalid path. Choose a Gaokao study pack",
        ),
      );
      if (dir) {
        check(!size);
        continue;
      }
      const key = path.normalize("NFC").toLowerCase();
      check(!seen.has(key), t("包内有重复文件", "Duplicate file in pack"));
      seen.add(key);
      const image = parts[0] === "90-附件";
      check(
        parts.length >= 2 &&
          (image ? /\.(png|jpe?g|webp)$/i : /\.md$/i).test(path),
        t("不支持的文件：", "Unsupported file: ") + path,
      );
      total += size;
      check(
        size > 0 && total <= limit,
        t(
          "文件为空或解压后超过 32 MB",
          "Empty file or expanded size over 32 MiB",
        ),
      );
      const src = bytes.subarray(start, start + compressed);
      const data = method === 0 ? src.slice() : await inflate(src, size);
      check(data.length === size && crc(data) === sum);
      if (!image) check(!decode(data).includes("\0"));
      entries.push({ path, data, image });
    }
    check(
      pos === end && entries.some((e) => !e.image),
      t("未找到 V6 笔记", "No V6 notes found"),
    );
    return entries.sort((a, b) => Number(b.image) - Number(a.image));
  }
  let busy = false;
  async function run(file: File | undefined) {
    if (busy || !file) return;
    busy = true;
    let written = 0;
    try {
      // Preflight the entire archive before creating folders or files.
      const c = config();
      const entries = mapPack(await unpack(file), c);
      const pending: Entry[] = [];
      const plan: Preview = { add: [], skip: [], conflict: [] };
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
            plan.conflict.push(folder);
        }
        const existing = vault.getAbstractFileByPath(e.path);
        if (existing instanceof TFile) {
          const old = new Uint8Array(await vault.readBinary(existing));
          const identical =
            old.length === e.data.length &&
            old.every((x, i) => x === e.data[i]);
          (identical ? plan.skip : plan.conflict).push(e.path);
        } else if (existing || (await vault.adapter.exists(e.path))) {
          plan.conflict.push(e.path);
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
        if (image) await vault.createBinary(path, data.buffer);
        else await vault.create(path, decode(data));
        written++;
      }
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
      new Notice(
        "StudyFlow · " +
          t(
            "已写入 " + written + " 个文件，导入停止。",
            "Stopped after writing " + written + " files. ",
          ) +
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
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".zip,application/zip,application/x-zip-compressed";
    input.onchange = () => run(input.files?.[0]);
    input.click();
  }
  const title = t("导入 ZIP 资料包", "Import ZIP study pack");
  plugin.addCommand({ id: "import-study-zip", name: title, callback: choose });
  plugin.addRibbonIcon("file-archive", "StudyFlow · " + title, choose);
}
