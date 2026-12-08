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
```

The unit and smoke tests also use the template and sample projects from an
upstream checkout at `upstream/celtx` (git-ignored) when it is present:

```sh
git clone --depth 1 https://github.com/tmhorne/celtx.git upstream/celtx
```

## License

MPL 2.0 — see `LICENSE`. Files derived from the Celtx sources keep their original
MPL notices; see `PORTING.md` for how upstream modules map to Cymrx.
