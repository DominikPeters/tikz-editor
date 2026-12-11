# Desktop Shell (Tauri v2)

This package hosts the desktop shell for TikZ Editor using Tauri v2.

## Scripts

- `npm run -w @tikz-editor/desktop dev` runs the Vite frontend on port 1420.
- `npm run dev:desktop` (from the repository root) runs the full Tauri desktop app
  with an optimized Rust release build and Vite live refresh. The first launch
  compiles release dependencies; subsequent frontend edits still refresh immediately.
- `npm run -w @tikz-editor/desktop tauri:dev` runs the desktop app with a Rust
  debug build when native debugging is needed.
- `npm run -w @tikz-editor/desktop tauri:build` creates desktop bundles.
- `npm run -w @tikz-editor/desktop tauri:build:e2e` builds an isolated app with
  WebdriverIO's embedded WebDriver server (including optimized Rust code).
- `npm run -w @tikz-editor/desktop test:e2e` runs desktop e2e against a built
  binary: embedded WebDriver on macOS, external `tauri-driver` on Windows/Linux.

CI runs desktop tests on macOS, Linux and Windows for pushes to `master` and pull
requests. The Windows job runs Rust tests, builds unsigned NSIS and MSI installers,
and runs the existing desktop WebDriver scenarios using a matching Microsoft Edge
Driver. Signing credentials are only used by the separate release workflows.

On Linux, CI installs the `.deb` and runs the desktop suite against the installed
binary. A separate run with a fresh profile uses the real desktop bridge. It
checks Cancel and Don’t Save in the editor's native GTK prompt after clicking the
tab close button, then discards changes through File → Quit and checks that the
process exits. `TIKZ_DESKTOP_E2E_NATIVE_CLOSE=1` selects this scenario under X11
with a D-Bus session, Python's AT-SPI bindings, and `xdotool`.

For local Windows e2e runs, install `tauri-driver` and put `msedgedriver.exe` in
PATH, or set `NATIVE_WEBDRIVER_PATH` to its full path. Its version must match the
installed WebView2 runtime.

## macOS end-to-end tests

From the repository root:

```sh
npm run -w @tikz-editor/desktop tauri:build:e2e
npm run test:desktop:e2e
```

The test-only `webdriver` Cargo feature registers
[`tauri-plugin-wdio-webdriver`](https://github.com/webdriverio/desktop-mobile/tree/main/packages/tauri-plugin-webdriver).
Normal builds leave this optional dependency and its HTTP server out. The E2E
config uses `com.tikz.editor.e2e`, keeping its single-instance registration and
saved data separate from the installed editor. A feature-enabled binary refuses
to start with the production identifier. The build writes the usual
`src-tauri/target/release/tikz-editor` binary; rebuild normally before packaging.

The runner launches the app on a free loopback port and connects with the existing
`webdriverio` client, then clears the isolated app's browser storage for a fresh
run. No external driver, WDIO service or frontend plugin is needed. Override the
binary with `TIKZ_DESKTOP_E2E_APP_PATH`; select the embedded provider explicitly
on Windows/Linux with `TIKZ_DESKTOP_E2E_DRIVER=embedded` after the E2E build.

These tests run in the real system WebView, but install the deterministic desktop
bridge for dialogs/files/exports. Embedded pointer and keyboard events are
synthetic; actual native menus, file pickers and IME need separate native tests.
The embedded driver does not require macOS Accessibility permission.

On macOS the E2E build starts hidden, without activating the app or taking focus.
Set `TIKZ_DESKTOP_E2E_SHOW_WINDOW=1` when running tests to show it for debugging.
The native image scenario uses real PDF/SVG files and native reads/writes, checking
replacement, cancellation, relative paths with spaces, crop/size preservation,
undo/redo, PDF page reset, and save/reload. Only the picker result is supplied by
the test; it does not operate the system file dialog.

## Portable Windows edition

On Windows x64, run:

```sh
npm run -w @tikz-editor/desktop tauri:build:portable
powershell -NoProfile -File apps/desktop/scripts/package-portable.ps1
```

The ZIP appears in `apps/desktop/src-tauri/target/portable/`. The build uses the
same `target/release/tikz-editor.exe` path as the installed edition; package it
before building another flavor. Release signing stages each flavor separately.

The portable identity and storage override are embedded in the executable via
`tauri.portable.conf.json`. No marker file or pre-existing data folder is needed.
The app creates `tikz-editor-data` beside itself and reports an error if that
folder is not writable. Tauri's directory override covers the WebView2 profile,
preferences, workspace/recovery storage, recent files, assistant caches and logs.
Portable update-check preferences use a JSON file in that folder rather than the
installed edition's Windows registry value. The distinct app identifier allows
installed and portable copies to run together with independent profiles.

Update checks use the normal release metadata, but the portable update dialog
opens the matching x64 portable ZIP in the browser. It never calls the installer
or relaunches the app to update. Users close the app, replace program files, and
keep `tikz-editor-data`; archives never contain user settings. Normal temporary
files may use the host's temporary directory. External TeX/Codex installations
remain optional host dependencies. The shared Evergreen WebView2 runtime is
required and is not included in the ZIP.

Push CI builds both flavors and tests the portable ZIP after extracting it to a
folder with spaces, including profile/preferences persistence after restarting.
It first launches the portable executable without WebDriver to verify that the
app creates its own profile beside the executable. The WebDriver sessions then
explicitly reuse that data folder: EdgeDriver otherwise overrides the app's
profile with a [temporary directory for every session](https://learn.microsoft.com/en-us/microsoft-edge/webdriver/capabilities-edge-options#webviewoptions-object).

## Windows release signing

The **Release desktop** workflow uses SignPath's `release-signing` policy and
the SignPath Foundation certificate. Approve each request as it appears in
[SignPath](https://app.signpath.io/Web/7acc0574-78a8-4c23-a24e-c5c1271a70be/SigningRequests).
The first request signs the installed executable so Tauri can embed it in the
NSIS installer. The second signs both installers and the portable executable.
Each request can wait up to one hour. The workflow verifies the production
signatures and generates Tauri updater signatures from the signed installers
before releasing them.

The `tikz-editor` project uses the `windows-signing` artifact configuration for
the first request and `windows-release-bundles` for the second. Register the
second as a custom artifact configuration using
[windows-release-bundles.xml](../../.github/actions/build-sign-windows/windows-release-bundles.xml).

Use **Test SignPath Windows signing** to build the same packages without
publishing a release or updating the live updater manifest. It defaults to the
self-signed test certificate. Select `use_release_certificate` to exercise the
production policy with the same manual approvals. Regular push CI produces
unsigned packages for testing.

## Open a figure from another editor

Desktop launch requests accept `--source-line=N /absolute/paper.tex`, where N is
one-based and identifies the line containing the literal picture's beginning.
The same arguments are forwarded to an already-running instance. The file opens
as a linked document with its original preamble and formatting, and the matching
figure (or a picture in a Beamer frame) is selected. Ambiguous/missing locations
do not select another root in an existing document. Reopening a linked file
reuses its tab; unsaved edits are preserved and a conflicting disk version must
be resolved before applying the requested selection. This interface is used by
TeXstudio Espresso's live-preview figure action.
