import { Notice, type Plugin, Setting } from "obsidian";
import {
  checkUpdate,
  installUpdate,
  type Release,
  UpdateError,
} from "../update";
import { msg } from "./controls";

type Status =
  | { state: "idle" | "checking" | "current" | "installing" }
  | { state: "available"; release: Release }
  | { state: "installed"; version: string }
  | { state: "error"; message: string };

// Keep the operation alive across settings tab redraws and language changes.
export class UpdateSetting {
  private active = true;
  private status: Status = { state: "idle" };
  private render?: () => void;

  constructor(private plugin: Plugin) {
    plugin.register(() => {
      this.active = false;
      this.render = undefined;
    });
  }

  display(root: HTMLElement, zh: boolean) {
    const t = msg(zh);
    const row = new Setting(root).setName(
      t("插件更新", "Plugin updates") + " · " + this.plugin.manifest.version,
    );
    row.descEl.setAttribute("role", "status");
    row.addButton((button) => {
      button.onClick(() => this.run(zh));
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
                  " 已安装，重启 Obsidian 后生效。",
                  " installed. Restart Obsidian to activate it.",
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
  }

  private async run(zh: boolean) {
    if (
      !this.active ||
      ["checking", "installing", "installed"].includes(this.status.state)
    )
      return;
    const t = msg(zh);
    const release =
      this.status.state === "available" ? this.status.release : undefined;
    this.status = { state: release ? "installing" : "checking" };
    this.render?.();
    try {
      if (release) {
        await installUpdate(this.plugin, release, zh, () => this.active);
        if (!this.active) return;
        this.status = { state: "installed", version: release.version };
        new Notice(
          "StudyFlow " +
            release.version +
            t(
              " 已安装，重启 Obsidian 后生效。",
              " installed. Restart Obsidian to activate it.",
            ),
          8000,
        );
      } else {
        const latest = await checkUpdate(this.plugin.manifest.version, zh);
        this.status = latest
          ? { state: "available", release: latest }
          : { state: "current" };
      }
    } catch (err) {
      this.status = {
        state: "error",
        message:
          err instanceof UpdateError
            ? err.message
            : t(
                "更新信息或安装包校验失败，请重新检查更新。",
                "Could not verify the update. Check for updates again.",
              ),
      };
    } finally {
      this.render?.();
    }
  }
}
