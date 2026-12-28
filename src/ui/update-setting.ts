import { Modal, Notice, Setting, setIcon, type Workspace } from "obsidian";
import type StudyFlow from "../main";
import {
  checkUpdate,
  installUpdate,
  type Release,
  UpdateError,
} from "../update";
import { btn, el, msg } from "./controls";

type Status =
  | { state: "idle" | "checking" | "current" | "installing" }
  | { state: "available"; release: Release }
  | { state: "installed"; version: string }
  | { state: "error"; message: string };

const preference = "studyflow.check-updates-on-startup";
// A workspace survives disabling and re-enabling the plugin, including a
// rollback. A new Obsidian session gets a new workspace and a fresh check.
const checked = Symbol.for("studyflow.startup-update-checked");

class UpdateDialog extends Modal {
  constructor(
    private plugin: StudyFlow,
    private release: Release,
    private upgrade: () => void,
    private dismissed: () => void,
  ) {
    super(plugin.app);
  }
  onOpen() {
    const t = msg(this.plugin.config.zh);
    this.setTitle(t("StudyFlow 有新版本", "StudyFlow update available"));
    this.modalEl.classList.add("sfq-update-modal");
    const versions = el(this.contentEl, "div", "sfq-update-versions");
    el(versions, "span", "", this.plugin.buildVersion);
    setIcon(el(versions, "span", "sfq-icon"), "arrow-right");
    el(versions, "strong", "", this.release.version);
    el(
      this.contentEl,
      "p",
      "",
      t(
        "升级后自动重载 StudyFlow，保留笔记和设置。",
        "StudyFlow will reload after installation. Your notes and settings are preserved.",
      ),
    );
    const buttons = el(this.contentEl, "div", "modal-button-container");
    const later = btn(buttons, t("稍后", "Later"), () => this.close());
    const install = btn(
      buttons,
      t("一键升级", "Install update"),
      () => {
        later.disabled = install.disabled = true;
        install.textContent = t("正在升级…", "Installing…");
        this.upgrade();
      },
      "mod-cta",
      "download",
    );
  }
  onClose() {
    this.contentEl.replaceChildren();
    this.dismissed();
  }
}

export class UpdateSetting {
  private active = true;
  private status: Status = { state: "idle" };
  private render?: () => void;
  private dialog?: UpdateDialog;
  private timer?: ReturnType<typeof setTimeout>;
  private automatic = true;
  private edited?: () => boolean;

  constructor(private plugin: StudyFlow) {
    try {
      this.automatic = plugin.app.loadLocalStorage(preference) !== false;
    } catch {
      // Settings on older hosts may be available only for this session.
    }
    plugin.register(() => {
      this.active = false;
      clearTimeout(this.timer);
      this.dialog?.close();
      this.hide();
    });
    if (plugin.configError) return;
    const workspace = plugin.app.workspace as Workspace & {
      [checked]?: boolean;
    };
    workspace.onLayoutReady?.(() => {
      if (!this.active || workspace[checked]) return;
      workspace[checked] = true;
      if (this.automatic && this.status.state === "idle")
        void this.check(plugin.config.zh, true);
    });
  }

  hide() {
    this.render = undefined;
    this.edited = undefined;
  }

  display(root: HTMLElement, zh: boolean, edited: () => boolean) {
    this.edited = edited;
    const t = msg(zh);
    const row = new Setting(root).setName(
      t("插件更新", "Plugin updates") + " · " + this.plugin.buildVersion,
    );
    row.descEl.setAttribute("role", "status");
    row.addButton((button) => {
      button.onClick(() => {
        if (this.status.state === "available") void this.install(zh);
        else void this.check(zh, false);
      });
      this.render = () => {
        const status = this.status;
        button.setDisabled(
          ["checking", "installing", "installed"].includes(status.state),
        );
        button.removeCta();
        row.descEl.classList.toggle(
          "sfq-update-error",
          status.state === "error",
        );
        switch (status.state) {
          case "installed":
            row.setDesc(
              status.version +
                t(
                  " 已安装，请在第三方插件中关闭再启用 StudyFlow。",
                  " installed. Toggle StudyFlow off and on in Community plugins.",
                ),
            );
            button.setButtonText(t("已安装", "Installed"));
            break;
          case "installing":
            row.setDesc(
              t(
                "正在下载、校验并安装更新…",
                "Downloading, verifying and installing…",
              ),
            );
            button.setButtonText(t("升级中…", "Installing…"));
            break;
          case "available":
            row.setDesc(
              t("发现新版本 ", "New version ") + status.release.version,
            );
            button.setButtonText(t("一键升级", "Install update")).setCta();
            break;
          default:
            row.setDesc(
              status.state === "error"
                ? status.message
                : status.state === "current"
                  ? t("已是最新版本", "Up to date")
                  : t("从 GitHub 检查新版本", "Check GitHub for new versions"),
            );
            button.setButtonText(
              status.state === "checking"
                ? t("检查中…", "Checking…")
                : t("检查更新", "Check for updates"),
            );
        }
      };
      this.render();
    });
    new Setting(root)
      .setName(t("启动时自动检查更新", "Check for updates on startup"))
      .setDesc(
        t(
          "仅在有新版时提醒，由你决定是否安装。",
          "Only notify when a new version is available. You choose when to install.",
        ),
      )
      .addToggle((toggle) =>
        toggle.setValue(this.automatic).onChange((value) => {
          this.automatic = value;
          if (!value) {
            clearTimeout(this.timer);
            this.dialog?.close();
          }
          try {
            this.plugin.app.saveLocalStorage(preference, value);
          } catch {
            new Notice(
              t(
                "偏好仅在本次使用时生效。",
                "Preference saved for this session only.",
              ),
            );
          }
        }),
      );
  }

  private async check(zh: boolean, startup: boolean) {
    if (
      !this.active ||
      !["idle", "current", "error"].includes(this.status.state)
    )
      return;
    this.status = { state: "checking" };
    this.render?.();
    try {
      const latest = await checkUpdate(this.plugin.buildVersion, zh);
      if (!this.active) return;
      this.status = latest
        ? { state: "available", release: latest }
        : { state: "current" };
      if (startup && latest) this.promptWhenReady();
    } catch (err) {
      if (!this.active) return;
      // An unavailable network must not interrupt startup or manual capture.
      this.status = startup
        ? { state: "idle" }
        : { state: "error", message: this.message(err, zh) };
    } finally {
      this.render?.();
    }
  }

  private busy() {
    const owner = this.plugin;
    return (
      owner.writing ||
      owner.active ||
      owner.smart?.active ||
      owner.topicDialog ||
      owner.importing?.() ||
      Array.from(
        owner.library?.contentEl.querySelectorAll("textarea") ?? [],
      ).some((field) => field.value.trim())
    );
  }

  private promptWhenReady() {
    if (
      !this.active ||
      !this.automatic ||
      this.dialog ||
      this.status.state !== "available"
    )
      return;
    if (this.busy() || document.querySelector(".modal-container .modal")) {
      this.timer = setTimeout(() => this.promptWhenReady(), 1500);
      return;
    }
    const zh = this.plugin.config.zh;
    this.dialog = new UpdateDialog(
      this.plugin,
      this.status.release,
      () => void this.install(zh),
      () => {
        this.dialog = undefined;
      },
    );
    this.dialog.open();
  }

  private message(err: unknown, zh: boolean) {
    return err instanceof UpdateError
      ? err.message
      : msg(zh)(
          "更新信息或安装包校验失败，请重新检查更新。",
          "Could not verify the update. Check for updates again.",
        );
  }

  private async install(zh: boolean) {
    if (!this.active || this.status.state !== "available") return;
    const t = msg(zh);
    const release = this.status.release;
    const ready = async () => {
      await this.plugin.drafts?.flush();
      if (!this.active)
        throw new UpdateError(t("已取消升级。", "Update cancelled."));
      if (
        this.busy() ||
        this.edited?.() ||
        (this.plugin.draft && !this.plugin.drafts.canRestore)
      )
        throw new UpdateError(
          t(
            "请先保存设置或完成当前录入，再点「一键升级」。",
            "Save settings or finish the current task before updating.",
          ),
        );
    };
    this.status = { state: "installing" };
    this.render?.();
    try {
      await ready();
      const reloaded = await installUpdate(this.plugin, release, zh, ready);
      // A successful self-reload has already unloaded this instance.
      this.status = { state: "installed", version: release.version };
      new Notice(
        "StudyFlow " +
          release.version +
          (reloaded
            ? t(" 已升级并重载。", " updated and reloaded.")
            : t(
                " 已安装，请在第三方插件中关闭再启用 StudyFlow。",
                " installed. Toggle StudyFlow off and on in Community plugins.",
              )),
        8000,
      );
    } catch (err) {
      const message = this.message(err, zh);
      this.status = { state: "available", release };
      new Notice(message, 9000);
    } finally {
      this.dialog?.close();
      this.render?.();
    }
  }
}
