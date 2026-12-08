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
- [ ] **M2 — Script depth**: accurate pagination with (MORE)/(CONT'D),
      page setup (A4/Letter, sizes), revision mode and coloured revisions,
      locked pages/scenes, dual dialogue, script notes and media markers,
      spellcheck dictionary, stats/report views, index-card (script cards) view.
- [ ] **M3 — Writing tools**: Text/Novel editor, Outline (+ cards), Character
      outline, Bookmarks, External files and the media viewer.
- [ ] **M4 — Catalog and breakdown**: master catalog and the 30+ item types
      (Cast, Props, Wardrobe, Locations …) with their forms, tagging script text
      for breakdown (department colours), scene details and breakdown sheets.
- [ ] **M5 — Storyboard and shots**: storyboard sequences/shots with images,
      playback, printing; shot setup editor.
- [ ] **M6 — Scheduling**: stripboard schedule, shoot days, calendar,
      call sheets, and the schedule/script/scene/shoot-day reports.
- [ ] **M7 — Polish and distribution**: preferences, localisation (upstream
      ships 40 locales), signed and notarised macOS build, Windows/Linux
      installers, `.celtx` file association.
