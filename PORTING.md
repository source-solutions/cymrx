# Porting plan: Celtx 2.9.7 → Cymrx

Goal: full feature parity with the Celtx 2.9.7 desktop application, running natively
on current macOS (Apple Silicon and Intel), Windows and Linux.

## Architecture

| Celtx 2.9.7 (XULRunner) | Cymrx (Electron) |
|---|---|
| XUL windows + XBL bindings | HTML/CSS + ES modules (`src/renderer`) |
| Mozilla RDF datasources (`rdfmodel.js`, `rdfutils.js`) | `src/renderer/js/rdf.js` — graph + RDF/XML reader/writer |
| `project.js`, `projectManager.js` | `src/renderer/js/project.js` |
| `nsIZipReader` / `nsIZipWriter` (`save.js`) | `src/main/archive.js` (JSZip; atomic, verified saves) |
| `editors/script.xml` + `scripteditor.js` (midas editor) | `src/renderer/js/editors/script-editor.js` (contenteditable) |
| Tab/Enter prefs in `app/profile/celtx.js` | `src/renderer/js/formats.js` |
| `style/<mode>/<paper>/*.css` | `src/renderer/styles/script.css` |
| Server-side PDF typesetting | Chromium `printToPDF` (local, offline) |
| Celtx Studio / online sync | Not ported (service no longer exists) |

## File compatibility

A `.celtx` file is a flat zip of `project.rdf`, `local.rdf`, one file per document
(`script-*.html`, `storyboard.xml`, …) and media. Cymrx reads and writes the same
structure and RDF vocabulary (`http://celtx.com/NS/v1/`), keeps unknown RDF
statements, and leaves documents whose editors are not ported yet untouched.

Tested against all 14 template and sample projects that ship with 2.9.7.

## Milestones

- [x] **M1 — Core**: project open/save, library tree (add/rename/move/delete,
      folders), tabs, screenplay/stage/AV/audio/comic script editing with the
      original element flow, autocomplete, scene navigator, title page,
      scene numbering, page guides, PDF export, Fountain import/export,
      find/replace, undo/redo.
- [x] **M2 — Script depth**: pagination engine shared by screen and PDF
      ((MORE)/(CONT'D), headings never stranded, sentence-aware action
      splits), typeset PDF output with title page, page numbers and scene
      numbers; page setup (US Letter / A4); revision mode (coloured
      `span[revision]` marks, archived drafts in `cx:revisions`, revision
      asterisks and page headers in print); locked scene numbers with A/B
      inserts; omitted scenes; script lock; dual dialogue; script notes;
      spellcheck suggestions; index-card view (synopsis/colour stored on
      `cx:Scene` records); script report (scenes with page/eighths, cast,
      locations). *Deferred:* locked pages (A-pages) — moved to M6.
- [x] **M3 — Writing tools**: rich-text editor for Text/Novel and Outline
      documents (Celtx-compatible HTML with inline CSS formatting; paragraph
      styles, fonts, sizes, colour, lists, indent, alignment, notes, find,
      word count, PDF export) with an allow-list sanitizer for opened and
      pasted HTML; outline card view (drag to reorder top-level items);
      character outline (cards with name, description and portrait in
      `cx:characters`); bookmarks (`dc:source`, http/https only); attached
      files with inline preview (images, audio, video, text-as-plain-text),
      export/replace, drag-from-Finder, and an open-with-default-app guard
      that refuses programs and scripts.
- [x] **M4 — Catalog and breakdown**: catalog model over the original RDF
      layout (typed items, `cx:members`, `cx:DepartmentList`, custom fields
      at `<project>/NS/<form>-<field>`); catalog editor with 35 departments,
      search/filter, per-type forms (actor, character, crew, location, prop,
      wardrobe, generic), character→actor casting, "used in scenes";
      sub-catalogs; script tagging (`span[class][ref]`, department colours,
      click to open/remove), auto breakdown (cast from cues, locations from
      headings), per-scene breakdown view with scene details and analysis
      fields, breakdown sheets PDF; deleting an item untags it in all
      scripts. *Deferred to M5:* item media (images attached to items).
- [x] **M5 — Storyboard and shots**: storyboard editor over the original
      `storyboard.xml` + `cx:media` layout (images resolved via
      `imageres`/`imageno`, so storyboards from other machines still show
      their pictures); sequences and shots with drag between sequences,
      shot type, aspect ratio, setup links; slideshow player; landscape PDF
      (6 shots per page); shot setup editor (sanitized SVG, original symbol
      set: camera, actor, light, set piece, wall, movement, text; drag,
      rotate, nudge, duplicate, relabel); images on catalog items.
- [x] **M6 — Scheduling**: iCalendar reader/writer that preserves unknown
      components (VTIMEZONE, X-MOZ-*); stripboard schedule over the original
      `X-CELTX-*` event layout (shoot start/end, scene events with cached
      facts, days off, moving days, completed scenes); scenes gathered from
      every script (closed scripts are paginated off-screen); strips coloured
      by INT/EXT and DAY/NIGHT with cast IDs; drag between days and the
      unscheduled pool; call sheets (fields stored as `cx:callsheet_*`) with
      scenes, cast/actor, crew, contacts, notes and advance schedule;
      shooting-schedule report and cast day-out-of-days (PDF); production
      calendar (month view, events, shoot-day overlay); locked pages with
      A-page numbering (locking never changes the current layout).
- [x] **M7 — Polish and distribution**: preferences (language, theme,
      script font, default paper, autosave interval, spellcheck, tags);
      autosave backups that never touch the user's file; UI translation
      with 37 locales generated from the Celtx 2.9.7 translations by
      context-aware matching (menus, element names, departments, document
      types, main toolbar; other strings fall back to English); original
      app icon; electron-builder packaging with `.celtx` file association,
      single-instance file opening on Windows/Linux, hardened-runtime
      entitlements and opt-in notarization. Verified: unsigned arm64 macOS
      DMG builds and runs. *To validate on target systems:* Windows NSIS
      and Linux AppImage/deb builds, signed/notarized macOS build.

## Parity with Celtx 2.9.7

Added after M7: bold/italic/underline in scripts (kept on load, editable,
printed), UPPERCASE/lowercase; PDF options (MORE/CONT'D on/off, character
CONT'D, scene CONTINUED markers, page per scene, page header); scene
numbering schemes (numbers or letters, text before/after, reset); Manage
Revisions (view, restore, delete archived drafts); user templates;
calendar month/week/day views, repeating events and to-dos; undo in all
editors; side-by-side audio-visual printing; A4 for all PDFs.

Beyond 2.9.7: Final Draft (.fdx) and Fountain import/export.

Also added: BBC Cue / BBC Scene numbering for audio plays with show and
sketch titles (2.9.7 produced the BBC layout on its typesetting server,
which is not in the source; Cymrx follows the published BBC radio-script
convention of numbering speeches and cues), shot list (in the script report
and as a PDF), print preview, and the per-scene script sidebar (breakdown,
notes, media).

Remaining differences:
- Translation covers the main UI surfaces only.
- Not ported on purpose: Celtx Studio / online sync and registration
  (the services no longer exist) and the script scratchpad (already
  disabled in 2.9.7, together with its "recycle selection" command).
