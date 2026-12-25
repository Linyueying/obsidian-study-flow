import { installStudyPack } from "./study-pack";
import { Notice, Plugin } from "obsidian";
import { type Config, loadConfig } from "./config";
import { blank, type Draft, type Mode, modes, words } from "./model";
import { context, repairLinks } from "./store";
import { DraftStore } from "./drafts";
import { MaterialIndex } from "./library";
import { LibraryModal } from "./ui/library-modal";
import { CaptureModal } from "./ui/capture";
import { btn, msg } from "./ui/controls";
import { SettingsTab } from "./ui/settings";

export default class StudyFlow extends Plugin {
  config!: Config;
  draft?: Draft;
  drafts!: DraftStore;
  index!: MaterialIndex;
  library?: LibraryModal;
  active?: CaptureModal;
  writing = false;
  async onload() {
    const v = this.app.vault;
    const legacy =
      !!v.getAbstractFileByPath("知识库.md") &&
      !!v.getAbstractFileByPath("92-数据库") &&
      !!v.getAbstractFileByPath("03-课程笔记");
    const zh = navigator.language.startsWith("zh");
    try {
      this.config = loadConfig(await this.loadData(), legacy, zh);
    } catch (error) {
      new Notice(
        msg(zh)(
          "StudyFlow 无法读取设置。请备份并检查插件的 data.json，或安装兼容版本后重新加载。",
          "StudyFlow could not load settings. Back up and check the plugin’s data.json or install a compatible version, then reload.",
        ),
        10000,
      );
      throw error;
    }
    const t = msg(this.config.zh);
    this.drafts = new DraftStore((problem) => {
      const messages = {
        unavailable: t(
          "草稿存储不可用，本次只在内存中保留。",
          "Draft storage unavailable. Drafts are in memory only.",
        ),
        damaged: t(
          "部分草稿数据损坏，请检查恢复的文字和图片。",
          "Some draft data is damaged. Check recovered text and images.",
        ),
        write: t(
          "草稿未写入本机，请检查存储空间并及时保存笔记。",
          "Draft not backed up. Check device storage and save the note.",
        ),
        clear: t(
          "本机草稿未清除，重启后请核对，避免重复保存。",
          "Could not clear the local draft. Check for duplicates after restarting.",
        ),
      };
      new Notice(messages[problem], 8000);
    });
    this.draft = await this.drafts.open(this.app);
    if (this.draft)
      new Notice(
        t(
          "发现未完成的草稿，打开快速录入即可恢复。",
          "Unsaved draft found. Open Quick capture to resume.",
        ),
      );
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.hidden) void this.drafts.flush();
    });
    this.registerDomEvent(window, "pagehide", () => void this.drafts.flush());
    this.index = new MaterialIndex(this.app, () => this.config);
    this.index.start(this);
    installStudyPack(this, this.config.zh);
    this.addSettingTab(new SettingsTab(this));
    this.addRibbonIcon("book-plus", "StudyFlow", () => this.launch());
    this.addCommand({
      id: "quick-add",
      name: t("快速录入", "Quick capture"),
      callback: () => this.launch(),
    });
    modes.forEach((i) =>
      this.addCommand({
        id: ["example", "concept", "mistake"][i],
        name: words(this.config.zh)[i],
        callback: () => this.launch(i),
      }),
    );
    this.addCommand({
      id: "selection",
      name: t("录入所选文字", "Capture selection"),
      editorCallback: (ed) => this.launch(1, undefined, ed.getSelection()),
    });
    for (const [id, name] of [
      ["materials", t("浏览学习资料", "Browse study materials")],
      ["mistakes", t("错题管理中心", "Mistake center")],
      ["today", t("今日复习", "Today's reviews")],
      ["history", t("复习记录", "Review history")],
      ["dashboard", t("学习仪表盘", "Study dashboard")],
      ["vocabulary", t("批量导入生词", "Import vocabulary")],
    ] as const) {
      const callback = () => {
        if (!this.library && !this.writing) {
          this.library = new LibraryModal(this, id);
          this.library.open();
        }
      };
      this.addCommand({ id, name, callback });
      if (id === "dashboard")
        this.addRibbonIcon("chart-column", "StudyFlow · " + name, callback);
    }
    this.addCommand({
      id: "repair-links",
      name: t(
        "修复当前笔记的同名专题和单元链接",
        "Repair ambiguous topic and unit links in current note",
      ),
      callback: async () => {
        const file = this.app.workspace.getActiveFile();
        try {
          const changed =
            file &&
            file.extension === "md" &&
            (await repairLinks(this.app, this.config, file));
          new Notice(
            changed
              ? t("已修复当前笔记的关联", "Repaired links in current note")
              : t(
                  "当前笔记没有可安全修复的关联",
                  "No ambiguous links could be safely repaired",
                ),
          );
        } catch (error) {
          new Notice(String(error));
        }
      },
    });
    this.registerMarkdownPostProcessor((elRoot, ctx) => {
      const path = ctx.sourcePath;
      if (!context(this.config, path).show) return;
      const h = elRoot.querySelector("h1");
      if (!h || h.nextElementSibling?.classList.contains("sfq-bar")) return;
      const bar = h.ownerDocument.createElement("div");
      bar.className = "sfq-bar";
      modes.forEach((i) =>
        btn(
          bar,
          this.config.zh
            ? ["加例题", "记知识点", "记错题"][i]
            : words(false)[i],
          () => this.launch(i, path),
          "sfq-t" + i,
          ["book-open", "lightbulb", "circle-alert"][i],
        ),
      );
      h.after(bar);
    });
    this.register(() => {
      document.querySelectorAll(".sfq-bar").forEach((e) => e.remove());
      this.library?.close();
      this.active?.close();
      this.drafts.close();
      this.draft = undefined;
    });
  }
  launch(mode: Mode = 0, path?: string, text = "") {
    if (this.writing || this.active) return;
    const c = this.config,
      ctx = context(c, path ?? this.app.workspace.getActiveFile()?.path ?? "");
    if (this.draft)
      new Notice(
        c.zh
          ? "已恢复上次草稿，请先保存或清空"
          : "Recovered draft. Save or clear it first.",
      );
    const d = this.draft ?? {
      ...blank(
        mode,
        ctx.subject || (c.subjects.includes(c.last) ? c.last : ""),
        ctx.topic,
        ctx.unit,
      ),
      text,
    };
    this.active = new CaptureModal(this, d, c);
    this.active.open();
  }
}
