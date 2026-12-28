import { Modal, Notice, Setting, setIcon, TFile } from "obsidian";
import { acceptImages, readImages } from "../ai/images";
import { words } from "../model";
import type StudyFlow from "../main";
import { btn, el, msg } from "./controls";
import { createService, DEFAULT, SERVICE } from "../ai/service";
import {
  type Question,
  type Scan,
  type Suggestion,
  explain,
  fail,
  instructions,
  limit,
  payload,
  reconcile,
} from "../ai/protocol";
import { catalog, mapPath, prepare, type Plan } from "../ai/notes";
import { commit, insertions } from "../ai/changes";

function field(
  p: HTMLElement,
  label: string,
  value = "",
  type = "text",
  rows = 0,
) {
  const wrap = el(p, "label", "sfai-field");
  el(wrap, "span", "sfai-label", label);
  const input = rows ? el(wrap, "textarea") : el(wrap, "input");
  if ("rows" in input) input.rows = rows;
  else input.type = type;
  input.autocomplete = type === "password" ? "new-password" : "off";
  input.spellcheck = false;
  input.setAttribute("autocapitalize", "off");
  input.value = value;
  return input;
}
function check(p: HTMLElement, label: string, initial = false) {
  const wrap = el(p, "label", "sfai-check"),
    input = el(wrap, "input");
  input.type = "checkbox";
  input.checked = initial;
  el(wrap, "span", "", label);
  return input;
}
function details(p: HTMLElement, label: string, txt?: string) {
  const block = el(p, "details", "sfai-details");
  el(block, "summary", "", label);
  if (txt !== undefined) el(block, "pre", "", txt);
  return block;
}
function status(p: HTMLElement) {
  const output = el(p, "div", "sfai-status");
  output.setAttribute("role", "status");
  return (text = "", warn = false) => {
    output.textContent = text;
    output.classList.toggle("sfai-warning", warn);
  };
}
function selector(
  parent: HTMLElement,
  label: string,
  options: string[],
  initial: string,
) {
  const wrap = el(parent, "label", "sfai-field");
  el(wrap, "span", "sfai-label", label);
  const select = el(wrap, "select");
  for (const val of options) el(select, "option", "", val).value = val;
  select.value = initial;
  return select;
}

export function installSmart(owner: StudyFlow) {
  const { app } = owner,
    { vault } = app,
    service = createService(app);
  const t = (cn: string, en: string) => msg(owner.config.zh)(cn, en);
  const error = (err: unknown, fallback: string) =>
    explain(err, owner.config.zh, fallback);
  let active: SmartDialog | undefined,
    settingsWindow: ServiceDialog | undefined,
    alive = true;

  class ServiceDialog extends Modal {
    private keyInput?: HTMLInputElement | HTMLTextAreaElement;
    constructor(private after?: () => void) {
      super(app);
    }
    onOpen() {
      this.setTitle(t("AI 服务设置", "AI service settings"));
      this.modalEl.classList.add("sfai-modal");
      this.modalEl.classList.add("sfai-settings");
      const p = this.contentEl;
      const { base, model, id, hasKey } = service.settings;
      const connection = el(p, "div", "sfai-connection");
      const address = field(
        connection,
        t("API 根地址", "API base URL"),
        base,
        "url",
      );
      const modelField = field(connection, t("模型 ID", "Model ID"), model);
      const reset = btn(
        connection,
        t("恢复 DeepSeek 默认值", "Use DeepSeek defaults"),
        () => {
          if (address.value !== DEFAULT.base) key.value = "";
          address.value = DEFAULT.base;
          modelField.value = DEFAULT.model;
          update();
          key.focus();
        },
        "sfai-link",
        "rotate-ccw",
      );
      const key = field(p, "API Key", "", "password");
      this.keyInput = key;
      const remember = check(
        p,
        t(
          "用 Obsidian 密钥存储记住密钥",
          "Remember with Obsidian secret storage",
        ),
        !!id && service.rememberOK,
      );
      remember.parentElement!.hidden = !service.rememberOK;
      remember.parentElement!.title = t(
        "有库权限的插件可能读取保存的密钥。",
        "Other plugins with vault access may read saved keys.",
      );
      const report = status(p);
      const bar = el(p, "div", "sfai-actions");
      const clear = btn(
        bar,
        t("清除密钥", "Clear key"),
        () => {
          try {
            service.clearKey();
            key.value = "";
            remember.checked = false;
            update();
            key.focus();
          } catch {
            report(
              t("请检查 Obsidian 密钥存储。", "Check Obsidian secret storage."),
              true,
            );
          }
        },
        "sfai-link",
      );
      const update = () => {
        report();
        reset.hidden =
          address.value === DEFAULT.base && modelField.value === DEFAULT.model;
        clear.hidden = !service.settings.hasKey;
        key.placeholder =
          !clear.hidden && address.value === base
            ? t("留空沿用当前密钥", "Leave blank to reuse the current key")
            : t("输入 API Key", "Enter API key");
      };
      address.oninput = () => {
        key.value = "";
        update();
      };
      modelField.oninput = update;
      update();
      if (!hasKey) key.focus();
      btn(
        bar,
        t("保存 AI 设置", "Save AI settings"),
        () => {
          try {
            service.saveService(
              address.value,
              modelField.value,
              key.value,
              remember.checked,
            );
            key.value = "";
            this.close();
          } catch (e) {
            report(
              error(
                e,
                t(
                  "设置未能完整保存。请检查本机存储。",
                  "Unable to save settings. Check local storage.",
                ),
              ),
              true,
            );
          }
        },
        "mod-cta",
      );
    }
    onClose() {
      if (this.keyInput) this.keyInput.value = "";
      this.contentEl.replaceChildren();
      settingsWindow = undefined;
      if (alive) this.after?.();
    }
  }
  function openSettings(after?: () => void) {
    if (settingsWindow || !alive) return;
    settingsWindow = new ServiceDialog(after);
    settingsWindow.open();
  }

  class SmartDialog extends Modal {
    private ticket = 0;
    private source = "";
    private include = false;
    private busy = false;
    private readonly config = owner.config;
    private images: string[] = [];
    onOpen() {
      this.modalEl.classList.add("sfai-modal");
      this.drawInput();
    }
    page(title: string) {
      this.setTitle(title);
      this.contentEl.replaceChildren();
      this.contentEl.scrollTop = 0;
      const p = el(this.contentEl, "div", "sfai-body");
      this.modalEl.scrollTop = 0;
      return p;
    }
    showImages(p: HTMLElement, remove?: () => void) {
      if (!this.images.length) return;
      const group = details(
        p,
        t("对照原图", "View originals") + " · " + this.images.length,
      );
      group.classList.add("sfai-images");
      const thumb = el(group.querySelector("summary")!, "span", "sfai-thumbs");
      const full = el(group, "div", "sfai-originals");
      for (const [i, url] of this.images.entries()) {
        const small = el(thumb, "img");
        small.alt = "";
        small.src = url;
        const image = el(full, "img");
        image.alt = t("原图 ", "Image ") + (i + 1);
        image.src = url;
      }
      if (remove)
        btn(p, t("移除图片", "Remove images"), remove, "sfai-link", "x");
    }
    drawInput() {
      const p = this.page(t("AI 智能录入", "AI capture"));
      const top = el(p, "div", "sfai-top");
      setIcon(el(top, "span", "sfai-mark"), "sparkles");
      const dest = el(top, "div", "sfai-service");
      const model = el(dest, "strong"),
        host = el(dest, "span");
      const settings = btn(
        top,
        t("AI 设置", "AI settings"),
        () => openSettings(refresh),
        "sfai-link",
        "settings-2",
      );

      const composer = el(p, "div", "sfai-composer");
      const input = el(composer, "textarea");
      input.value = this.source;
      input.rows = 6;
      input.spellcheck = false;
      input.setAttribute("aria-label", t("笔记或补充说明", "Note or context"));
      input.placeholder = t(
        "粘贴笔记，或为题图补充说明…",
        "Paste notes or add context for a picture…",
      );
      const selected = el(composer, "div", "sfai-selected");
      const tools = el(composer, "div", "sfai-tools");
      const picker = el(tools, "input");
      picker.type = "file";
      picker.accept = acceptImages;
      picker.multiple = true;
      picker.hidden = true;
      let pickerRevision = 0;
      const pick = btn(
        tools,
        t("选图并识别", "Choose & scan"),
        () => {
          if (!ready()) return;
          pickerRevision = shownRevision;
          picker.click();
        },
        "sfai-pick",
        "scan-line",
      );
      pick.title = t(
        "选择后立即发送图片和上方文字，最多 4 张，共 25 MiB",
        "Immediately send the selected images and text. Up to 4 images, 25 MiB total.",
      );
      const count = el(tools, "span", "sfai-count");
      const include = check(
        p,
        t(
          "附带学科、模块和专题名称",
          "Include subject, module and topic names",
        ),
        this.include,
      );
      const preview = details(p, t("发送详情", "Request details"));
      const target = el(preview, "div", "sfai-muted");
      const outgoing = el(preview, "pre");
      details(
        preview,
        t("文字整理指令", "Text instructions"),
        instructions(this.config.zh),
      );
      details(
        preview,
        t("图片整理指令", "Image instructions"),
        instructions(this.config.zh, true),
      );
      const directory = catalog(vault, this.config);
      const report = status(p);
      const bar = el(p, "div", "sfai-actions");
      btn(bar, t("取消", "Cancel"), () => this.close(), "sfai-link");
      const send = btn(
        bar,
        t("发送并分析", "Send and analyze"),
        () => void analyze(),
        "mod-cta",
        "send",
      );

      let shownRevision: number;
      const refresh = () => {
        const { base, model: name, revision, hasKey } = service.settings;
        shownRevision = revision;
        model.textContent = name;
        host.textContent =
          new URL(base).host +
          (hasKey ? "" : t(" · 请设置密钥", " · Set API key"));
        target.textContent = base + SERVICE;
        dest.title = target.textContent;
      };
      const update = () => {
        this.source = input.value;
        this.include = include.checked;
        count.textContent = input.value.length + " / " + limit;
        count.classList.toggle("sfai-warning", input.value.length > limit);
        send.disabled =
          this.busy || (!this.source.trim() && !this.images.length);
        const withImages = this.images.length > 0;
        try {
          const data = payload(
            this.source,
            this.include ? directory : undefined,
            true,
          );
          service.checkSensitive(data);
          outgoing.textContent =
            JSON.stringify(JSON.parse(data), null, 2) +
            (withImages ? t("\n附图 ", "\nImages ") + this.images.length : "");
        } catch (e) {
          outgoing.textContent = error(
            e,
            t("请检查输入。", "Check your input."),
          );
        }
      };
      const ready = () => {
        if (!alive || active !== this || this.busy) return false;
        const { revision, hasKey } = service.settings;
        if (shownRevision !== revision) {
          refresh();
          report(
            t(
              "服务已更换，请核对后重新发送。",
              "Service changed. Check it before sending again.",
            ),
            true,
          );
          return false;
        }
        if (!hasKey) {
          openSettings(refresh);
          return false;
        }
        return true;
      };
      const lock = (value: boolean) => {
        this.busy = value;
        composer.classList.toggle("is-busy", value);
        settings.disabled =
          picker.disabled =
          pick.disabled =
          input.disabled =
          include.disabled =
          send.disabled =
            value;
        const remove = selected.querySelector("button");
        if (remove) remove.disabled = value;
        if (!value && active === this) update();
      };
      const showSelection = () => {
        selected.replaceChildren();
        this.showImages(selected, () => {
          this.images = [];
          selected.replaceChildren();
          report();
          update();
        });
      };
      const analyze = async () => {
        if (!ready()) return;
        const ticket = ++this.ticket;
        lock(true);
        try {
          report(
            this.images.length
              ? t(
                  "正在识别图片并整理笔记…",
                  "Reading images and organizing notes…",
                )
              : t("正在整理笔记…", "Organizing notes…"),
          );
          const result = await service.analyze(
            this.source,
            this.include ? directory : undefined,
            this.config.zh,
            this.images,
          );
          if (this.ticket !== ticket || !alive) return;
          const known = directory.some(
            (entry) => entry.subject === result.subject,
          );
          this.drawReview(known ? reconcile(result, directory) : result);
        } catch (e) {
          if (this.ticket === ticket)
            report(
              error(e, t("分析失败，请重试。", "Analysis failed. Try again.")),
              true,
            );
        } finally {
          lock(false);
        }
      };
      const load = async (files: FileList, autoSend: boolean) => {
        if (!files.length || this.busy || active !== this) return;
        lock(true);
        report(t("正在读取图片…", "Reading images…"));
        try {
          const images = await readImages(files);
          if (!alive || active !== this) return;
          this.images = images;
          showSelection();
          report();
        } catch (e) {
          report(
            error(
              e,
              t(
                "无法读取图片，请重新选择。",
                "Could not read the image. Choose another.",
              ),
            ),
            true,
          );
          return;
        } finally {
          lock(false);
        }
        if (autoSend && pickerRevision === shownRevision) await analyze();
      };
      picker.onchange = () => {
        if (picker.files) void load(picker.files, true);
        picker.value = "";
      };
      // Pasting or dropping a screenshot stages it locally until the user clicks Send.
      p.onpaste = (event) => {
        const files = event.clipboardData?.files;
        if (!files?.length) return;
        event.preventDefault();
        void load(files, false);
      };
      composer.ondragover = (event) => event.preventDefault();
      composer.ondrop = (event) => {
        event.preventDefault();
        if (event.dataTransfer) void load(event.dataTransfer.files, false);
      };
      input.oninput = include.onchange = () => {
        report();
        update();
      };
      refresh();
      showSelection();
      update();
      input.focus();
    }
    drawReview(m: Suggestion) {
      const p = this.page(t("核对笔记", "Review note"));
      const banner = el(p, "div", "sfai-box");
      const route = el(banner, "strong", "sfai-route");
      const resultHint = el(banner, "div", "sfai-checklist");
      if (this.source.trim())
        details(
          p,
          m.scan ? t("补充说明", "Context") : t("原始笔记", "Original note"),
          this.source,
        );
      const form = el(p, "div", "sfai-review");
      const main = el(form, "div", "sfai-main");
      const title = field(main, t("标题", "Title"), m.title);
      const subject = selector(
        main,
        t("学科", "Subject"),
        this.config.subjects,
        m.subject,
      );
      if (!this.config.subjects.includes(m.subject)) {
        const choose = el(
          subject,
          "option",
          "",
          t("请选择学科，AI 建议为 ", "Select a subject. Suggested · ") +
            m.subject,
        );
        choose.value = "";
        choose.disabled = true;
        choose.selected = true;
      }
      let readScan: (() => Scan) | undefined;
      if (m.scan) {
        const kinds = ["example", "concept", "mistake"] as const;
        const labels = words(this.config.zh);
        const kind = selector(
          main,
          t("类型", "Type"),
          labels,
          labels[kinds.indexOf(m.scan.kind)],
        );
        this.showImages(form);
        const text = field(
          form,
          t("识别正文", "Recognized text"),
          m.scan.text,
          "text",
          Math.min(10, Math.max(5, m.scan.text.split("\n").length + 1)),
        );
        const answer = field(
          form,
          t("答案与解析", "Solution"),
          m.scan.answer,
          "text",
          m.scan.answer ? 4 : 2,
        );
        answer.placeholder = t("可留空", "Optional");
        readScan = () => ({
          kind: kinds[kind.selectedIndex],
          text: text.value,
          answer: answer.value,
        });
      }
      const directory = catalog(vault, this.config);
      const links = el(form, "div", "sfai-links");
      const associated = (
        key: "topics" | "modules",
        label: string,
        name: string,
        summary: string,
      ) => {
        const block = el(links, "div", "sfai-group");
        const pick = selector(block, label, [], "");
        const custom = field(
          block,
          t("新" + label + "名", "New " + label.toLowerCase() + " name"),
          name,
        );
        const intro = field(
          block,
          t(label + "概述", label + " overview"),
          summary,
          "text",
          2,
        );
        const update = () => {
          const fresh = pick.value === "";
          custom.parentElement!.hidden = intro.parentElement!.hidden = !fresh;
        };
        const reset = () => {
          const options =
            directory.find((e) => e.subject === subject.value)?.[key] ?? [];
          pick.replaceChildren();
          for (const val of options) el(pick, "option", "", val).value = val;
          el(
            pick,
            "option",
            "",
            t("＋ 新建" + label, "+ New " + label.toLowerCase()),
          ).value = "";
          pick.value = options.includes(custom.value) ? custom.value : "";
          update();
        };
        pick.addEventListener("change", update);
        subject.addEventListener("change", reset);
        reset();
        return () => ({
          name: pick.value || custom.value,
          summary: pick.value ? "" : intro.value,
        });
      };
      const mod = associated(
        "modules",
        t("模块", "Module"),
        m.module,
        m.moduleSummary,
      );
      const topic = associated(
        "topics",
        t("专题", "Topic"),
        m.topic,
        m.topicSummary,
      );
      const rows: (() => Question | null)[] = [];
      for (const [i, q] of m.questions.entries()) {
        const box = details(
          form,
          t("自测 ", "Self-test ") + (i + 1) + " · " + q.question,
        );
        const keep = check(box, t("保留此题", "Keep this question"), true);
        const wrap = el(box, "div", "sfai-subform");
        const question = field(
          wrap,
          t("问题", "Question"),
          q.question,
          "text",
          2,
        );
        const summary = field(
          wrap,
          t("要点与条件", "Key points and conditions"),
          q.summary,
          "text",
          3,
        );
        const pitfall = field(
          wrap,
          t("易错提醒", "Pitfall"),
          q.pitfall,
          "text",
          2,
        );
        keep.onchange = () => {
          wrap.hidden = !keep.checked;
          box.classList.toggle("is-skipped", !keep.checked);
        };
        question.oninput = () => {
          box.querySelector("summary")!.textContent =
            t("自测 ", "Self-test ") + (i + 1) + " · " + question.value;
        };
        rows.push(() =>
          keep.checked
            ? {
                question: question.value,
                summary: summary.value,
                pitfall: pitfall.value,
              }
            : null,
        );
      }
      const read = () => ({
        subject: subject.value,
        title: title.value,
        scan: readScan?.(),
        module: mod().name,
        topic: topic().name,
        moduleSummary: mod().summary,
        topicSummary: topic().summary,
        questions: rows.map((r) => r()).filter(Boolean),
      });
      const section = el(p, "div", "sfai-previews");
      let plan: Plan | null = null,
        busy = false,
        serial = 0;
      const bar = el(p, "div", "sfai-actions sfai-review-actions");
      const report = status(bar);
      const back = btn(
        bar,
        t("返回原文", "Back"),
        () => this.drawInput(),
        "sfai-link",
        "arrow-left",
      );
      const preview = btn(
        bar,
        t("更新预览", "Refresh preview"),
        () => void previewPlan(),
        "sfai-refresh",
        "refresh-cw",
      );
      const save = btn(
        bar,
        t("确认保存", "Confirm save"),
        async () => {
          if (!plan || busy) return;
          if (owner.writing || owner.active) {
            report(
              t("请先完成其他录入。", "Finish the current capture first."),
              true,
            );
            return;
          }
          busy = owner.writing = true;
          back.disabled = preview.disabled = save.disabled = true;
          const controls = form.querySelectorAll<
            HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
          >("input,textarea,select");
          controls.forEach((control) => {
            control.disabled = true;
          });
          const reviewed = plan;
          try {
            await commit(vault, reviewed, () => {
              if (!alive || owner.config !== this.config)
                fail(
                  "插件已关闭或目录设置已变更，请重新核对。",
                  "Plugin closed or settings changed. Review again.",
                );
              service.checkSensitive(this.source, JSON.stringify(reviewed.m));
            });
            this.close();
            new Notice(
              t("已保存至 ", "Saved to ") +
                reviewed.m.subject +
                " → " +
                reviewed.m.module +
                " → " +
                reviewed.m.topic,
            );
            if (alive && reviewed.note.file)
              try {
                await app.workspace.getLeaf(false).openFile(reviewed.note.file);
              } catch {
                new Notice(
                  t("笔记已保存到 ", "Note saved at ") + reviewed.note.path,
                );
              }
          } catch (e) {
            const done = reviewed.changes.filter((c) => c.done);
            const problem = error(
              e,
              t(
                "写入失败，请检查存储空间或同步状态。",
                "Write failed. Check storage or sync.",
              ),
            );
            if (done.length) {
              const message =
                problem +
                t(" 已完成 ", " Saved ") +
                done.map((f) => f.path).join("、") +
                t(
                  "。重试只补未完成的文件。",
                  " · Retry adds only missing edits.",
                );
              report(message, true);
              if (active !== this) new Notice(message, 10000);
              save.textContent = t("重试剩余写入", "Retry remaining edits");
              save.disabled = false;
            } else {
              controls.forEach((control) => {
                control.disabled = false;
              });
              back.disabled = preview.disabled = false;
              preview.hidden = false;
              save.hidden = true;
              plan = null;
              report(
                problem +
                  t(" 请更新预览再确认。", " Refresh the preview first."),
                true,
              );
            }
            busy = false;
          } finally {
            owner.writing = false;
          }
        },
        "mod-cta",
        "check",
      );
      const invalidate = () => {
        if (busy) return;
        serial++;
        plan = null;
        save.hidden = save.disabled = true;
        preview.hidden = preview.disabled = false;
        section.replaceChildren();
        route.textContent = t("已修改", "Edited");
        resultHint.textContent = "";
        report();
      };
      form.addEventListener("input", invalidate);
      form.addEventListener("change", invalidate);
      const previewPlan = async () => {
        if (busy) return;
        const version = ++serial;
        plan = null;
        save.hidden = save.disabled = preview.disabled = true;
        preview.hidden = false;
        section.replaceChildren();
        report(t("正在核对本地目录…", "Checking local paths…"));
        try {
          const input = read();
          service.checkSensitive(this.source, JSON.stringify(input));
          const proposal = await prepare(
            vault,
            this.config,
            input,
            this.source,
          );
          if (version !== serial || !alive || !section.isConnected) return;
          route.textContent = [
            proposal.m.subject,
            proposal.m.module,
            proposal.m.topic,
          ].join("  ›  ");
          const created = proposal.changes.filter(
            (c) => c.before === null,
          ).length;
          const count = proposal.changes.length;
          resultHint.textContent = t(
            "新建 " + created + " · 更新 " + (count - created),
            created + " new · " + (count - created) + " updates",
          );
          el(section, "h4", "", t("文件预览", "File preview"));
          for (const f of proposal.changes) {
            const item = details(
              section,
              (f.before === null
                ? t("新建　", "Create · ")
                : t("追加　", "Append · ")) + f.path,
            );
            if (f.before !== null) {
              const added = insertions(f.before, f.after);
              if (added !== null) {
                el(item, "pre", "sfai-diff", added);
                details(
                  item,
                  t("查看保存后的全文", "View full result"),
                  f.after,
                );
              } else el(item, "pre", "", f.after);
            } else el(item, "pre", "", f.after);
          }
          if (
            proposal.m.topic !== topic().name ||
            proposal.m.module !== mod().name
          )
            el(
              section,
              "p",
              "sfai-muted",
              t("已匹配同名目录　", "Matched · ") +
                proposal.m.module +
                " → " +
                proposal.m.topic,
            );
          plan = proposal;
          save.hidden = save.disabled = false;
          preview.hidden = true;
          report();
          if (version > 1) section.scrollIntoView?.({ block: "nearest" });
        } catch (e) {
          if (version === serial) {
            route.textContent = t("待核对", "Review needed");
            const message = error(
              e,
              t(
                "无法准备预览，请检查模板、目录或同步状态。",
                "Check templates, folders or sync and refresh.",
              ),
            );
            resultHint.textContent = "";
            report(message, true);
          }
        } finally {
          if (version === serial) preview.disabled = false;
        }
      };
      void previewPlan();
    }
    onClose() {
      this.ticket++;
      this.source = "";
      this.images = [];
      this.contentEl.replaceChildren();
      if (active === this) active = undefined;
    }
  }

  function open() {
    if (!alive || active || owner.writing || owner.active || owner.topicDialog)
      return;
    active = new SmartDialog(app);
    active.open();
  }
  function map() {
    const f = vault.getAbstractFileByPath(mapPath(owner.config));
    if (f instanceof TFile)
      app.workspace
        .getLeaf(false)
        .openFile(f)
        .catch(
          () =>
            new Notice(t("无法打开专题地图。", "Cannot open the topic map.")),
        );
    else
      new Notice(
        t(
          "第一次确认保存 AI 笔记时会建立专题地图。",
          "Confirm your first AI capture to create a topic map.",
        ),
      );
  }
  owner.addCommand({
    id: "ai-smart-capture",
    name: t("AI 智能录入", "AI capture"),
    callback: open,
  });
  owner.addCommand({
    id: "ai-topic-map",
    name: t("打开专题地图", "Open topic map"),
    callback: map,
  });
  owner.addCommand({
    id: "ai-service-settings",
    name: t("AI 服务设置", "AI service settings"),
    callback: () => openSettings(),
  });
  owner.addRibbonIcon(
    "sparkles",
    t("StudyFlow · AI 智能", "StudyFlow · AI capture"),
    open,
  );
  owner.register(() => {
    alive = false;
    service.dispose();
    active?.close();
    settingsWindow?.close();
  });
  return {
    get active() {
      return !!active || !!settingsWindow;
    },
    addSettings(p: HTMLElement) {
      new Setting(p)
        .setName(t("AI 智能录入", "AI capture"))
        .setDesc(
          t(
            "识别题图、整理笔记并生成自测题。",
            "Read problems from images, organize notes and create self-tests.",
          ),
        )
        .addButton((b) =>
          b
            .setButtonText(t("AI 设置", "AI settings"))
            .onClick(() => openSettings()),
        );
    },
    addButton(p: HTMLElement) {
      btn(p, t("AI 智能", "AI capture"), open, "sfai-trigger", "sparkles");
    },
  };
}
