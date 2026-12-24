import { setIcon } from "obsidian";

export function el<K extends keyof HTMLElementTagNameMap>(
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
export function btn(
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
export const msg = (zh: boolean) => (cn: string, en: string) => (zh ? cn : en);
