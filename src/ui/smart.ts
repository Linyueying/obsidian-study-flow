import { Modal, Notice, Setting, TFile } from "obsidian";
import type StudyFlow from "../main";
import { btn, el, msg } from "./controls";
import { createService, endpoint, SERVICE } from "../ai/service";
import {
  type Question,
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
      const p = this.contentEl;
      el(
        p,
        "p",
        "sfai-muted",
        t(
          "支持 OpenAI 兼容的 Chat Completions。只填写你信任的服务地址。保存设置不会发起请求。",
          "Use a trusted OpenAI-compatible Chat Completions endpoint. Saving settings sends no requests.",
        ),
      );
      const { base, model, id, hasKey } = service.settings;
      const address = field(p, t("API 根地址", "API base URL"), base, "url");
      const modelField = field(p, t("模型 ID", "Model ID"), model);
      const key = field(p, "API Key", "", "password");
      key.placeholder = hasKey
        ? t("同一地址留空可沿用密钥", "Leave blank to reuse at the same URL")
        : t("请在此设备上填写", "Enter key on this device");
      this.keyInput = key;
      const remember = check(
        p,
        t(
          "使用 Obsidian 密钥存储记住密钥",
          "Remember with Obsidian secret storage",
        ),
        !!id && service.rememberOK,
      );
      remember.disabled = !service.rememberOK;
      el(
        p,
        "p",
        "sfai-muted",
        service.rememberOK
          ? t(
              "默认仅本次使用。勾选后密钥交给 Obsidian 保存，已获本库权限的插件可能访问。插件配置和笔记不记录密钥。",
              "Session only by default. Other plugins with vault access may read remembered keys. StudyFlow keeps keys out of notes and plugin settings.",
            )
          : t(
              "此版本不支持密钥存储，重载插件后需重新输入。",
              "Secret storage unavailable. Enter the key again after reloading.",
            ),
      );
      const target = el(p, "div", "sfai-box");
      const show = () => {
        try {
          const host = endpoint(address.value);
          target.textContent =
            t("接收请求的地址　", "Destination · ") +
            host +
            SERVICE +
            (host === base
              ? ""
              : t(
                  "　更换地址请重新输入密钥。",
                  " · Enter a key for the new address.",
                ));
        } catch {
          target.textContent = t("请检查 API 根地址。", "Check your base URL.");
        }
      };
      address.oninput = () => {
        key.value = "";
        show();
      };
      show();
      const report = status(p),
        bar = el(p, "div", "sfai-actions");
      btn(bar, t("清除密钥", "Clear key"), () => {
        try {
          service.clearKey();
          key.value = "";
          key.placeholder = t("请填写新密钥", "Enter a new key");
          remember.checked = false;
          report(t("已清除 StudyFlow 保存的密钥。", "StudyFlow key cleared."));
        } catch {
          report(
            t(
              "未能完全清除，请检查 Obsidian 密钥存储。",
              "Check Obsidian secret storage. Removal incomplete.",
            ),
            true,
          );
        }
      });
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
            new Notice(t("已保存 AI 设置", "AI settings saved"));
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
    drawInput() {
      const p = this.page(t("AI 智能录入", "AI capture"));
      const top = el(p, "div", "sfai-top"),
        dest = el(top, "div", "sfai-service");
      let shownRevision: number;
      const refresh = () => {
        const { base, model, revision, hasKey } = service.settings;
        shownRevision = revision;
        dest.textContent =
          base +
          SERVICE +
          " · " +
          model +
          (hasKey ? "" : t(" · 尚未设置密钥", " · Key required"));
      };
      const settings = btn(top, t("AI 设置", "AI settings"), () =>
        openSettings(refresh),
      );
      refresh();
      const input = field(
        p,
        t("知识点原文", "Note text"),
        this.source,
        "text",
        7,
      );
      input.placeholder = t(
        "粘贴课堂笔记或一道题的关键思路，学科和专题由 AI 建议。",
        "Paste a note to get subject, module and topic suggestions.",
      );
      const count = el(p, "div", "sfai-count");
      const include = check(
        p,
        t(
          "允许附带已有的学科、模块和专题名称，帮助匹配",
          "Include existing subject, module and topic names for matching",
        ),
        this.include,
      );
      const preview = details(
        p,
        t("查看将发送的内容", "Review what will be sent"),
      );
      const outgoing = el(preview, "pre");
      details(
        preview,
        t("固定整理指令", "Instructions"),
        instructions(this.config.zh),
      );
      const directory = catalog(vault, this.config);
      const update = () => {
        this.source = input.value;
        this.include = include.checked;
        count.textContent = input.value.length + " / " + limit;
        try {
          const data = payload(
            input.value,
            include.checked ? directory : undefined,
          );
          service.checkSensitive(data);
          outgoing.textContent = JSON.stringify(JSON.parse(data), null, 2);
        } catch (e) {
          outgoing.textContent = error(
            e,
            t("请检查输入。", "Check your input."),
          );
        }
      };
      input.oninput = include.onchange = update;
      update();
      el(
        p,
        "p",
        "sfai-muted",
        t(
          "仅点「发送并分析」时调用上方服务，可能按量计费。请移除姓名、学校等隐私。不会发送附件或其他笔记正文。分析后需再次确认才会写入。关闭窗口不保留草稿。",
          "Only Send and analyze contacts the service above. Fees may apply. Remove personal data. No attachments or other note bodies are sent. Saving requires confirmation. Closing discards your draft.",
        ),
      );
      const report = status(p);
      const bar = el(p, "div", "sfai-actions");
      btn(bar, t("取消", "Cancel"), () => this.close());
      const send = btn(
        bar,
        t("发送并分析", "Send and analyze"),
        async () => {
          if (this.busy) return;
          const { revision, hasKey } = service.settings;
          if (shownRevision !== revision) {
            refresh();
            report(
              t(
                "服务设置有变化，请核对接收地址后再点击发送。",
                "Settings changed. Check the destination before sending again.",
              ),
              true,
            );
            return;
          }
          if (!hasKey) {
            openSettings(refresh);
            report(
              t("设置后请再次点击发送。", "After setup, click Send again."),
            );
            return;
          }
          const ticket = ++this.ticket;
          this.busy = true;
          settings.disabled =
            send.disabled =
            input.disabled =
            include.disabled =
              true;
          try {
            update();
            report(
              t(
                "正在分析… 关闭可丢弃结果，已发出的请求无法撤回。",
                "Analyzing… Closing discards the reply. Sent requests cannot be recalled.",
              ),
            );
            const result = await service.analyze(
              this.source,
              this.include ? directory : undefined,
              this.config.zh,
            );
            if (this.ticket !== ticket || !alive) return;
            // Without the optional catalog the model may not know a custom subject name.
            const known = directory.some(
              (entry) => entry.subject === result.subject,
            );
            this.drawReview(known ? reconcile(result, directory) : result);
          } catch (e) {
            if (this.ticket === ticket)
              report(
                error(
                  e,
                  t(
                    "分析失败。未写入任何文件。",
                    "Analysis failed. No files saved.",
                  ),
                ),
                true,
              );
          } finally {
            this.busy = false;
            settings.disabled =
              send.disabled =
              input.disabled =
              include.disabled =
                false;
          }
        },
        "mod-cta",
      );
      input.focus();
    }
    drawReview(m: Suggestion) {
      const p = this.page(t("核对 AI 建议", "Review suggestions"));
      const banner = el(p, "div", "sfai-box");
      const route = el(
        banner,
        "strong",
        "sfai-route",
        t("正在核对归类…", "Checking classification…"),
      );
      const resultHint = el(
        banner,
        "div",
        "sfai-checklist",
        t(
          "尚未写入。可在下方修改内容。",
          "Unsaved. Edit the suggestions below.",
        ),
      );
      details(p, t("原始笔记", "Original note"), this.source);
      const form = el(p, "div", "sfai-review");
      const subject = selector(
        form,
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
      const title = field(form, t("知识点标题", "Concept title"), m.title);
      const directory = catalog(vault, this.config);
      const associated = (
        key: "topics" | "modules",
        label: string,
        name: string,
        summary: string,
      ) => {
        const block = el(form, "div", "sfai-group");
        const pick = selector(block, label, [], "");
        const custom = field(
          block,
          t("新" + label + "名", "New " + label.toLowerCase() + " name"),
          name,
        );
        const intro = field(
          block,
          t(label + "概述（新建时使用）", label + " overview (new only)"),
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
        const box = el(form, "div", "sfai-group");
        const keep = check(box, t("自测问题 ", "Self-test ") + (i + 1), true);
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
        module: mod().name,
        topic: topic().name,
        moduleSummary: mod().summary,
        topicSummary: topic().summary,
        questions: rows.map((r) => r()).filter(Boolean),
      });
      const section = el(p, "div", "sfai-previews"),
        report = status(p);
      let plan: Plan | null = null,
        busy = false,
        serial = 0;
      const bar = el(p, "div", "sfai-actions sfai-review-actions");
      const back = btn(bar, t("返回原文", "Back"), () => this.drawInput());
      const preview = btn(
        bar,
        t("更新预览", "Refresh preview"),
        () => void previewPlan(),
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
      );
      const invalidate = () => {
        if (busy) return;
        serial++;
        plan = null;
        save.disabled = true;
        preview.disabled = false;
        section.replaceChildren();
        route.textContent = t("建议已修改 · 尚未保存", "Edited · Unsaved");
        resultHint.textContent = t(
          "点「更新预览」重新核对路径，无需再次发送。",
          "Refresh to check paths. No new request is needed.",
        );
        report(
          t(
            "内容已修改，请更新预览后再确认。",
            "Refresh the preview before confirming.",
          ),
        );
      };
      form.addEventListener("input", invalidate);
      form.addEventListener("change", invalidate);
      const previewPlan = async () => {
        if (busy) return;
        const version = ++serial;
        plan = null;
        save.disabled = preview.disabled = true;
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
          const count = proposal.changes.length,
            questions = proposal.m.questions.length;
          resultHint.textContent = t(
            "尚未保存 · " +
              questions +
              " 个问题 · 新建 " +
              created +
              " 个文件 · 追加 " +
              (count - created) +
              " 个文件",
            "Unsaved · " +
              questions +
              " questions · " +
              created +
              " new files · " +
              (count - created) +
              " updates",
          );
          el(
            section,
            "h4",
            "",
            t("确认以下 " + count + " 处改动", "Review " + count + " changes"),
          );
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
          save.disabled = false;
          report(
            t(
              "展开文件名核对内容。确认后，新增笔记将按你的原有设置同步。",
              "Expand each path to review. Your usual sync settings apply after saving.",
            ),
          );
          if (version > 1) section.scrollIntoView?.({ block: "nearest" });
        } catch (e) {
          if (version === serial) {
            route.textContent = t("暂时无法保存", "Cannot save yet");
            const message = error(
              e,
              t(
                "无法准备预览，请检查模板、目录或同步状态。",
                "Check templates, folders or sync and refresh.",
              ),
            );
            resultHint.textContent = message;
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
          "第一次确认保存 AI 知识点时会建立专题地图。",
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
      return !!active;
    },
    addSettings(p: HTMLElement) {
      new Setting(p)
        .setName(t("AI 智能录入", "AI capture"))
        .setDesc(
          t(
            "发送前核对范围，写入前确认内容。手动录入不会调用 AI。",
            "Review the request and confirm edits before saving. Manual capture stays offline.",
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
