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
run on Apple Silicon Macs). Each `npm run dist:*` command builds both Intel
and ARM; to build just one, run electron-builder directly with `--arm64` or
`--x64` (the platform sections below have examples).

| Platform | Command | Output |
|---|---|---|
| macOS (Apple Silicon + Intel) | `npm run dist:mac` | `Cymrx-<version>-arm64.dmg`, `Cymrx-<version>.dmg`, zips |
| Windows (x64 + ARM64) | `npm run dist:win` | `Cymrx Setup <version>.exe` (NSIS, both architectures) |
| Linux (x64 + ARM64) | `npm run dist:linux` | `Cymrx-<version>.AppImage`, `Cymrx-<version>-arm64.AppImage`, `.deb` for amd64 and arm64 |

All installers register the `.celtx` file type, so projects open from
Finder/Explorer/file managers. On Windows and Linux a second launch with a
`.celtx` file opens it in the running instance.

### Build dependencies

| Package | Version | Notes |
|---|---|---|
| `electron` | 33.2.1 | Its install script (which downloads Electron) is approved in `allowScripts` in `package.json`, as npm 11 requires |
| `electron-builder` | 26.18.0 | Upgraded from 25.1.8 so Windows builds work without administrator rights; see [Building for Windows](#building-for-windows) |

After pulling a change to `package-lock.json`, run `npm ci` to install
exactly the locked versions. If `node_modules` still holds an older
electron-builder, builds use it and the `toolsets` setting has no effect.

electron-builder 26 brings in `electron-winstaller` (for Squirrel.Windows
installers, which Cymrx doesn't build). `npm install` warns that its install
script isn't covered by `allowScripts`; the warning is harmless and the
script isn't needed.

### Building for macOS

You need a Mac. Builds have been made and tested with Node 24 and npm 11 on
Apple Silicon. Run `npm install` first.

```sh
# Installers (DMG and ZIP) for Apple Silicon and Intel
npm run dist:mac

# DMGs only, both architectures, unsigned even if a certificate is installed
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dmg --arm64 --x64

# One architecture only
npx electron-builder --mac dmg --arm64     # Apple Silicon
npx electron-builder --mac dmg --x64       # Intel

# Just the app, no installer (for this Mac's architecture)
npm run pack
```

Output in `dist/`:

| File | What it is |
|---|---|
| `Cymrx-<version>-arm64.dmg` | Apple Silicon installer |
| `Cymrx-<version>.dmg` | Intel installer (no architecture in the name) |
| `.zip` files (from `npm run dist:mac`) | The same apps, zipped |
| `mac-arm64/Cymrx.app` | The Apple Silicon app itself |
| `mac/Cymrx.app` | The Intel app itself |

Things to know:

- **Quit Cymrx before rebuilding.** If a copy is running from `dist/`,
  rebuilding replaces its files underneath it and its next window can show
  garbage (for example, the app's own source code as text).
- **Separate builds, not universal.** The Apple Silicon and Intel apps are
  separate downloads. electron-builder can make one universal app with
  `--universal` instead of `--arm64 --x64`; that has not been tested here.
- **Opening an unsigned build on another Mac.** macOS blocks it the first
  time. Open it once, then go to System Settings ▸ Privacy & Security and
  choose **Open Anyway**. Alternatively, after copying it to Applications:
  `xattr -dr com.apple.quarantine /Applications/Cymrx.app`. Signing and
  notarizing (below) removes the need for either.
- **Intel builds can't be launch-tested on an Apple Silicon Mac** without
  Rosetta; test them on an Intel Mac.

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

### Building for Windows

You need a Windows PC. Builds have been made with Node 26 and npm 11 on
Windows 11 ARM64; administrator rights and Developer Mode are not needed.
Install Node.js if you don't have it (for example `scoop install nodejs-lts`
or `winget install OpenJS.NodeJS.LTS`), then run `npm install` first.

```powershell
# One installer covering x64 and ARM64
npm run dist:win

# One architecture only
npx electron-builder --win nsis --arm64    # ARM64
npx electron-builder --win nsis --x64      # x64

# Just the app, no installer (for this PC's architecture)
npm run pack
```

Output in `dist\`:

| File | What it is |
|---|---|
| `Cymrx Setup <version>.exe` | NSIS installer; installs the x64 or ARM64 app to match the PC |
| `win-unpacked\Cymrx.exe` | The x64 app itself, runnable without installing |
| `win-arm64-unpacked\Cymrx.exe` | The ARM64 app itself, runnable without installing |

Things to know:

- **Quit Cymrx before rebuilding**, for the same reason as on macOS. Windows
  may also refuse to overwrite files in `dist\` while the app is running.
- **Keep `build.toolsets.winCodeSign` in `package.json`.** It makes
  electron-builder download a newer bundle of signing tools. The older
  default bundle contains macOS symlinks, which Windows can't create without
  administrator rights or Developer Mode, and the build fails with
  "Cannot create symbolic link : A required privilege is not held by the
  client".
- **Antivirus can slow the last step.** electron-builder may print "output
  file is locked for writing (maybe by virus scanner)" and wait; the build
  continues once the scan finishes.
- **Unsigned builds trigger SmartScreen.** On another PC, Windows shows
  "Windows protected your PC"; choose **More info ▸ Run anyway**. Signing
  removes the warning.
- **x64 builds made on an ARM64 PC** run there under emulation. Test them on
  an x64 PC before release.

### Windows signing

Windows signing uses `CSC_LINK`/`CSC_KEY_PASSWORD` (or `WIN_CSC_LINK` and
`WIN_CSC_KEY_PASSWORD`) the same way as macOS; see
https://www.electron.build/code-signing.

### Building for Linux

Build on Linux. Builds have been made with Node 24 and npm 11 on Debian 12
ARM64. You need:

- **Node.js and npm.** Use your distribution's package, or, without root,
  unpack the official build from https://nodejs.org into your home folder
  (for example `~/.local/node`) and add its `bin` folder to `PATH`.
- **`ar`, from binutils**, to build `.deb` packages (`sudo apt install
  binutils` on Debian and Ubuntu). AppImages build without it.

Run `npm install` first.

```sh
# AppImages and .debs for x64 and ARM64
npm run dist:linux

# One architecture only
npx electron-builder --linux deb AppImage --arm64   # ARM64
npx electron-builder --linux deb AppImage --x64     # x64

# One package type only
npx electron-builder --linux AppImage --arm64

# Just the app, no package (for this machine's architecture)
npm run pack
```

Output in `dist/`:

| File | What it is |
|---|---|
| `cymrx_<version>_arm64.deb` | Debian/Ubuntu package for ARM64; installs to `/opt/Cymrx` |
| `cymrx_<version>_amd64.deb` | The same for x64 |
| `Cymrx-<version>-arm64.AppImage` | Single-file ARM64 app, runnable without installing |
| `Cymrx-<version>.AppImage` | x64 AppImage (no architecture in the name) |
| `linux-arm64-unpacked/cymrx` | The ARM64 app itself |
| `linux-unpacked/cymrx` | The x64 app itself |

To install a `.deb`, run `sudo apt install ./dist/cymrx_<version>_arm64.deb`.
apt pulls in the libraries it depends on.

Things to know:

- **Quit Cymrx before rebuilding**, for the same reason as on macOS.
- **"Need executable 'ar' to convert dir to deb"** means binutils is
  missing. Install it, or build only the AppImage.
- **AppImages need FUSE.** If an AppImage won't start and the error mentions
  FUSE, install `libfuse2`, or run it with `--appimage-extract-and-run`.
- **GPU errors in the terminal.** On machines without GPU acceleration
  (virtual machines, for example), Electron may log "Exiting GPU process due
  to errors during initialization". The app keeps running without GPU
  acceleration.
- **Builds for the other architecture** (x64 on an ARM64 machine, or the
  reverse) have not been tested. Test them on matching hardware before
  release.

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
