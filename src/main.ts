import { installStudyPack } from "./study-pack";
import { Notice, Plugin } from "obsidian";
import manifest from "../manifest.json";
import { CONFIG_VERSION, type Config, vaultConfig } from "./config";
import { blank, type Draft, type Mode, modes, words } from "./model";
import { context, repairLinks } from "./store";
import { DraftStore } from "./drafts";
import { MaterialIndex } from "./library";
import { type Page, STUDYFLOW_VIEW, StudyFlowView } from "./ui/library-view";
import { CaptureModal } from "./ui/capture";
import { btn, msg } from "./ui/controls";
import { TopicDialog } from "./ui/topic";
import { installSmart } from "./ui/smart";
import { SettingsTab } from "./ui/settings";

const previewSelector =
  ".markdown-preview-sizer, .markdown-preview-view, .markdown-embed";

// Obsidian processes frontmatter, introductory blocks and headings separately.
// Reuse the same controls when the first heading arrives, within this view only.
function placeQuickBar(
  section: HTMLElement,
  path: string,
  create: (doc: Document) => HTMLElement,
) {
  const preview = section.closest(previewSelector);
  const root = preview ?? section;
  const inView = (node: Element) => node.closest(previewSelector) === preview;
  const title = Array.from(root.querySelectorAll("h1")).find(inView);
  const bars = Array.from(
    root.querySelectorAll<HTMLElement>(".sfq-bar"),
  ).filter(inView);
  const bar =
    bars.find((b) => b.dataset.sfqPath === path) ??
    create(section.ownerDocument);
  bar.dataset.sfqPath = path;
  for (const other of bars) if (other !== bar) other.remove();
  if (title) {
    if (title.nextElementSibling !== bar) title.after(bar);
  } else if (section.firstElementChild !== bar) {
    section.prepend(bar);
  }
  return bar;
}

function isFutureConfig(raw: unknown) {
  return (
    typeof raw === "object" &&
    raw !== null &&
    !Array.isArray(raw) &&
    "schemaVersion" in raw &&
    typeof (raw as Record<string, unknown>).schemaVersion === "number" &&
    ((raw as Record<string, unknown>).schemaVersion as number) > CONFIG_VERSION
  );
}

export default class StudyFlow extends Plugin {
  // Obsidian may still have the previous manifest cached after a manual toggle.
  readonly buildVersion = manifest.version;
  config!: Config;
  configError?: string;
  draft?: Draft;
  drafts!: DraftStore;
  index!: MaterialIndex;
  library?: StudyFlowView;
  active?: CaptureModal;
  topicDialog?: TopicDialog;
  smart?: ReturnType<typeof installSmart>;
  importing?: () => boolean;
  writing = false;
  async onload() {
    const v = this.app.vault;
    const zh = navigator.language.startsWith("zh");
    const raw = await this.loadData();
    try {
      this.config = vaultConfig(
        raw,
        zh,
        (path) => !!v.getAbstractFileByPath(path),
      );
    } catch (error) {
      new Notice(
        msg(zh)(
          "StudyFlow 无法读取设置。请备份并检查插件的 data.json，或在设置页恢复预设后重新加载。",
          "StudyFlow could not load settings. Back up and check the plugin’s data.json, or reset in Settings and reload.",
        ),
        10000,
      );
      if (isFutureConfig(raw)) throw error;
      this.configError = error instanceof Error ? error.message : String(error);
      this.addSettingTab(new SettingsTab(this, zh));
      return;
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
    this.importing = installStudyPack(this, () => this.config);
    this.registerView(STUDYFLOW_VIEW, (leaf) => new StudyFlowView(leaf, this));
    this.smart = installSmart(this);
    this.addSettingTab(new SettingsTab(this));
    this.addRibbonIcon("book-plus", "StudyFlow", () => this.launch());
    this.addCommand({
      id: "quick-add",
      name: t("快速录入", "Quick capture"),
      callback: () => this.launch(),
    });
    if (this.config.legacy)
      this.addCommand({
        id: "new-topic",
        name: t("新建专题", "New topic"),
        callback: () =>
          this.newTopic(
            context(this.config, this.app.workspace.getActiveFile()?.path ?? "")
              .subject,
          ),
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
      const callback = () => void this.openWorkspace(id);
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
      const heading = elRoot.querySelector("h1");
      const info = ctx.getSectionInfo?.(elRoot);
      if (!heading && info?.lineStart !== 0) return;
      // The first block can be rendered before the title is even in the DOM.
      const first = this.app.metadataCache
        .getCache?.(path)
        ?.headings?.find((entry) => entry.level === 1);
      if (
        first &&
        (!heading || (info && info.lineStart > first.position.start.line))
      )
        return;
      const makeBar = (doc: Document) => {
        const bar = doc.createElement("div");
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
        if (this.config.legacy) {
          bar.classList.add("sfq-with-topics");
          btn(
            bar,
            t("新建专题", "New topic"),
            () => this.newTopic(context(this.config, path).subject),
            "sfq-new-topic",
            "folder-plus",
          );
        }
        this.smart?.addButton(bar);
        return bar;
      };
      const bar = placeQuickBar(elRoot, path, makeBar);
      if (!elRoot.closest(previewSelector)) {
        // Some mobile renders attach the processed sections together later.
        elRoot.ownerDocument.defaultView?.requestAnimationFrame(() => {
          if (
            bar.isConnected &&
            elRoot.isConnected &&
            elRoot.closest(previewSelector)
          )
            placeQuickBar(elRoot, path, makeBar);
        });
      }
    });
    this.register(() => {
      document.querySelectorAll(".sfq-bar").forEach((e) => e.remove());
      const activeDoc = (globalThis as { activeDocument?: Document })
        .activeDocument;
      if (activeDoc && activeDoc !== document)
        activeDoc.querySelectorAll(".sfq-bar").forEach((e) => e.remove());
      this.library = undefined;
      this.topicDialog?.close();
      this.active?.close();
      this.drafts.close();
      this.draft = undefined;
    });
  }
  async openWorkspace(page: Page) {
    if (this.writing) return;
    const existing = this.app.workspace.getLeavesOfType(STUDYFLOW_VIEW)[0];
    if (existing) {
      await this.app.workspace.revealLeaf(existing);
      if (existing.view instanceof StudyFlowView) {
        this.library = existing.view;
        existing.view.navigate(page);
      }
      return;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: STUDYFLOW_VIEW,
      active: true,
      state: { page },
    });
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof StudyFlowView) this.library = leaf.view;
  }
  newTopic(initial: string, select?: (name: string) => void) {
    if (
      this.writing ||
      this.topicDialog ||
      this.smart?.active ||
      !this.config.legacy
    )
      return;
    this.topicDialog = new TopicDialog(this, initial, select);
    this.topicDialog.open();
  }
  launch(mode: Mode = 0, path?: string, text = "") {
    if (this.writing || this.active || this.topicDialog || this.smart?.active)
      return;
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
