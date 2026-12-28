import { Modal, Notice } from "obsidian";
import type StudyFlow from "../main";
import { safePart } from "../config";
import { directory } from "../layout";
import { take, commit } from "../ai/changes";
import { frontmatter, markdown } from "../ai/markdown";
import { explain, fail } from "../ai/protocol";
import { btn, el, msg } from "./controls";

// The manual topic shortcut uses the local subject template and never contacts a service.
export class TopicDialog extends Modal {
  constructor(
    private owner: StudyFlow,
    private initial: string,
    private select?: (name: string) => void,
  ) {
    super(owner.app);
  }
  onOpen() {
    const { owner } = this,
      c = owner.config,
      t = msg(c.zh),
      vault = this.app.vault;
    this.setTitle(t("新建专题", "New topic"));
    this.modalEl.classList.add("sfai-modal");
    const form = el(this.contentEl, "form", "sfq-topic-form");
    const subject = el(
      el(form, "label", "sfai-field", t("学科", "Subject")),
      "select",
    );
    el(subject, "option", "", t("请选择学科", "Select subject")).value = "";
    for (const s of c.subjects) el(subject, "option", "", s).value = s;
    subject.value = this.initial;
    subject.disabled = !!this.select;
    const name = el(
      el(form, "label", "sfai-field", t("专题名称", "Topic name")),
      "input",
    );
    name.placeholder = t("例如，等差数列", "Topic name");
    const path = el(form, "div", "sfai-box");
    const alert = el(form, "div", "sfai-status sfai-warning");
    alert.setAttribute("role", "alert");
    const actions = el(form, "div", "sfai-actions");
    const cancel = btn(actions, t("取消", "Cancel"), () => this.close());
    const submit = el(
      actions,
      "button",
      "mod-cta",
      this.select
        ? t("创建并关联", "Create and link")
        : t("创建并打开", "Create and open"),
    );
    submit.type = "submit";
    const target = () =>
      directory(c.folders.topics, subject.value) +
      "/" +
      name.value.trim() +
      ".md";
    const update = () => {
      alert.textContent = "";
      submit.disabled = !subject.value || !name.value.trim();
      path.textContent = submit.disabled
        ? t("填写后可核对文件路径", "Enter a name to review the path")
        : target();
    };
    subject.onchange = name.oninput = update;
    update();
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (owner.writing || submit.disabled) return;
      const s = subject.value,
        title = name.value.trim();
      if (
        !c.subjects.includes(s) ||
        !safePart(title) ||
        /\.md$/i.test(title) ||
        /[{}%]/.test(title)
      ) {
        alert.textContent = t(
          "请选择学科并填写有效的专题名，无需 .md。",
          "Select a subject and a valid name without .md.",
        );
        return;
      }
      owner.writing =
        submit.disabled =
        cancel.disabled =
        subject.disabled =
        name.disabled =
          true;
      try {
        const topic = await take(vault, target());
        if (topic.file)
          fail(
            "同名专题已存在，请直接选择或修改名称。",
            "Topic exists. Select it or choose a different name.",
          );
        const template = await take(vault, "91-模板/新专题.md");
        const data =
          template.before === null
            ? { fields: {}, body: "# {{title}}" }
            : frontmatter(template.before);
        topic.after = markdown(
          { ...data.fields, [c.keys[0]]: "专题", [c.keys[1]]: s },
          data.body.replace(/\{\{title\}\}/g, () => title),
        );
        await commit(vault, { changes: [topic], deps: [template] }, () => {
          if (owner.topicDialog !== this || owner.config !== c)
            fail(
              "窗口已关闭或设置已变化。",
              "Dialog closed or settings changed.",
            );
        });
        this.close();
        if (this.select) this.select(title);
        else if (topic.file)
          await this.app.workspace
            .getLeaf(false)
            .openFile(topic.file)
            .catch(() => new Notice(t("已创建 ", "Created ") + topic.path));
      } catch (e) {
        alert.textContent = explain(
          e,
          c.zh,
          t(
            "创建失败，请检查模板和目标目录。",
            "Check the template and target folder.",
          ),
        );
        submit.disabled = cancel.disabled = name.disabled = false;
        subject.disabled = !!this.select;
      } finally {
        owner.writing = false;
      }
    };
    if (subject.value) name.focus();
  }
  onClose() {
    this.contentEl.replaceChildren();
    if (this.owner.topicDialog === this) this.owner.topicDialog = undefined;
  }
}
