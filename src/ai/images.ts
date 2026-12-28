import { arrayBufferToBase64 } from "obsidian";
import { imageTypes, maxBytes } from "../drafts";
import { fail } from "./protocol";

export const acceptImages = Object.keys(imageTypes).join(",");
const maxPages = 4;

// Derive the data URL type from the bytes, not the file name or the picker hint.
function imageType(bytes: ArrayBuffer) {
  const head = String.fromCharCode(
    ...new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)),
  );
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a"))
    return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  fail(
    "请选择 JPG、PNG、WebP 或 GIF 图片。",
    "Choose a JPG, PNG, WebP or GIF image.",
  );
}

// Keep one in-memory copy for both the local preview and the inline image block.
// The cap applies to the whole request, before base64 expansion.
export async function readImages(files: FileList) {
  const pages = Array.from(files);
  if (
    pages.length > maxPages ||
    pages.reduce((sum, f) => sum + f.size, 0) > maxBytes
  )
    fail(
      "一次最多 4 张图片，合计不超过 25 MiB。",
      "Choose up to 4 images totalling at most 25 MiB.",
    );
  const urls: string[] = [];
  for (const file of pages) {
    const bytes = await file.arrayBuffer();
    const mime = imageType(bytes);
    urls.push("data:" + mime + ";base64," + arrayBufferToBase64(bytes));
  }
  return urls;
}
