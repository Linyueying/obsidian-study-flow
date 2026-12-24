import { Modal, Notice, TFile } from "obsidian";
import { mount, unmount } from "svelte";
import type StudyFlow from "../main";
import Library from "./Library.svelte";
import { msg } from "./controls";

export type Page =
  | "materials"
  | "mistakes"
  | "today"
  | "history"
  | "dashboard"
  | "vocabulary";

export class LibraryModal extends Modal {
  private component?: ReturnType<typeof mount>;
  constructor(
    private owner: StudyFlow,
    private initial: Page = "materials",
  ) {
    super(owner.app);
  }
  onOpen() {
    const {
      index,
      config: { zh },
    } = this.owner;
    const t = msg(zh);
    const titles = {
      materials: t("学习资料", "Study materials"),
      mistakes: t("错题管理", "Mistakes"),
      today: t("今日复习", "Today’s reviews"),
      history: t("复习记录", "Review history"),
      dashboard: t("学习仪表盘", "Dashboard"),
      vocabulary: t("批量导入生词", "Import vocabulary"),
    };
    this.setTitle(titles[this.initial]);
    this.modalEl.classList.add("sfq-modal");
    this.contentEl.classList.add("sfq-library");
    this.component = mount(Library, {
      target: this.contentEl,
      props: {
        owner: this.owner,
        initial: this.initial,
        title: (page: Page) => this.setTitle(titles[page]),
        openNote: async (path: string) => {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (!(file instanceof TFile)) {
            new Notice(t("文件已移动或删除", "File moved or deleted"));
            index.rebuild();
            return;
          }
          try {
            await this.app.workspace.getLeaf(false).openFile(file);
            this.close();
          } catch {
            new Notice(path);
          }
        },
      },
    });
  }
  onClose() {
    if (this.component) void unmount(this.component);
    this.owner.library = undefined;
  }
}
