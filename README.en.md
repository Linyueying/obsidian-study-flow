# StudyFlow · development preview

[Download 0.1.0-dev.10](downloads/studyflow-0.1.0-dev.10.zip) · [中文](README.md)

Capture an example, concept or mistake as a local Markdown file. Manual capture, review and imports work offline without an account or API key.

## Install and try

1. Back up your vault. Unzip the download into `.obsidian/plugins/` so the entry point is `.obsidian/plugins/studyflow/main.js`. Disable any older Gaokao Quick Import plugin. Restart Obsidian 1.6.0+ and enable StudyFlow in Community plugins.
2. Search for StudyFlow in the command palette, click the ribbon icon or capture selected editor text. Choose a subject. Paste a problem followed by a new line starting with `Solution:` for a folded solution. A manual solution preserves the entire original input.
3. Choose **Save + next** to retain the type, subject and links. Reopening restores the most recent local draft, including after a restart. Duplicate titles receive a suffix.
4. Choose existing topic or unit pages to link. Optional reverse updates append a link to the topic and the unit's list property. A warning identifies any page that failed to update. Keep the new note and repair only the missing link.

Select, paste or drag up to 12 JPEG, PNG, GIF or WebP images per note, up to 25 MB each. Import trusted UTF-8 Markdown or text files of up to 2 MB into the body. Linked assets are not copied. Imported Markdown can interact with other installed plugins.

## dev.10 · Reading view shortcuts

Fixed duplicate shortcut bars above and below the heading on home, subject index, topic and unit pages. Each reading pane shows one bar below the first H1, or at the top for notes without an H1.

## Startup checks and automatic plugin reload

- **From dev.9** – Choose **Install update** on startup or check for updates under **Settings → StudyFlow**.
- **From dev.8** – Open **Settings → StudyFlow → Plugin updates** and choose **Check for updates → Install update**. The old updater handles this installation. Toggle StudyFlow off and on once in Community plugins to load the new version.
- **From dev.7 or earlier** – Disable StudyFlow, extract the [new installer](downloads/studyflow-0.1.0-dev.10.zip) and replace `main.js`, `styles.css` and `manifest.json` in the existing plugin folder. Keep `data.json` and re-enable StudyFlow.

Starting with dev.9, StudyFlow checks once in the background when your workspace is ready. A dialog shows the current and available versions only if a compatible update exists, including development builds. **Later** dismisses it for this session. Offline checks stay quiet. Turn off **Check for updates on startup** on this device or manually check for updates under **Settings → StudyFlow**.

**Install update** downloads the package and reloads StudyFlow without restarting Obsidian. Reloading ends the plugin session, so session-only AI keys need to be entered again. On hosts without plugin reload support, toggle StudyFlow off and on in Community plugins.

Update checks and downloads contact this GitHub repository without sending notes, settings or API keys. StudyFlow verifies the SHA-256 digest, plugin ID, version and compatibility before replacing the three files above. If a write or activation fails, it attempts to restore the previous version. If recovery is incomplete, keep the `studyflow-backup-*.json` file in the plugin directory and reinstall manually.

## dev.7 · AI image and text capture

1. Open **Settings → StudyFlow → AI settings** and enter an API key. The default is [DeepSeek Flash](https://api-docs.deepseek.com/guides/vision/) at `https://api.deepseek.com` with model ID `deepseek-flash`. Existing settings are preserved. **Use DeepSeek defaults** resets the address and model. Other HTTPS Chat Completions providers must support inline images for scanning.
2. Open **AI capture** in reading view, from the sparkle icon or the command palette. Including subject, module and topic names is optional. Expand **Request details** to see the destination, text and instructions.
   - **Choose & scan** sends the pictures and any typed context immediately after selection. Choose up to four JPG, PNG, WebP or GIF images totalling at most 25 MiB. Pages are read in order as one note.
   - Paste or drop screenshots to preview locally first. Click **Send and analyze** when ready. Choosing, pasting or dropping a new set replaces the current images.
   - For text alone, paste a concept of up to 12,000 characters and click **Send and analyze**.
3. Compare the recognized text, choices, formulas and any visible solution with **View originals**. Edit the result and choose Example, Concept or Mistake. Examples and mistakes fold solutions and hints. Mistakes include a retry task. Only the organized Markdown is saved. Images are not copied to the vault.
4. Review the title, subject, module, topic and one to three self-tests. After edits, **Refresh preview** runs locally. Only **Confirm save** starts writing files. Notes and topics use your configured folders and property keys. Backlinks on existing topics follow your settings. Use **Open topic map** to see questions and note links.

The map and module pages live in the index folder. The default map is `Study/Index/Topic map.md` for General and `00-首页/专题地图.md` for the Gaokao presets. Subject first can reuse `91-模板/新知识点.md` and `91-模板/新专题.md`. Without them, StudyFlow uses your concept template and a simple topic heading. Both Gaokao presets also offer **New topic** from the command palette or inside manual capture. This works offline.

### Privacy and recovery

- Keys are session-only by default. On supported versions you can opt into Obsidian secret storage. Other plugins with vault access may read saved secrets. StudyFlow keeps the endpoint and model preferences on this device and keeps keys out of notes, logs and `data.json`. Changing endpoints requires re-entering the key. Use **Clear key** to remove it.
- Selecting pictures via **Choose & scan** or clicking **Send and analyze** sends the current text, selected image data and optional catalog names to the configured service. StudyFlow does not include other note bodies or vault attachments. Remove personal data and credentials before sending. Check provider fees and retention terms. Closing discards the AI draft and cannot recall a sent request. Saved files follow your normal sync settings.
- A conflicting title, an unrecognized destination or a change since preview blocks the operation. Files are saved sequentially. If a write fails, review the completed paths and retry remaining edits in the same window. If you closed it or files changed, check what was saved before starting over.

## dev.5 · Subject-first folders and ZIP preview

Upgrade by replacing the release files under `.obsidian/plugins/studyflow/` while Obsidian is closed. Keep your existing `data.json`. Reload StudyFlow and disable any separate subject-pack importer.

Saved settings take precedence. On a fresh install, `00-首页/知识库.md` plus a numbered subject folder containing `课程笔记` selects **Subject first**. You may also select this preset in settings and save. The first five folder templates accept `{subject}` for `01-数学`, `02-物理`, `03-化学`, `04-语文`, `05-英语` or the plain name of another subject. Templates without this token still append the subject. Capture, vocabulary, page context and link repair use the same paths.

1. Click the archive ribbon icon or run **StudyFlow → Import ZIP study pack**. Select a trusted study pack without extracting it. Other plugins may process Markdown.
2. Review the new, identical and conflicting destinations. For example, both `03-课程笔记/化学/Lab.md` and `03-化学/课程笔记/Lab.md` map to the latter under Subject first. Cancel to change settings without writing.
3. Confirm to add images first, then notes. Identical files are skipped. Conflicts block the batch. After an interrupted write, retry to add missing files.

At the archive root use numbered subjects containing `课程笔记`, `典型例题` or `错题与薄弱点`, or V6 folders `03-课程笔记`, `04-典型例题` or `05-错题与薄弱点` containing subject folders. Use UTF-8 Markdown and PNG, JPEG or WebP under `90-附件/`. Specify the subject subfolder for multi-subject images. Include at least one note, up to 256 entries, 32 MiB before and after compression. Use UTF-8 paths, stored or Deflate compression. Update Obsidian or Android System WebView if raw Deflate is unavailable.

Recognized full Wiki paths to notes, topics, units and images follow the target folder settings. Aliases and section anchors are retained. Short names, ordinary Markdown links and metadata keys are not converted. Use matching fields for indexing. Import does not update existing topic, unit or review files.

## Study materials and recovery

Run **Browse study materials** from the command palette. Filter by subject or type, or search titles, sources, statuses, topics and units. Click a result to open it. **Due today or overdue** includes valid review dates up to the current local date, earliest first. Combine it with **Mistake** for a review list. Completing a Markdown task does not change the review date.

The in-memory index uses Obsidian’s metadata cache and the configured record marker, subject and category fields. It tracks edits, moves and deletions, and rebuilds after settings changes. Notes from another preset may require switching back to that field mapping.

New topic, unit and reverse links use vault-relative paths. Back up an old note and run **Repair ambiguous topic and unit links in current note** to qualify duplicate names in its topic and unit properties. This only changes plain short links when the note location and metadata match the current configuration and the expected target exists. Body links, aliases and subpaths are left intact.

One draft per vault is stored locally in IndexedDB. During edits, a checkpoint is requested about every 350 ms, on close and when the app is hidden. Open Quick capture after a restart to recover the last successful checkpoint, including images. Recent edits can be lost after an abrupt exit. If interrupted during a save, check whether the note was created before resubmitting. A successful save or confirmed clear removes the draft. Clear it before disabling the plugin if you want to remove local data. Drafts do not sync with notes and may be lost when app storage is cleared. Save your work promptly if storage warnings appear.

## Practice and review

Use the chart ribbon icon or the command palette. **Mistake center** filters by subject, cause and mastery. Retry a problem, reveal its solution and rate your recall. The working area is temporary. You can edit classification and mastery independently of scheduling.

**Today's reviews** includes due and overdue materials plus unrated, undated mistakes that have not been mastered. Start other notes from the library. StudyFlow hides its generated solution and detail blocks until revealed. Answers written directly in the body may remain visible.

Again, Hard, Good and Easy update mastery and schedule the next date locally with ts-fsrs, using a 90% retention target, daily intervals, no fuzz and no short-term steps. The standard retry task is rescheduled when present. **Review history** shows ratings and due dates. **Study dashboard** shows subject totals and seven days of review counts. The six most frequent weak topics count mistakes and other rated notes below Familiar, falling back to units when topics are missing.

Review data lives in Markdown properties. Reserve `sf_card`, `sf_history`, `sf_mastery`, `sf_cause`, `sf_word`, `sf_meaning` and `sf_example`. Saving reserializes YAML and may change formatting or comments. Back up the vault first. Reopen the practice view if the source note changed while reviewing.

## Vocabulary

Choose **Import vocabulary**, select a subject, then paste a table or load a trusted UTF-8 CSV, TSV or TXT file. Use one word per row, optionally followed by its meaning and example. Quote CSV fields containing commas. [Download a sample](examples/vocabulary.csv). Preview the results before confirming. Duplicates within the batch and indexed vocabulary for this subject are skipped after case, width and whitespace normalization. Each word creates a concept note due today. Stopping retains completed notes. You can retry the remaining words. Practice uses the word properties, so keep them in sync with edits to definitions.

## Customize

In settings select a preset, configure subjects, storage folders, field names and note templates, then save. Reload for updated commands and buttons. Use `{{content}}` in every body template. Other tokens are `{{title}}`, `{{date}}`, `{{subject}}` and `{{kind}}`. Existing notes are never moved by settings changes.

The default layout uses Study/{Examples,Concepts,Mistakes}/Subject and Study/Images. Quick buttons appear in Reading view on Study/Home.md, Study/Index/Subject.md and pages inside Study/{Topics,Units}/Subject. The optional Gaokao V6 preset uses Chinese metadata and enables reverse updates. It is selected automatically on first use only when the legacy home, database and course folder are present.

## Build

The capture form and study panels use Svelte 5, bundled in main.js. Draft storage and indexing live in `src/drafts.ts` and `src/library.ts`. Use Node.js 22 (22.18+) or 24 LTS, npm and Python 3. Run `npm ci`, `npm run check`, then `npm run package -- --out-dir dist`. To publish a new version, update the version numbers, run `npm run package` and commit both `downloads/latest.json` and its versioned ZIP to `main`.

- `npm run check` runs ESLint, Prettier, strict type checking, the build and tests. Use `npm test` to build and test with a simulated vault and plugin host. Use `npm run format` to apply formatting.
- GitHub Actions checks pushes, pull requests and manual runs on Node.js 22 and 24. The Node.js 22 job uploads the installer as a workflow artifact.
- `src/main.ts` manages plugin lifecycle and commands. The capture modal, settings tab and controls live in `src/ui/`. Note generation, vault operations and configuration live in `src/model.ts`, `src/store.ts` and `src/config.ts`, respectively.

The source build migrates unversioned settings to `schemaVersion: 1` in memory. It writes `data.json` on the next settings save or successful capture. Invalid settings enter recovery mode. Settings from a newer schema stop plugin loading. Back up the file before repairing it or installing a compatible version.

Physical device testing remains open. Please submit minimal synthetic examples when reporting issues.

MIT licensed. This preview includes no OCR or synchronization service.
