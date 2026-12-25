import {
  ItemView,
  Notice,
  TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import { mount, unmount } from "svelte";
import type StudyFlow from "../main";
import Library from "./Library.svelte";
import { msg } from "./controls";

export const STUDYFLOW_VIEW = "studyflow-view";

export type Page =
  | "materials"
  | "mistakes"
  | "today"
  | "history"
  | "dashboard"
  | "vocabulary";

const validPages = new Set<Page>([
  "materials",
  "mistakes",
  "today",
  "history",
  "dashboard",
  "vocabulary",
]);

function pageTitles(zh: boolean): Record<Page, string> {
  const t = msg(zh);
  return {
    materials: t("学习资料", "Study materials"),
    mistakes: t("错题管理", "Mistakes"),
    today: t("今日复习", "Today’s reviews"),
    history: t("复习记录", "Review history"),
    dashboard: t("学习仪表盘", "Dashboard"),
    vocabulary: t("批量导入生词", "Import vocabulary"),
  };
}

export class StudyFlowView extends ItemView {
  private component?: { go: (page: Page, filter?: string) => void };
  private page: Page = "dashboard";

  constructor(
    leaf: WorkspaceLeaf,
    private owner: StudyFlow,
  ) {
    super(leaf);
  }

  getViewType() {
    return STUDYFLOW_VIEW;
  }

  getIcon() {
    return "chart-column";
  }

  getDisplayText() {
    const zh = this.owner.config?.zh ?? false;
    return "StudyFlow · " + pageTitles(zh)[this.page];
  }

  getState(): Record<string, unknown> {
    return { page: this.page };
  }

  async setState(state: unknown, result: ViewStateResult) {
    const candidate =
      state && typeof state === "object"
        ? (state as Record<string, unknown>).page
        : undefined;
    if (typeof candidate === "string" && validPages.has(candidate as Page)) {
      this.page = candidate as Page;
      this.component?.go(this.page);
      this.updateTitle();
    }
    await super.setState(state, result);
  }

  navigate(page: Page) {
    this.page = page;
    this.component?.go(page);
    this.updateTitle();
  }

  private updateTitle() {
    (
      this.leaf as WorkspaceLeaf & { updateHeader?: () => void }
    ).updateHeader?.();
  }

  async onOpen() {
    const {
      index,
      config: { zh },
    } = this.owner;
    const t = msg(zh);
    this.owner.library = this;
    this.contentEl.empty();
    this.contentEl.classList.add("sfq-view", "sfq-library");
    this.component = mount(Library, {
      target: this.contentEl,
      props: {
        owner: this.owner,
        initial: this.page,
        title: (page: Page) => {
          this.page = page;
          this.updateTitle();
        },
        openNote: async (path: string) => {
          const file = this.app.vault.getAbstractFileByPath(path);
          if (!(file instanceof TFile)) {
            new Notice(t("文件已移动或删除", "File moved or deleted"));
            index.rebuild();
            return;
          }
          try {
            await this.app.workspace.getLeaf("tab").openFile(file);
          } catch {
            new Notice(path);
          }
        },
      },
    });
  }

  async onClose() {
    if (this.component) {
      await unmount(this.component);
      this.component = undefined;
    }
    this.contentEl.empty();
    if (this.owner.library === this) this.owner.library = undefined;
  }
}
