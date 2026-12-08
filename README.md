# Cymrx

A modern desktop screenwriting and pre-production suite for macOS, Windows and
Linux, built on Electron.

Cymrx is derived from the source code of **Celtx 2.9.7**, the last desktop release,
which was published under the Mozilla Public License 2.0. The original ran on Mozilla
XULRunner (Gecko 1.9), which can no longer be built or run on current systems, so
Cymrx reimplements the application on a modern runtime while keeping its behaviour and
its `.celtx` project format.

Cymrx is not affiliated with or endorsed by Celtx Inc. "Celtx" is a trademark of its
owner and is used here only to describe compatibility and origin.

## Running

```sh
npm install
npm start                 # launch the app
npm test                  # unit tests (RDF, project model, flow rules)
npx electron test/smoke.js path/to/project.celtx   # end-to-end smoke test
npm run icon              # re-render build/icon.png from build/icon.svg
npm run locales           # regenerate translations from upstream/celtx
```

The unit and smoke tests also use the template and sample projects from an
upstream checkout at `upstream/celtx` (git-ignored) when it is present:

```sh
git clone --depth 1 https://github.com/tmhorne/celtx.git upstream/celtx
```

## Building installers

Packages are built with electron-builder; output goes to `dist/`. Build each
platform on that platform (electron-builder's cross-platform helpers do not
run on Apple Silicon Macs). Each command builds both Intel and ARM; add
`--x64` or `--arm64` to `npx electron-builder` to build just one.

| Platform | Command | Output |
|---|---|---|
| macOS (Apple Silicon + Intel) | `npm run dist:mac` | `Cymrx-<version>-arm64.dmg`, `Cymrx-<version>.dmg`, zips |
| Windows (x64 + ARM64) | `npm run dist:win` | `Cymrx Setup <version>.exe` (NSIS, both architectures) |
| Linux (x64 + ARM64) | `npm run dist:linux` | `Cymrx-<version>.AppImage`, `Cymrx-<version>-arm64.AppImage`, `.deb` for amd64 and arm64 |

All installers register the `.celtx` file type, so projects open from
Finder/Explorer/file managers. On Windows and Linux a second launch with a
`.celtx` file opens it in the running instance.

### macOS signing and notarization

Unsigned builds run locally but Gatekeeper will warn other users. To sign
and notarize, use a "Developer ID Application" certificate and an
app-specific password (or App Store Connect API key):

```sh
export CSC_LINK=/path/to/DeveloperID.p12   # or leave unset to use the keychain
export CSC_KEY_PASSWORD=…
export APPLE_ID=you@example.com
export APPLE_APP_SPECIFIC_PASSWORD=…
export APPLE_TEAM_ID=ABCDE12345
npx electron-builder --mac --arm64 --x64 -c.mac.notarize=true
```

The hardened-runtime entitlements Electron needs are in
`build/entitlements.mac.plist`. To build without signing even when a
certificate is in the keychain, set `CSC_IDENTITY_AUTO_DISCOVERY=false`.

Windows signing uses `CSC_LINK`/`CSC_KEY_PASSWORD` (or `WIN_CSC_LINK`) the
same way; see https://www.electron.build/code-signing.

## Script import and export

File ▸ Import Script and Export Script handle **Final Draft** (`.fdx`, the XML
format used by Final Draft 8 and later) and **Fountain** (`.fountain`, `.txt`).
FDX import and export keep element types, bold/italic/underline, scene
numbers, dual dialogue and the title page. Final Draft's older binary `.fdr`
format is not supported. Scripts other than screenplays export using the
nearest Final Draft elements (stage directions and production notes become
Action; A/V shots and audio follow one another).

## Preferences, autosave and languages

Preferences (Cymrx ▸ Preferences… on macOS, File ▸ Preferences… on Windows/Linux):
language, appearance (system/light/dark), script font, paper size (US Letter
or A4, used for new scripts and for text, storyboard, breakdown, call sheet
and schedule PDFs), autosave interval, spellcheck, and whether breakdown
tags are shown.

Autosave never overwrites your project file: every few minutes, while there
are unsaved changes, it writes a backup copy to the Backups folder in the
app's data directory (File ▸ Show Autosave Backups) and keeps the five most
recent per project.

The UI follows the system language when a translation exists. Translations
come from the Celtx 2.9.7 locales; see `src/renderer/locales/README.md`.

## License

MPL 2.0 — see `LICENSE`. Files derived from the Celtx sources keep their original
MPL notices; see `PORTING.md` for how upstream modules map to Cymrx.
