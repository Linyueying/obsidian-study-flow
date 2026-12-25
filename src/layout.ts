import type { Config } from "./config";

// Folder numbers are independent of the order in the subject picker.
export const roots = new Map(
  ["数学", "物理", "化学", "语文", "英语"].map((s, i) => [s, `0${i + 1}-${s}`]),
);
export function directory(template: string, subject: string) {
  return template.includes("{subject}")
    ? template.replace(/\{subject\}/g, () => roots.get(subject) ?? subject)
    : template + "/" + subject;
}
export function imageDirectory(c: Config, subject: string) {
  const folder = c.folders.images;
  if (folder.includes("{subject}")) return directory(folder, subject);
  return c.folders.concepts.includes("{subject}") && folder === "90-附件"
    ? folder + "/" + subject
    : folder;
}
