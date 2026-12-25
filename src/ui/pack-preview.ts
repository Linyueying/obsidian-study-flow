import { Modal, type App } from "obsidian";
import { btn, el, msg } from "./controls";
export type Preview = { add: string[]; skip: string[]; conflict: string[] };

export function previewPack(app: App, zh: boolean, plan: Preview) {
  const t = msg(zh);
  return new Promise<boolean>((resolve) => {
    class PreviewModal extends Modal {
      accepted = false;
      onOpen() {
        this.setTitle(t("导入预览", "Import preview"));
        const root = this.contentEl;
        const groups: [string, string[]][] = [
          [t("冲突，未覆盖", "Conflicts, no overwrite"), plan.conflict],
          [t("新增", "New"), plan.add],
          [t("相同，跳过", "Identical, skip"), plan.skip],
        ];
        el(
          root,
          "p",
          "",
          groups.map(([name, list]) => name + " " + list.length).join(" · "),
        );
        const list = el(root, "div");
        list.style.cssText =
          "max-height:42vh;overflow:auto;overflow-wrap:anywhere";
        for (const [label, items] of groups) {
          if (!items.length) continue;
          el(list, "strong", "", label);
          const ul = el(list, "ul");
          for (const path of items) el(ul, "li", "", path);
        }
        const allow = plan.add.length > 0 && !plan.conflict.length;
        if (allow)
          el(
            root,
            "p",
            "",
            t(
              "只导入可信资料。确认后按上方路径新建文件。",
              "Only import trusted notes. Check the destinations above.",
            ),
          );
        const actions = el(root, "div", "modal-button-container");
        btn(actions, allow ? t("取消", "Cancel") : t("关闭", "Close"), () =>
          this.close(),
        );
        if (allow)
          btn(
            actions,
            t("确认导入", "Import"),
            () => {
              this.accepted = true;
              this.close();
            },
            "mod-cta",
          );
      }
      onClose() {
        resolve(this.accepted);
      }
    }
    new PreviewModal(app).open();
  });
}
