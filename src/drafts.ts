import type { App } from "obsidian";
import { blank, modes, type Draft } from "./model";

export const imageTypes: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};
export const maxBytes = 25 * 1024 * 1024;
export const maxImages = 12;

export function hasContent(d: Draft) {
  return !!(
    d.text ||
    d.title ||
    d.answer ||
    d.thought ||
    d.source ||
    d.date ||
    d.cause ||
    d.images.length ||
    d.answerImages.length
  );
}

function restorePhotos(photos: unknown, limit: number) {
  const out: { file: File; ext: string }[] = [];
  if (!Array.isArray(photos)) return out;
  for (const photo of photos.slice(0, limit)) {
    const blob = photo?.blob;
    if (
      !(blob instanceof Blob) ||
      !blob.size ||
      blob.size > maxBytes ||
      typeof photo.name !== "string" ||
      !Object.prototype.hasOwnProperty.call(imageTypes, blob.type)
    )
      continue;
    out.push({
      file: new File([blob], photo.name, { type: blob.type }),
      ext: imageTypes[blob.type],
    });
  }
  return out;
}

function restore(fields: unknown, photos: unknown, answerPhotos: unknown) {
  if (
    fields === undefined &&
    photos === undefined &&
    answerPhotos === undefined
  )
    return { draft: undefined, damaged: false };
  const bad = { draft: undefined, damaged: true };
  if (!fields || typeof fields !== "object") return bad;
  const data = fields as Record<string, unknown>;
  const mode = modes.find((m) => m === data.mode);
  if (mode === undefined || data.version !== 1) return bad;
  const draft = blank(mode);
  for (const key of [
    "subject",
    "topic",
    "unit",
    "title",
    "text",
    "answer",
    "thought",
    "source",
    "date",
  ] as const) {
    const value = data[key];
    if (typeof value !== "string") return bad;
    draft[key] = value;
  }
  if (typeof data.cause === "string") draft.cause = data.cause;
  if (typeof data.backlinks === "boolean") draft.backlinks = data.backlinks;
  draft.images = restorePhotos(photos, maxImages);
  draft.answerImages = restorePhotos(
    answerPhotos,
    Math.max(0, maxImages - draft.images.length),
  );
  const expectedAnswers =
    typeof data.answerCount === "number" ? data.answerCount : 0;
  return {
    draft: hasContent(draft) ? draft : undefined,
    damaged:
      draft.images.length !== data.count ||
      draft.answerImages.length !== expectedAnswers,
  };
}

// A vault-local identifier avoids collisions between vaults with the same display name.
// Only the identifier goes into localStorage. IndexedDB stores the binary data.
export class DraftStore {
  private db?: IDBDatabase;
  private lastFiles?: File[];
  private lastAnswerFiles?: File[];
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Draft;
  private warned = false;
  private revision = 0;

  constructor(
    private warn: (
      problem: "unavailable" | "damaged" | "write" | "clear",
    ) => void,
  ) {}

  async open(app: App) {
    try {
      const key = "studyflow.draft-id";
      let id: unknown = app.loadLocalStorage(key);
      if (!id) {
        id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
        app.saveLocalStorage(key, id);
      }
      if (typeof id !== "string") throw Error("Invalid draft ID");
      const request = indexedDB.open("studyflow-" + id, 1);
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onupgradeneeded = () =>
          request.result.createObjectStore("draft");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = this.db.transaction("draft");
      const store = tx.objectStore("draft");
      const fields = store.get("fields"),
        images = store.get("images"),
        answerImages = store.get("answerImages");
      await completed(tx);
      const { draft, damaged } = restore(
        fields.result,
        images.result,
        answerImages.result,
      );
      if (damaged) this.warn("damaged");
      return draft;
    } catch {
      this.db?.close();
      this.db = undefined;
      this.warn("unavailable");
      return undefined;
    }
  }

  // Throttle rather than debounce so continuous typing still gets checkpoints.
  schedule(d: Draft) {
    this.pending = d;
    this.timer ??= setTimeout(() => void this.flush(), 350);
  }

  flush() {
    return this.pending ? this.write(this.pending) : Promise.resolve();
  }

  get canRestore() {
    return !!this.db && !this.warned;
  }

  async write(d?: Draft) {
    clearTimeout(this.timer);
    this.timer = this.pending = undefined;
    if (!this.db) return;
    const revision = ++this.revision;
    const clear = !d || !hasContent(d);
    try {
      // IndexedDB serializes readwrite transactions in creation order. Enqueue
      // synchronously so closing/clearing cannot race a delayed older write.
      const tx = this.db.transaction("draft", "readwrite");
      const store = tx.objectStore("draft");
      let files: File[] | undefined;
      let answerFiles: File[] | undefined;
      try {
        if (clear) {
          store.clear();
          this.lastFiles = undefined;
          this.lastAnswerFiles = undefined;
        } else {
          const { images, answerImages = [], ...fields } = d;
          store.put(
            {
              ...fields,
              version: 1,
              count: images.length,
              answerCount: answerImages.length,
            },
            "fields",
          );
          files = images.map((i) => i.file);
          if (
            this.lastFiles?.length !== files.length ||
            files.some((file, i) => file !== this.lastFiles?.[i])
          ) {
            this.lastFiles = undefined;
            store.put(
              files.map((file) => ({
                name: file.name,
                blob: file.slice(0, file.size, file.type),
              })),
              "images",
            );
          }
          answerFiles = answerImages.map((i) => i.file);
          if (
            this.lastAnswerFiles?.length !== answerFiles.length ||
            answerFiles.some((file, i) => file !== this.lastAnswerFiles?.[i])
          ) {
            this.lastAnswerFiles = undefined;
            store.put(
              answerFiles.map((file) => ({
                name: file.name,
                blob: file.slice(0, file.size, file.type),
              })),
              "answerImages",
            );
          }
        }
      } catch (error) {
        tx.abort();
        throw error;
      }
      await completed(tx);
      if (revision === this.revision) {
        this.lastFiles = files;
        this.lastAnswerFiles = answerFiles;
      }
      this.warned = false;
    } catch {
      this.lastFiles = undefined;
      this.lastAnswerFiles = undefined;
      if (!this.warned || clear) this.warn(clear ? "clear" : "write");
      this.warned = true;
    }
  }

  close() {
    void this.flush();
    this.db?.close();
    this.db = undefined;
  }
}

function completed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
