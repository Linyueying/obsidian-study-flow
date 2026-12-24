import {
  Plugin,
  Modal,
  Notice,
  PluginSettingTab,
  Setting,
  setIcon,
} from "obsidian";
import {
  blank,
  Config,
  dateKey,
  Draft,
  Mode,
  modes,
  paths,
  preset,
  splitAnswer,
  titleFor,
  validate,
  words,
} from "./model";
import { choices, context, save } from "./store";

function el<K extends keyof HTMLElementTagNameMap>(
  p: HTMLElement,
  tag: K,
  cls = "",
  label = "",
) {
  const e = p.ownerDocument.createElement(tag);
  e.className = cls;
  e.textContent = label;
  p.append(e);
  return e;
}
function btn(
  p: HTMLElement,
  label: string,
  action: () => void,
  cls = "",
  icon = "",
) {
  const b = el(p, "button", cls);
  b.type = "button";
  if (icon) setIcon(el(b, "span", "sfq-icon"), icon);
  el(b, "span", "", label);
  b.onclick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    action();
  };
  return b;
}
const msg = (zh: boolean) => (cn: string, en: string) => (zh ? cn : en);
class Sheet extends Modal {
  urls: string[] = [];
  busy = false;
  done = false;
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
    const { cfg: c, d } = this,
      t = msg(c.zh);
    this.modalEl.classList.add("sfq-modal");
    this.setTitle("StudyFlow");
    this.resize();
    this.modalEl.ownerDocument.defaultView?.visualViewport?.addEventListener(
      "resize",
      this.resize,
    );
    this.contentEl.classList.add("sfq-capture");
    const sc = el(this.contentEl, "div", "sfq-scroll"),
      tabs = el(sc, "div", "sfq-tabs"),
      subjects = el(sc, "div", "sfq-subjects");
    const fields = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
    function field(
      p: HTMLElement,
      key: "title" | "text" | "answer" | "thought" | "source" | "date",
      label: string,
      rows = 0,
    ) {
      const w = el(p, "label", "sfq-field");
      el(w, "span", "sfq-label", label);
      const e = el(w, rows ? "textarea" : "input");
      if (e.tagName === "TEXTAREA") (e as HTMLTextAreaElement).rows = rows;
      if (key === "date") (e as HTMLInputElement).type = "date";
      e.value = d[key];
      fields.set(key, e);
      e.oninput = () => {
        d[key] = e.value;
        update();
      };
      return e;
    }
    const title = field(sc, "title", t("标题 · 可留空", "Title · optional"));
    const body = field(sc, "text", t("正文", "Content"), 4);
    body.placeholder = t(
      "粘贴文字、公式或直接添加图片",
      "Paste notes, formulas or add a photo",
    );
    const tools = el(sc, "div", "sfq-tools");
    const pics = el(sc, "input", "sfq-file"),
      doc = el(sc, "input", "sfq-file");
    pics.type = doc.type = "file";
    pics.accept = "image/jpeg,image/png,image/webp,image/gif";
    pics.multiple = true;
    doc.accept = ".md,.txt,text/markdown,text/plain";
    btn(tools, t("添加图片", "Images"), () => pics.click(), "", "image-plus");
    btn(tools, t("导入文档", "MD / TXT"), () => doc.click(), "", "file-text");
    const thumbs = el(sc, "div", "sfq-thumbs");
    const images = () => {
      this.free();
      thumbs.replaceChildren();
      d.images.forEach(({ file }, i) => {
        const u = URL.createObjectURL(file);
        this.urls.push(u);
        const card = el(thumbs, "div", "sfq-pic"),
          img = el(card, "img");
        img.src = u;
        img.alt = file.name;
        btn(
          card,
          "",
          () => {
            d.images.splice(i, 1);
            images();
          },
          "",
          "x",
        ).setAttribute(
          "aria-label",
          t("移除图片", "Remove image") + " " + (i + 1),
        );
      });
      update();
    };
    const add = (files: File[]) => {
      if (this.busy) return;
      let skipped = false;
      for (const file of files) {
        const ext = (
          {
            "image/jpeg": "jpg",
            "image/png": "png",
            "image/gif": "gif",
            "image/webp": "webp",
          } as Record<string, string>
        )[file.type];
        if (
          !ext ||
          !file.size ||
          file.size > 25 * 1024 * 1024 ||
          d.images.length >= 12
        ) {
          skipped = true;
          continue;
        }
        d.images.push({ file, ext });
      }
      images();
      if (skipped)
        new Notice(
          t(
            "部分图片未添加。限 12 张，每张 25 MB，支持 JPG/PNG/GIF/WebP",
            "Some files skipped. Use up to 12 JPG/PNG/GIF/WebP images, 25 MB each.",
          ),
        );
    };
    pics.onchange = () => {
      add(Array.from(pics.files || []));
      pics.value = "";
    };
    sc.onpaste = (e) => {
      const f = Array.from(e.clipboardData?.files || []);
      if (f.length) {
        e.preventDefault();
        add(f);
      }
    };
    sc.ondragover = (e) => e.preventDefault();
    sc.ondrop = (e) => {
      e.preventDefault();
      add(Array.from(e.dataTransfer?.files || []));
    };
    doc.onchange = async () => {
      const f = doc.files?.[0];
      doc.value = "";
      if (!f || this.busy) return;
      if (!/\.(md|txt)$/i.test(f.name) || f.size > 2097152) {
        new Notice(
          t("请选择 2 MB 以内的 MD/TXT", "Choose an MD/TXT file up to 2 MB"),
        );
        return;
      }
      lock(true);
      try {
        const raw = new TextDecoder("utf-8", { fatal: true }).decode(
          await f.arrayBuffer(),
        );
        if (!d.title && !d.text)
          title.value = d.title = f.name.replace(/\.[^.]+$/, "");
        body.value = d.text = [d.text, raw].filter(Boolean).join("\n\n");
        update();
      } catch {
        new Notice(t("请选择 UTF-8 文本", "Expected UTF-8 text"));
      } finally {
        lock(false);
      }
    };
    const answer = el(sc, "details", "sfq-group"),
      summary = el(answer, "summary"),
      extracted = el(answer, "div", "sfq-extracted");
    field(
      answer,
      "answer",
      t(
        "单独填写会保留上方完整正文",
        "Manual entry keeps the full original text",
      ),
      3,
    );
    const more = el(sc, "details", "sfq-group"),
      details = el(more, "summary");
    const options = (key: "topic" | "unit", name: string) => {
      const label = el(more, "label", "sfq-field");
      el(label, "span", "sfq-label", name);
      const list = el(label, "select");
      list.onchange = () => {
        d[key] = list.value;
        update();
      };
      return () => {
        list.replaceChildren();
        el(list, "option", "", "—").value = "";
        for (const f of choices(
          this.app,
          c.folders[key === "topic" ? "topics" : "units"],
          d.subject,
        ))
          el(list, "option", "", f.basename).value = f.basename;
        list.value = d[key];
        list.disabled = list.options.length === 1 && !d[key];
      };
    };
    const topics = options("topic", t("专题", "Topic")),
      units = options("unit", t("单元", "Unit"));
    const row = el(more, "label", "sfq-check"),
      box = el(row, "input");
    box.type = "checkbox";
    box.checked = c.backlinks;
    el(row, "span", "", t("同时更新关联页", "Also update linked pages"));
    field(more, "thought", t("思路与易错点", "Notes and pitfalls"), 2);
    field(more, "source", t("来源", "Source"));
    const date = field(more, "date", t("下次复习", "Review date"));
    const days = el(more, "div", "sfq-tools");
    for (const n of [1, 3, 7, 0])
      btn(days, n ? "+" + n + t(" 天", "d") : t("清除", "None"), () => {
        d.date = date.value = n ? dateKey(n) : "";
        update();
      });
    const foot = el(this.contentEl, "div", "sfq-foot"),
      info = el(foot, "div", "sfq-info"),
      actions = el(foot, "div", "sfq-actions");
    info.setAttribute("role", "status");
    let armed = 0;
    const reset = (keep: boolean) => {
      Object.assign(
        d,
        blank(d.mode, d.subject, keep ? d.topic : "", keep ? d.unit : ""),
      );
      fields.forEach((e) => (e.value = ""));
      answer.open = more.open = false;
      armed = 0;
      clear.textContent = t("清空", "Clear");
      sc.scrollTop = 0;
      topics();
      units();
      images();
    };
    const clear = btn(
      actions,
      t("清空", "Clear"),
      () => {
        if (Date.now() < armed) reset(false);
        else {
          armed = Date.now() + 3500;
          clear.textContent = t("确认", "Sure?");
          window.setTimeout(() => {
            if (Date.now() >= armed) clear.textContent = t("清空", "Clear");
          }, 3600);
        }
      },
      "sfq-reset",
    );
    const lock = (v: boolean) => {
      this.busy = this.owner.writing = v;
      sc.inert = v;
      actions.querySelectorAll("button").forEach((b) => (b.disabled = v));
    };
    const submit = async (again: boolean) => {
      if (this.busy) return;
      lock(true);
      try {
        const { note, warnings } = await save(
          this.app,
          { ...c, backlinks: box.checked },
          d,
        );
        this.owner.draft = undefined;
        this.owner.config.last = d.subject;
        void this.owner
          .saveData(this.owner.config)
          .catch(() => new Notice(t("无法保存偏好", "Preferences not saved")));
        new Notice(
          t("已保存 ", "Saved ") +
            note.basename +
            (warnings.length
              ? t("。未回写 ", " · Backlink failed ") + warnings.join(", ")
              : ""),
        );
        if (this.owner.active !== this) return;
        if (again) reset(true);
        else {
          this.done = true;
          this.close();
          await this.app.workspace
            .getLeaf(false)
            .openFile(note)
            .catch(() => new Notice(note.path));
        }
      } catch (e) {
        new Notice(String(e));
      } finally {
        lock(false);
      }
    };
    btn(
      actions,
      t("保存并继续", "Save + next"),
      () => submit(true),
      "sfq-again",
    );
    btn(
      actions,
      t("保存并打开", "Save & open"),
      () => submit(false),
      "sfq-save",
      "check",
    );
    this.contentEl.onkeydown = (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        void submit(false);
      }
    };
    const modeButtons = modes.map((i) =>
      btn(tabs, words(c.zh)[i], () => {
        d.mode = i;
        update();
      }),
    );
    const subjectButtons = c.subjects.map((s, i) =>
      btn(
        subjects,
        s,
        () => {
          if (s !== d.subject) {
            d.subject = s;
            d.topic = d.unit = "";
            topics();
            units();
            update();
          }
        },
        "sfq-s" + i,
      ),
    );
    function update() {
      modeButtons.forEach((b, i) =>
        b.setAttribute("aria-pressed", String(i === d.mode)),
      );
      subjectButtons.forEach((b, i) =>
        b.setAttribute("aria-pressed", String(d.subject === c.subjects[i])),
      );
      title.placeholder =
        d.text.trim() || d.images.length
          ? titleFor({ ...d, title: "" }, c)
          : t("自动命名", "Automatic");
      const auto = !d.answer.trim() && splitAnswer(d).answer;
      extracted.hidden = !auto;
      extracted.textContent = auto || "";
      summary.textContent =
        d.mode === 1
          ? t("补充", "Details")
          : auto
            ? t("已识别解析 · 自动折叠", "Detected solution · folded")
            : t("答案与解析", "Solution");
      details.textContent =
        [d.topic, d.unit].filter(Boolean).join(" / ") ||
        t("关联、来源与复习", "Links, source and review");
      row.hidden = !d.topic && !d.unit;
      info.textContent = d.subject
        ? [d.subject, c.values[d.mode + 1], d.date].filter(Boolean).join(" / ")
        : t("请选择学科", "Choose a subject");
    }
    topics();
    units();
    images();
  }
  free() {
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
  }
  onClose() {
    this.modalEl.ownerDocument.defaultView?.visualViewport?.removeEventListener(
      "resize",
      this.resize,
    );
    const d = this.d;
    this.owner.active = undefined;
    if (
      !this.done &&
      (this.busy ||
        d.text ||
        d.title ||
        d.answer ||
        d.thought ||
        d.source ||
        d.date ||
        d.images.length)
    )
      this.owner.draft = d;
    this.free();
    this.contentEl.replaceChildren();
  }
}
class Options extends PluginSettingTab {
  constructor(readonly owner: StudyFlow) {
    super(owner.app, owner);
  }
  display() {
    const root = this.containerEl;
    const draw = (c: Config) => {
      root.empty();
      const t = msg(c.zh);
      new Setting(root)
        .setName("StudyFlow")
        .setDesc(
          t(
            "选择预设会重置表单，点击保存后生效。",
            "Presets replace this form. Save to apply.",
          ),
        )
        .addButton((b) =>
          b
            .setButtonText(t("通用", "General"))
            .onClick(() => draw(preset(false, c.zh))),
        )
        .addButton((b) =>
          b.setButtonText("高考 V6").onClick(() => draw(preset(true))),
        );
      new Setting(root).setName("Language").addDropdown((x) =>
        x
          .addOptions({ zh: "中文", en: "English" })
          .setValue(c.zh ? "zh" : "en")
          .onChange((v) => {
            c.zh = v === "zh";
            draw(c);
          }),
      );
      function input(
        label: string,
        value: string,
        set: (s: string) => void,
        big = false,
      ) {
        const item = new Setting(root).setName(label);
        if (big) item.addTextArea((e) => e.setValue(value).onChange(set));
        else item.addText((e) => e.setValue(value).onChange(set));
      }
      const split = (s: string) =>
        s
          .split(/[,，\n]/)
          .map((x) => x.trim())
          .filter(Boolean);
      input(
        t("学科（逗号分隔）", "Subjects (comma-separated)"),
        c.subjects.join(", "),
        (x) => (c.subjects = split(x)),
        true,
      );
      input(
        t("首页路径（不含 .md）", "Home path without .md"),
        c.home,
        (x) => (c.home = x.trim()),
      );
      paths.forEach((k, i) =>
        input(
          t(
            ["例题", "知识点", "错题", "专题", "教材单元", "附件", "学科索引"][
              i
            ] + "目录",
            k + " folder",
          ),
          c.folders[k],
          (x) => (c.folders[k] = x.trim()),
        ),
      );
      new Setting(root)
        .setName(
          t(
            "默认回写所选专题和单元",
            "Update linked topics and units by default",
          ),
        )
        .addToggle((x) =>
          x.setValue(c.backlinks).onChange((v) => {
            c.backlinks = v;
          }),
        );
      el(
        root,
        "p",
        "",
        "{{title}} · {{content}} · {{subject}} · {{date}} · {{kind}}",
      );
      modes.forEach((i) =>
        input(
          words(c.zh)[i] + t("模板", " template"),
          c.templates[i],
          (s) => (c.templates[i] = s),
          true,
        ),
      );
      input(
        t(
          "字段顺序：记录、学科、类别、状态、专题、单元、日期、来源、反链",
          "Keys: record, subject, kind, status, topic, unit, date, source, backlinks",
        ),
        c.keys.join(", "),
        (x) => (c.keys = split(x)),
        true,
      );
      input(
        t(
          "值顺序：资料、例题、知识点、错题、待学、待重做",
          "Values: record, example, concept, mistake, new, retry",
        ),
        c.values.join(", "),
        (x) => (c.values = split(x)),
        true,
      );
      new Setting(root).addButton((b) =>
        b
          .setCta()
          .setButtonText(t("保存设置", "Save settings"))
          .onClick(async () => {
            try {
              validate(c);
              if (this.owner.draft || this.owner.active || this.owner.writing)
                throw Error(
                  t("请先保存或清空草稿", "Save or clear your draft first"),
                );
              await this.owner.saveData(c);
              this.owner.config = structuredClone(c);
              new Notice(
                t(
                  "已保存。重新加载插件以刷新快捷按钮和命令。",
                  "Saved. Reload the plugin to refresh buttons and commands.",
                ),
              );
            } catch (e) {
              new Notice(String(e));
            }
          }),
      );
    };
    draw(structuredClone(this.owner.config));
  }
}
export default class StudyFlow extends Plugin {
  config!: Config;
  draft?: Draft;
  active?: Sheet;
  writing = false;
  async onload() {
    const v = this.app.vault;
    const legacy =
      !!v.getAbstractFileByPath("知识库.md") &&
      !!v.getAbstractFileByPath("92-数据库") &&
      !!v.getAbstractFileByPath("03-课程笔记");
    this.config =
      (await this.loadData()) ??
      preset(legacy, navigator.language.startsWith("zh"));
    const t = msg(this.config.zh);
    this.addSettingTab(new Options(this));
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
      this.active?.close();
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
    this.active = new Sheet(this, d, c);
    this.active.open();
  }
}
