# StudyFlow · development preview

[Download 0.1.0-dev.1](downloads/studyflow-0.1.0-dev.1.zip) · [中文](README.md)

Capture an example, concept or mistake as a local Markdown file. No network requests, account, API key or companion plugin required.

## Install and try

1. Back up your vault. Unzip the download into `.obsidian/plugins/` so the entry point is `.obsidian/plugins/studyflow/main.js`. Disable any older Gaokao Quick Import plugin. Restart Obsidian 1.6.0+ and enable StudyFlow in Community plugins.
2. Search for StudyFlow in the command palette, click the ribbon icon or capture selected editor text. Choose a subject. Paste a problem followed by a new line starting with `Solution:` for a folded solution. A manual solution preserves the entire original input.
3. Choose **Save + next** to retain the type, subject and links. Reopening restores an unsaved draft during the current session only. Duplicate titles receive a suffix.
4. Choose existing topic or unit pages to link. Optional reverse updates append a link to the topic and the unit's list property. A warning identifies any page that failed to update. Keep the new note and repair only the missing link.

Select, paste or drag up to 12 JPEG, PNG, GIF or WebP images per note, up to 25 MB each. Import trusted UTF-8 Markdown or text files of up to 2 MB into the body. Linked assets are not copied. Imported Markdown can interact with other installed plugins.

## Customize

In settings select a preset, configure subjects, storage folders, field names and note templates, then save. Reload for updated commands and buttons. Use `{{content}}` in every body template. Other tokens are `{{title}}`, `{{date}}`, `{{subject}}` and `{{kind}}`. Existing notes are never moved by settings changes.

The default layout uses Study/{Examples,Concepts,Mistakes}/Subject and Study/Images. To get quick buttons, add an H1 in Study/Home.md, Study/Index/Subject.md or pages inside Study/{Topics,Units}/Subject. Open in Reading view. The optional Gaokao V6 preset uses Chinese metadata and enables reverse updates. It is selected automatically on first use only when the legacy home, database and course folder are present.

## Build

Node 22+, npm and Python 3. Run `npm ci`, `npm test`, then `npm run package`. The tests use a simulated vault. Physical device testing remains open. Please submit minimal synthetic examples when reporting issues.

MIT licensed. This preview has no OCR, AI, synchronization or automatic scheduling.
