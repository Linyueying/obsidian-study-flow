import { Notice, PluginSettingTab, Setting } from "obsidian";
import type StudyFlow from "../main";
import { type Config, paths, preset, subjectPreset, validate } from "../config";
import { modes, words } from "../model";
import { el, msg } from "./controls";

export class SettingsTab extends PluginSettingTab {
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
        )
        .addButton((b) =>
          b
            .setButtonText(t("高考 · 学科优先", "Subject first"))
            .onClick(() => draw(subjectPreset())),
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
      el(
        root,
        "p",
        "",
        t(
          "学科目录示例：{subject}/课程笔记 → 03-化学/课程笔记。前五项不含占位符时，末尾自动添加学科。",
          "Use {subject}/课程笔记 for numbered subject folders. The first five folders otherwise append the subject.",
        ),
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
              this.owner.index.rebuild();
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
