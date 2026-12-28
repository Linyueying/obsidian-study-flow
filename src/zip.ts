import { msg } from "./ui/controls";

export const decodeUtf8 = (b: Uint8Array) =>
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

// Inspect names and sizes first. Callers apply their own path and expansion
// limits before reading an entry. No archive paths are written here.
export function openZip(buffer: ArrayBuffer, zh: boolean) {
  const t = msg(zh);
  const check = (ok: unknown) => {
    if (!ok)
      throw Error(
        t("资料包格式不支持或文件已损坏", "Unsupported or damaged ZIP"),
      );
  };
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
  const bytes = new Uint8Array(buffer),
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
  type RawItem = {
    path: string;
    dir: boolean;
    size: number;
    read(): Promise<Uint8Array<ArrayBuffer>>;
  };
  const rawItems: RawItem[] = [];
  let pos = central;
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
    const path = decodeUtf8(bytes.subarray(pos + 46, pos + 46 + len));
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    check(
      start + compressed <= central &&
        method === u16(local + 8) &&
        flags === u16(local + 6) &&
        path ===
          decodeUtf8(bytes.subarray(local + 30, local + 30 + u16(local + 26))),
    );
    pos += 46 + len + u16(pos + 30) + u16(pos + 32);
    check(pos <= end);
    rawItems.push({
      path,
      dir: path.endsWith("/"),
      size,
      async read() {
        const src = bytes.subarray(start, start + compressed);
        const data = method === 0 ? src.slice() : await inflate(src, size);
        check(data.length === size && crc(data) === sum);
        return data;
      },
    });
  }
  check(pos === end);
  return rawItems;
}
