import { Modal, Notice } from "obsidian";
import { mount, unmount } from "svelte";
import type StudyFlow from "../main";
import type { Config } from "../config";
import type { Draft } from "../model";
import { hasContent } from "../drafts";
import { save } from "../store";
import { msg } from "./controls";
import Capture from "./Capture.svelte";

export class CaptureModal extends Modal {
  private component?: { sync: () => void };
  private saved = false;
  private resize = () => {
    const viewport = this.modalEl.ownerDocument.defaultView?.visualViewport;
    if (viewport)
      this.modalEl.style.setProperty(
        "--sfq-visible",
        Math.max(165, viewport.height - 12) + "px",
      );
  };
  constructor(
    readonly owner: StudyFlow,
    readonly d: Draft,
    readonly cfg: Config,
  ) {
    super(owner.app);
  }
  onOpen() {
    this.modalEl.classList.add("sfq-modal");
    this.setTitle("StudyFlow");
    this.resize();
    this.modalEl.ownerDocument.defaultView?.visualViewport?.addEventListener(
      "resize",
      this.resize,
    );
    this.contentEl.classList.add("sfq-capture");
    this.component = mount(Capture, {
      target: this.contentEl,
      props: { modal: this },
    });
  }
  sync(snapshot: Draft) {
    if (this.saved) return;
    Object.assign(this.d, snapshot);
    if (hasContent(this.d)) {
      this.owner.draft = this.d;
      this.owner.drafts.schedule(this.d);
      if (this.owner.active !== this) void this.owner.drafts.flush();
    } else if (this.owner.draft === this.d) {
      this.owner.draft = undefined;
      void this.owner.drafts.write();
    }
  }
  async submit(again: boolean) {
    const { d, cfg: c, owner } = this,
      t = msg(c.zh);
    await owner.drafts.write(d);
    const { note, warnings, metadata } = await save(
      this.app,
      { ...c, backlinks: d.backlinks ?? c.backlinks },
      d,
    );
    owner.draft = undefined;
    this.saved = !again;
    void owner.drafts.write();
    owner.index.apply(note, metadata);
    owner.config.last = d.subject;
    void owner
      .saveData(owner.config)
      .catch(() => new Notice(t("无法保存偏好", "Preferences not saved")));
    new Notice(
      t("已保存 ", "Saved ") +
        note.basename +
        (warnings.length
          ? t("。未回写 ", " · Backlink failed ") + warnings.join(", ")
          : ""),
    );
    if (!again && owner.active === this) {
      this.close();
      await this.app.workspace
        .getLeaf(false)
        .openFile(note)
        .catch(() => new Notice(note.path));
    }
  }
  onClose() {
    this.modalEl.ownerDocument.defaultView?.visualViewport?.removeEventListener(
      "resize",
      this.resize,
    );
    this.component?.sync();
    this.owner.active = undefined;
    if (this.component) void unmount(this.component);
    void this.owner.drafts.flush();
  }
}
