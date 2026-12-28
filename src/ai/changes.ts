import { TFile, TFolder, type Vault } from "obsidian";
import { fail } from "./protocol";

export interface Snapshot {
  path: string;
  file: TFile | null;
  before: string | null;
  after: string;
  done: boolean;
}

export interface Changes {
  deps: Snapshot[];
  changes: Snapshot[];
}

export async function take(vault: Vault, path: string): Promise<Snapshot> {
  const file = vault.getAbstractFileByPath(path);
  if (!file) {
    if (
      (await vault.adapter.exists(path)) ||
      vault
        .getMarkdownFiles()
        .some(
          (x) =>
            x.path.normalize().toLowerCase() === path.normalize().toLowerCase(),
        )
    )
      fail(
        "存在同名或尚未加载的文件，请检查 " + path,
        "Conflicting or unindexed file at " + path,
      );
    return { path, file: null, before: null, after: "", done: false };
  }
  if (!(file instanceof TFile) || file.extension !== "md" || file.path !== path)
    fail("路径已被占用，请检查 " + path, "Path already in use " + path);
  const before = await vault.read(file);
  return { path, file, before, after: before, done: false };
}

// Show a compact diff only if every original line remains intact and in order.
export function insertions(before: string, after: string) {
  const a = before.split(/\r?\n/),
    b = after.split(/\r?\n/);
  if (a[a.length - 1] === "") a.pop();
  const added = [];
  let i = 0;
  for (const line of b) {
    if (i < a.length && a[i] === line) i++;
    else if (line.trim()) added.push("+ " + line);
  }
  return i === a.length && added.length ? added.join("\n") : null;
}

async function checkSnapshot(vault: Vault, rec: Snapshot) {
  const file = vault.getAbstractFileByPath(rec.path);
  const expected = rec.done ? rec.after : rec.before;
  if (expected === null) {
    if (file || (await vault.adapter.exists(rec.path)))
      fail(
        "预览后出现同名文件，未覆盖。请重新核对 " + rec.path,
        "A new file already exists at " + rec.path,
      );
  } else if (
    !(file instanceof TFile) ||
    file !== rec.file ||
    file.path !== rec.path ||
    (await vault.read(file)) !== expected
  ) {
    fail(
      "文件已变动，请重新核对 " + rec.path,
      "File changed since preview " + rec.path,
    );
  }
}
async function ensureFolder(vault: Vault, path: string) {
  let prefix = "";
  for (const part of path.split("/").slice(0, -1)) {
    prefix = prefix ? prefix + "/" + part : part;
    if (!vault.getAbstractFileByPath(prefix)) await vault.createFolder(prefix);
    if (!(vault.getAbstractFileByPath(prefix) instanceof TFolder))
      fail("目标目录被文件占用。", "A file blocks the target directory.");
  }
}

// Each edit is a create or a guarded insertion. Never roll back by deleting user files.
// On retry require the completed edits and all remaining inputs to still match the review.
export async function commit(vault: Vault, plan: Changes, guard: () => void) {
  guard();
  for (const item of [...plan.deps, ...plan.changes])
    await checkSnapshot(vault, item);
  for (const item of plan.changes) {
    if (item.done) continue;
    guard();
    if (item.before === null) {
      await ensureFolder(vault, item.path);
      await checkSnapshot(vault, item);
      guard();
      item.file = await vault.create(item.path, item.after);
    } else {
      const file = item.file;
      if (!file) fail("原文件已移除。", "Original file removed.");
      await vault.process(file, (current) => {
        guard();
        if (file.path !== item.path || current !== item.before)
          fail(
            "原文件已变动，停止写入 " + item.path,
            "File changed. Stopped before writing " + item.path,
          );
        return item.after;
      });
    }
    item.done = true;
  }
}
