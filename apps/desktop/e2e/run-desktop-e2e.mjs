import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { remote } from "webdriverio";
import { installDeterministicBridgeInPage } from "../src/platform/e2e-mock-bridge.ts";
import { scenarioDesktopImages } from "./desktop-image-scenario.mjs";
import { scenarioLinuxNativeClose } from "./linux-native-close-scenario.mjs";

if (shouldRerunUnderXvfb()) {
  const result = spawnSync("xvfb-run", ["-a", process.execPath, ...process.argv.slice(1)], {
    env: {
      ...process.env,
      TIKZ_DESKTOP_E2E_XVFB: "1"
    },
    stdio: "inherit"
  });

  if (result.error) {
    throw result.error;
  }
  process.exit(result.status ?? 1);
}

const appPath = resolveAppBinary();
const provider = process.env.TIKZ_DESKTOP_E2E_DRIVER ?? (process.platform === "darwin" ? "embedded" : "external");
if (provider !== "embedded" && provider !== "external") {
  throw new Error("TIKZ_DESKTOP_E2E_DRIVER must be embedded or external.");
}
const testNativeClose = process.env.TIKZ_DESKTOP_E2E_NATIVE_CLOSE === "1";
if (testNativeClose && (process.platform !== "linux" || provider !== "external")) {
  throw new Error("The native close scenario requires Linux and the external desktop driver.");
}
const buildCommand = provider === "embedded" ? "npm run tauri:build:e2e" : "npm run tauri:build -- --no-bundle";
const backgroundMac = provider === "embedded" && process.platform === "darwin" && process.env.TIKZ_DESKTOP_E2E_SHOW_WINDOW !== "1";

if (!fs.existsSync(appPath)) {
  throw new Error(`Desktop binary not found at ${appPath}. Run "${buildCommand}" first.`);
}

const driverPort = provider === "embedded" ? await unusedLocalPort() : 4444;
if (provider === "external" && await isPortOpen(driverPort)) {
  throw new Error(`WebDriver port ${driverPort} is already in use.`);
}
let driver;
let linuxTestProfile;
if (provider === "embedded") {
  driver = spawn(appPath, [], {
    env: { ...process.env, TAURI_WEBDRIVER_PORT: String(driverPort) },
    stdio: "pipe"
  });
} else {
  const driverProbe = spawnSync("tauri-driver", ["--help"], { encoding: "utf8" });
  if (driverProbe.error) {
    throw new Error("tauri-driver is required for desktop e2e. Install it with: cargo install tauri-driver --locked");
  }
  if (driverProbe.status !== 0) {
    const output = `${driverProbe.stdout ?? ""}\n${driverProbe.stderr ?? ""}`.toLowerCase();
    if (output.includes("not supported on this platform")) {
      throw new Error("tauri-driver is unsupported here. Build with tauri:build:e2e and use TIKZ_DESKTOP_E2E_DRIVER=embedded.");
    }
    throw new Error(`tauri-driver check failed:\n${driverProbe.stderr ?? driverProbe.stdout ?? ""}`);
  }

  const nativeDriver = resolveNativeDriver();
  const driverArgs = nativeDriver ? ["--native-driver", nativeDriver] : [];
  if (testNativeClose) {
    linuxTestProfile = fs.mkdtempSync(path.join(os.tmpdir(), "tikz-editor-linux-e2e-"));
  }
  driver = spawn("tauri-driver", driverArgs, {
    env: linuxTestProfile ? {
      ...process.env,
      XDG_CACHE_HOME: path.join(linuxTestProfile, "cache"),
      XDG_CONFIG_HOME: path.join(linuxTestProfile, "config"),
      XDG_DATA_HOME: path.join(linuxTestProfile, "data"),
      XDG_STATE_HOME: path.join(linuxTestProfile, "state")
    } : process.env,
    stdio: "pipe"
  });
}

let launchError;
driver.on("error", error => { launchError = error; });
driver.stdout.on("data", chunk => { process.stdout.write(chunk); });
driver.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
});

let browser;
try {
  await waitForDriverReady(driver);
  browser = await createSession(appPath);
  await waitForEditor(browser);
  if (provider === "embedded") {
    const identifier = await browser.execute(() => window.__TAURI_INTERNALS__.invoke("plugin:app|identifier"));
    assert.equal(identifier, "com.tikz.editor.e2e", `Use ${buildCommand} to build an isolated test app.`);
    if (backgroundMac) await expectBackgroundWindow(browser);
    // WKWebView reuses the app's profile between runs.
    await resetTestProfileStorage(browser);
  }
  if (process.env.TIKZ_DESKTOP_E2E_PORTABLE === "1") {
    await scenarioPortableStorage(browser);
  }
  await installDeterministicBridge(browser);
  const scenarios = [
    ["boot and tab lifecycle", scenarioBootAndTabLifecycle],
    ["native menu dispatch", scenarioNativeMenuDispatch],
    ["quit command availability", scenarioQuitMenuAvailability],
    ["native quit command close guard", scenarioNativeQuitCommandCloseGuard],
    ["isolation and restore", scenarioIsolationAndRestore],
    ["example open", scenarioExampleOpen],
    ["open, save, save as", scenarioOpenSaveSaveAs],
    ["native open request and save", scenarioNativeOpenRequestAndSave],
    ["clear recent files", scenarioClearRecentFiles],
    ["close all dirty documents with save", scenarioCloseAllDirtyDocumentsWithSave],
    ["export smoke", scenarioExportSmoke],
    ["export payload details", scenarioExportPayloadDetails],
    ["unsaved guard", scenarioUnsavedGuard],
    ["native image replacement, save and reload", browserInstance => scenarioDesktopImages(browserInstance, {
      dispatchCommand,
      restoreBridge: () => installDeterministicBridge(browserInstance)
    })]
  ];
  if (testNativeClose) {
    scenarios.push(["native Linux tab close and quit", async (previousBrowser) => {
      // Relaunch without the mock. WebKitGTK restores the previous workspace
      // from the run's temporary XDG profile, so reset it before editing.
      await previousBrowser.deleteSession();
      browser = undefined;
      browser = await createSession(appPath);
      await waitForEditor(browser);
      await resetTestProfileStorage(browser);
      await scenarioLinuxNativeClose(browser, appPath);
    }]);
  }

  const runStartedAt = Date.now();
  let passed = 0;
  for (const [name, scenario] of scenarios) {
    const scenarioName = String(name);
    const scenarioStartedAt = Date.now();
    try {
      await scenario(browser);
      passed += 1;
      console.log(`[desktop-e2e] PASS ${scenarioName} (${Date.now() - scenarioStartedAt}ms)`);
    } catch (error) {
      console.error(`[desktop-e2e] FAIL ${scenarioName} (${Date.now() - scenarioStartedAt}ms)`);
      throw error;
    }
  }
  if (backgroundMac) await expectBackgroundWindow(browser);
  console.log(`[desktop-e2e] Completed ${passed}/${scenarios.length} scenarios in ${Date.now() - runStartedAt}ms`);
} catch (error) {
  if (browser) {
    await browser.execute(() => ({
      source: window.__TIKZ_EDITOR_APP_TEST_API__.getSource(),
      editors: document.querySelectorAll(".cm-editor").length,
      errors: window.__DESKTOP_E2E_ERRORS__?.slice(-10),
      warnings: window.__DESKTOP_E2E_WARNINGS__?.slice(-10),
      panels: Array.from(document.querySelectorAll(".flexlayout__tab")).map(panel => panel.innerHTML.slice(0, 1500))
    })).then(
      diagnostic => console.error("[desktop-e2e] Failure state:", JSON.stringify(diagnostic)),
      diagnosticError => console.error("[desktop-e2e] Could not capture failure state:", diagnosticError)
    );
    const screenshot = path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "tikz-desktop-e2e-failure.png");
    await browser.saveScreenshot(screenshot).then(
      () => console.error(`[desktop-e2e] Failure screenshot: ${screenshot}`),
      screenshotError => console.error("[desktop-e2e] Could not capture failure screenshot:", screenshotError)
    );
  }
  throw error;
} finally {
  await browser?.deleteSession().catch(() => undefined);
  if (process.platform === "win32" && driver.pid) {
    // Windows terminates the driver immediately; stop its native-driver child
    // too so the next build flavor can bind the same WebDriver ports.
    spawnSync("taskkill", ["/PID", String(driver.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    driver.kill("SIGTERM");
  }
  if (linuxTestProfile) fs.rmSync(linuxTestProfile, { recursive: true, force: true });
}

function resolveAppBinary() {
  if (process.env.TIKZ_DESKTOP_E2E_APP_PATH) {
    return path.resolve(process.env.TIKZ_DESKTOP_E2E_APP_PATH);
  }
  const root = process.cwd();
  const binaryName = process.platform === "win32" ? "tikz-editor.exe" : "tikz-editor";
  const plain = path.resolve(root, "src-tauri/target/release", binaryName);
  if (fs.existsSync(plain)) {
    return plain;
  }
  if (process.platform === "darwin") {
    return path.resolve(root, "src-tauri/target/release/bundle/macos/TikZ Editor.app/Contents/MacOS/tikz-editor");
  }
  return plain;
}

function shouldRerunUnderXvfb() {
  if (process.platform !== "linux") {
    return false;
  }
  if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.TIKZ_DESKTOP_E2E_XVFB === "1") {
    return false;
  }

  const probe = spawnSync("xvfb-run", ["--help"], {
    encoding: "utf8",
    stdio: "ignore"
  });
  if (probe.error) {
    console.warn("Desktop e2e: DISPLAY is unset and xvfb-run is unavailable; continuing without virtual display.");
    return false;
  }
  return true;
}

async function waitForDriverReady(driverProcess) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (launchError) throw launchError;
    if (await isPortOpen(driverPort)) {
      return;
    }
    if (driverProcess.exitCode != null || driverProcess.signalCode != null) {
      throw new Error(`Desktop WebDriver exited early with code ${driverProcess.exitCode}. Build with ${buildCommand}.`);
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${provider} WebDriver on port ${driverPort}. Build with ${buildCommand}.`);
}

async function createSession(application) {
  // Native WebKitGTK can take longer than ten seconds to start on a cold CI
  // runner. Timing out early leaves its first app alive during the next attempt.
  const connectionTimeout = provider === "embedded" ? 10_000 : 120_000;
  const deadline = Date.now() + connectionTimeout;
  let lastError = null;
  let warnedCapabilityFallback = false;
  // EdgeDriver otherwise overrides the app's profile with a fresh temporary
  // directory for each session, defeating portable persistence checks.
  const portableOptions = process.platform === "win32" && process.env.TIKZ_DESKTOP_E2E_PORTABLE === "1"
    ? { webviewOptions: { userDataFolder: path.join(path.dirname(application), "tikz-editor-data") } }
    : {};
  const capabilityCandidates = provider === "embedded" ? [{ "wdio:enforceWebDriverClassic": true }] : [
    {
      "tauri:options": {
        application,
        ...portableOptions
      },
      "wdio:enforceWebDriverClassic": true
    },
    {
      browserName: "wry",
      "tauri:options": {
        application,
        ...portableOptions
      },
      "wdio:enforceWebDriverClassic": true
    }
  ];

  while (Date.now() < deadline) {
    for (let index = 0; index < capabilityCandidates.length; index += 1) {
      const capabilities = capabilityCandidates[index];
      try {
        return await remote({
          hostname: "127.0.0.1",
          port: driverPort,
          path: "/",
          capabilities,
          connectionRetryCount: 0,
          connectionRetryTimeout: connectionTimeout,
          // WDIO 9's Undici can duplicate an explicit Content-Length on Node 26
          // ("88, 88"). Fetch computes the correct length from the JSON body.
          transformRequest: request => {
            request.headers.delete("content-length");
            return request;
          },
          logLevel: "error"
        });
      } catch (error) {
        lastError = error;
        if (!warnedCapabilityFallback && index === 0 && capabilityCandidates.length > 1) {
          warnedCapabilityFallback = true;
          console.warn("Desktop e2e: falling back to legacy WebDriver capabilities after initial session rejection.");
        }
      }
    }
    await delay(500);
  }
  throw new Error(`Unable to create desktop WebDriver session: ${String(lastError)}`);
}

async function installDeterministicBridge(browserInstance) {
  await browserInstance.execute(installDeterministicBridgeInPage);
}

async function waitForEditor(browserInstance) {
  await browserInstance.waitUntil(async () => await browserInstance.execute(() => Boolean(
    window.__TIKZ_EDITOR_APP_TEST_API__ && window.__TIKZ_EDITOR_DESKTOP_TEST_API__
  )), { timeout: 30_000, timeoutMsg: "Desktop editor did not finish starting." });
}

async function resetTestProfileStorage(browserInstance) {
  await browserInstance.execute(() => { localStorage.clear(); sessionStorage.clear(); });
  await browserInstance.refresh();
  await waitForEditor(browserInstance);
}

async function expectBackgroundWindow(browserInstance) {
  const state = await browserInstance.execute(async () => ({
    visible: await window.__TAURI_INTERNALS__.invoke("plugin:window|is_visible", { label: "main" }),
    focused: await window.__TAURI_INTERNALS__.invoke("plugin:window|is_focused", { label: "main" })
  }));
  assert.deepEqual(state, { visible: false, focused: false }, "macOS tests should run without foregrounding their window");
}

async function scenarioPortableStorage(browserInstance) {
  assert.equal(process.platform, "win32", "Portable desktop e2e requires Windows");
  const registryArgs = ["query", "HKCU\\Software\\TikZEditor\\Preferences", "/v", "AutomaticUpdateChecks"];
  const readRegistry = () => spawnSync("reg.exe", registryArgs, { encoding: "utf8" });
  const before = readRegistry();
  assert.equal(await browserInstance.execute(() => window.__TAURI_INTERNALS__.invoke("desktop_is_portable")), true);
  await browserInstance.execute(async () => {
    localStorage.setItem("portable-e2e", "persisted");
    await window.__TAURI_INTERNALS__.invoke("desktop_set_automatic_update_checks", { enabled: false });
  });
  const data = path.join(path.dirname(appPath), "tikz-editor-data");
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "automatic-update-checks.json"), "utf8")), false);
  assert.ok(fs.existsSync(path.join(data, "EBWebView")), "WebView2 profile should live beside the executable");
  await browserInstance.reloadSession();
  assert.equal(await browserInstance.execute(() => window.__TAURI_INTERNALS__.invoke("desktop_get_automatic_update_checks")), false);
  assert.equal(await browserInstance.execute(() => localStorage.getItem("portable-e2e")), "persisted");
  const after = readRegistry();
  assert.equal(after.status, before.status);
  assert.equal(after.stdout, before.stdout, "Portable preferences must not change the installed edition's registry value");
  console.log("[desktop-e2e] PASS portable profile and preference persistence after restart");
}

async function scenarioBootAndTabLifecycle(browserInstance) {
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);
  await dispatchCommand(browserInstance, "file.new-document");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 2);
  await dispatchCommand(browserInstance, "file.close-all-documents");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);
}

async function scenarioNativeMenuDispatch(browserInstance) {
  const before = await count(browserInstance, "[data-testid^='tab-switch-']");
  const dispatched = await browserInstance.execute(() => {
    return window.__TIKZ_EDITOR_DESKTOP_TEST_API__.dispatchCommand("file.new-document");
  });
  assert.equal(dispatched, true, "expected desktop menu dispatch to reach the app command handler");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", before + 1);
  await dispatchCommand(browserInstance, "file.close-all-documents");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);
}

async function scenarioQuitMenuAvailability(browserInstance) {
  const { platform, fileItems } = await browserInstance.execute(() => {
    const definition = window.__TIKZ_EDITOR_APP_TEST_API__.getMenuDefinition();
    const fileSection = definition.find((section) => section.id === "file");
    return {
      platform: navigator.platform,
      fileItems: fileSection?.items.map((item) => ({
        kind: item.kind,
        label: "label" in item ? item.label : null,
        accelerator: "accelerator" in item ? item.accelerator : null,
        commandId: "commandId" in item ? item.commandId : null
      })) ?? []
    };
  });
  const quitItem = fileItems.find((item) => item.commandId === "file.quit-app");
  // This API exposes the command definition. On macOS the native menu adapter
  // moves Quit to the application menu; placement is covered by native-quit-menu.
  const windows = /win/i.test(platform);
  assert.deepEqual(
    quitItem,
    {
      kind: "command",
      label: windows ? "Exit" : "Quit",
      accelerator: windows ? "Alt+F4" : "CmdOrCtrl+Q",
      commandId: "file.quit-app"
    },
    "Desktop should expose the platform's guarded quit command"
  );
}

async function scenarioNativeQuitCommandCloseGuard(browserInstance) {
  await setDesktopClosedFlag(browserInstance, false);
  await clearUnsavedDecisions(browserInstance);
  await setSource(browserInstance, "\\draw (15,15)--(16,16); % dirty-quit-cancel");
  let promptCount = await getUnsavedPromptCount(browserInstance);

  await queueUnsavedDecision(browserInstance, "cancel");
  await dispatchNativeMenuCommand(browserInstance, "file.quit-app");
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);
  let closed = await browserInstance.execute(() => window.__DESKTOP_E2E_CLOSED__);
  assert.equal(closed, false, "canceling Quit should leave the desktop window open");

  promptCount += 1;
  await setSource(browserInstance, "\\draw (17,17)--(18,18); % dirty-quit-discard");
  await queueUnsavedDecision(browserInstance, "discard");
  await dispatchNativeMenuCommand(browserInstance, "file.quit-app");
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);
  closed = await browserInstance.execute(() => window.__DESKTOP_E2E_CLOSED__);
  assert.equal(closed, true, "discarding changes from Quit should request desktop window close");
  await clearUnsavedDecisions(browserInstance);
}

async function scenarioIsolationAndRestore(browserInstance) {
  await setSource(browserInstance, "\\draw (0,0)--(1,0); % doc1");
  await dispatchCommand(browserInstance, "file.new-document");
  await setSource(browserInstance, "\\draw (2,0)--(3,0); % doc2");

  const tabs = await browserInstance.$$("[data-testid^='tab-switch-']");
  await tabs[0].click();
  await expectTextContains(browserInstance, ".cm-content", "% doc1");
  await tabs[1].click();
  await expectTextContains(browserInstance, ".cm-content", "% doc2");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 2);
}

async function scenarioExampleOpen(browserInstance) {
  const before = await count(browserInstance, "[data-testid^='tab-switch-']");
  await dispatchCommand(browserInstance, "file.open-example");
  await browserInstance.$("[data-testid^='open-example-card-']").click();
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", before + 1);
}

async function scenarioOpenSaveSaveAs(browserInstance) {
  await dispatchCommand(browserInstance, "file.open-document");
  await expectTextContains(browserInstance, ".cm-content", "desktop-opened");

  await dispatchCommand(browserInstance, "file.save-document");
  await dispatchCommand(browserInstance, "file.save-document-as");
  const writes = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__.length);
  assert.ok(writes >= 2, "expected at least two writes after save and save as");
}

async function scenarioNativeOpenRequestAndSave(browserInstance) {
  const beforeTabs = await count(browserInstance, "[data-testid^='tab-switch-']");
  const beforeWrites = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__.length);
  await browserInstance.execute(() => {
    window.__TIKZ_EDITOR_DESKTOP_TEST_API__.triggerOpenRequest({
      source: "\\draw (11,11)--(12,12); % native-open-request",
      path: "/tmp/native-open-request-e2e.tex",
      name: "native-open-request-e2e.tex"
    });
  });
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", beforeTabs + 1);
  await expectTextContains(browserInstance, ".cm-content", "native-open-request");

  await setSource(browserInstance, "\\draw (13,13)--(14,14); % native-open-saved");
  await dispatchCommand(browserInstance, "file.save-document");
  let lastWrites = [];
  await browserInstance.waitUntil(async () => {
    const writes = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__);
    lastWrites = writes;
    const lastWrite = writes[writes.length - 1];
    return (
      writes.length > beforeWrites &&
      lastWrite?.path === "/tmp/native-open-request-e2e.tex" &&
      lastWrite.text.includes("native-open-saved")
    );
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected save after native open request to write the edited source back to the opened file path; writes=${JSON.stringify(lastWrites)}`
  });
  const lastWrite = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__[window.__DESKTOP_E2E_WRITES__.length - 1]);
  assert.equal(lastWrite.forceSaveAs, false, "save should not force Save As for a native-opened file");
}

async function scenarioClearRecentFiles(browserInstance) {
  const before = await browserInstance.execute(() => window.__DESKTOP_E2E_CLEAR_RECENT_CALLS__.length);
  await dispatchCommand(browserInstance, "file.clear-recent-files");
  await browserInstance.waitUntil(async () => {
    const calls = await browserInstance.execute(() => window.__DESKTOP_E2E_CLEAR_RECENT_CALLS__.length);
    return calls === before + 1;
  }, {
    timeout: 10_000,
    timeoutMsg: "Expected clear recent files command to reach the desktop bridge"
  });
}

async function scenarioCloseAllDirtyDocumentsWithSave(browserInstance) {
  await closeAllDocumentsDiscardingChanges(browserInstance);
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);

  await setSource(browserInstance, "\\draw (21,21)--(22,22); % close-all-doc1");
  await dispatchCommand(browserInstance, "file.new-document");
  await setSource(browserInstance, "\\draw (23,23)--(24,24); % close-all-doc2");

  const promptCount = await getUnsavedPromptCount(browserInstance);
  const writesBeforeSave = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__.length);
  await queueUnsavedDecision(browserInstance, "save");
  await dispatchCommand(browserInstance, "file.close-all-documents");
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);

  await browserInstance.waitUntil(async () => {
    const writes = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__);
    const newWrites = writes.slice(writesBeforeSave);
    return (
      newWrites.length >= 2 &&
      newWrites.some((write) => write.text.includes("close-all-doc1")) &&
      newWrites.some((write) => write.text.includes("close-all-doc2"))
    );
  }, {
    timeout: 10_000,
    timeoutMsg: "Expected close-all save decision to save both dirty documents"
  });

  const latestPrompt = await browserInstance.execute(() => window.__DESKTOP_E2E_UNSAVED_PROMPTS__.at(-1));
  assert.equal(latestPrompt, "2 documents have unsaved changes.", "close-all should summarize multiple dirty documents");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);
}

async function scenarioExportSmoke(browserInstance) {
  await openModalForCommand(browserInstance, "file.export-svg-download", "[data-testid='svg-export-modal']");
  await browserInstance.$("[data-testid='svg-export-cancel']").click();
  await waitForModalToClose(browserInstance, "[data-testid='svg-export-modal']");

  await openModalForCommand(browserInstance, "file.export-png-download", "[data-testid='png-export-modal']");
  await browserInstance.$("[data-testid='png-export-cancel']").click();
  await waitForModalToClose(browserInstance, "[data-testid='png-export-modal']");

  await dispatchCommand(browserInstance, "file.export-pdf-download");
  await browserInstance.waitUntil(async () => {
    const exports = await browserInstance.execute(() => window.__DESKTOP_E2E_EXPORTS__);
    return exports.includes("tikz-export.pdf");
  }, {
    timeout: 30_000,
    interval: 250,
    timeoutMsg: await describePdfExportFailure(browserInstance)
  });
  await waitForCommandEffect(browserInstance, "file.export-standalone-latex-download", async () => {
    const exports = await browserInstance.execute(() => window.__DESKTOP_E2E_EXPORTS__);
    return exports.includes("tikz-export.tex");
  }, "Expected LaTeX export to run");

  const exports = await browserInstance.execute(() => window.__DESKTOP_E2E_EXPORTS__);
  assert.ok(exports.includes("tikz-export.pdf"), "expected PDF export to run");
  assert.ok(exports.includes("tikz-export.tex"), "expected LaTeX export to run");
}

async function scenarioExportPayloadDetails(browserInstance) {
  await setSource(browserInstance, "\\draw (31,31)--(32,32); % export-payload");
  const before = await browserInstance.execute(() => window.__DESKTOP_E2E_EXPORT_PAYLOADS__.length);

  await dispatchCommand(browserInstance, "file.export-pdf-download");
  let lastExportPayloads = [];
  await waitForCommandEffect(browserInstance, "file.export-standalone-latex-download", async () => {
    const payloads = await browserInstance.execute(() => window.__DESKTOP_E2E_EXPORT_PAYLOADS__);
    lastExportPayloads = payloads.slice(before);
    const newPayloads = payloads.slice(before);
    return (
      newPayloads.some((payload) => payload.fileName === "tikz-export.pdf" && payload.mimeType === "application/pdf") &&
      newPayloads.some((payload) => payload.fileName === "tikz-export.tex" && payload.mimeType.startsWith("application/x-tex"))
    );
  }, `Expected PDF and LaTeX exports to include desktop payload metadata; payloads=${JSON.stringify(lastExportPayloads)}`);

  const texExportText = await browserInstance.execute((startIndex) => {
    const payload = window.__DESKTOP_E2E_EXPORT_PAYLOADS__
      .slice(startIndex)
      .find((item) => item.fileName === "tikz-export.tex");
    return payload ? atob(payload.bytesBase64) : "";
  }, before);
  assert.ok(texExportText.includes("export-payload"), "LaTeX export payload should contain the current source");
}

async function scenarioUnsavedGuard(browserInstance) {
  await setSource(browserInstance, "\\draw (5,5)--(6,6); % dirty-close");
  const initialTabs = await count(browserInstance, "[data-testid^='tab-switch-']");
  let promptCount = await getUnsavedPromptCount(browserInstance);

  await queueUnsavedDecision(browserInstance, "cancel");
  await dispatchCommand(browserInstance, "file.close-document");
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", initialTabs);

  promptCount += 1;
  const writesBeforeSave = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__.length);
  await queueUnsavedDecision(browserInstance, "save");
  await dispatchCommand(browserInstance, "file.close-document");
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);
  await browserInstance.waitUntil(async () => {
    const writes = await browserInstance.execute(() => window.__DESKTOP_E2E_WRITES__.length);
    return writes > writesBeforeSave;
  }, {
    timeout: 10_000,
    timeoutMsg: "Expected save-on-close to write the document"
  });
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", Math.max(1, initialTabs - 1));

  await setSource(browserInstance, "\\draw (7,7)--(8,8); % dirty-window-close");
  promptCount += 1;
  await queueUnsavedDecision(browserInstance, "discard");
  await setDesktopClosedFlag(browserInstance, false);
  await browserInstance.execute(() => {
    window.__TIKZ_EDITOR_DESKTOP_TEST_API__.triggerWindowCloseRequest();
  });
  await expectUnsavedPromptCount(browserInstance, promptCount + 1);
  const closed = await browserInstance.execute(() => window.__DESKTOP_E2E_CLOSED__);
  assert.equal(closed, true, "window close should be confirmed after discard");
}

async function dispatchCommand(browserInstance, commandId) {
  let lastState = null;
  await browserInstance.waitUntil(async () => {
    lastState = await browserInstance.execute((id) => {
      return window.__TIKZ_EDITOR_APP_TEST_API__.getCommandState(id);
    }, commandId);
    if (!lastState.enabled) {
      return false;
    }
    return await browserInstance.execute((id) => {
      return window.__TIKZ_EDITOR_APP_TEST_API__.runCommand(id);
    }, commandId);
  }, {
    timeout: 10_000,
    timeoutMsg: `Command did not become enabled for ${commandId}; lastState=${JSON.stringify(lastState)}`
  });
}

async function dispatchNativeMenuCommand(browserInstance, commandId) {
  let lastState = null;
  await browserInstance.waitUntil(async () => {
    lastState = await browserInstance.execute((id) => {
      return window.__TIKZ_EDITOR_APP_TEST_API__.getCommandState(id);
    }, commandId);
    if (!lastState.enabled) {
      return false;
    }
    return await browserInstance.execute((id) => {
      return window.__TIKZ_EDITOR_DESKTOP_TEST_API__.dispatchCommand(id);
    }, commandId);
  }, {
    timeout: 10_000,
    timeoutMsg: `Native menu command did not become enabled for ${commandId}; lastState=${JSON.stringify(lastState)}`
  });
}

async function openModalForCommand(browserInstance, commandId, modalSelector) {
  await waitForCommandEffect(browserInstance, commandId, async () => {
    return await browserInstance.$(modalSelector).isExisting();
  }, `Expected ${modalSelector} to appear after ${commandId}`);
}

async function waitForModalToClose(browserInstance, modalSelector) {
  await browserInstance.waitUntil(async () => {
    return !(await browserInstance.$(modalSelector).isExisting());
  }, {
    timeout: 10_000,
    interval: 100,
    timeoutMsg: `Expected ${modalSelector} to close`
  });
}

async function waitForCommandEffect(browserInstance, commandId, checkEffect, timeoutMsg) {
  await browserInstance.waitUntil(async () => {
    if (await checkEffect()) {
      return true;
    }
    await dispatchCommand(browserInstance, commandId);
    await delay(150);
    return await checkEffect();
  }, {
    timeout: 15_000,
    interval: 250,
    timeoutMsg
  });
}

async function describePdfExportFailure(browserInstance) {
  const diagnostics = await browserInstance.execute(() => ({
    exports: window.__DESKTOP_E2E_EXPORTS__,
    warnings: window.__DESKTOP_E2E_WARNINGS__,
    errors: window.__DESKTOP_E2E_ERRORS__
  }));
  return `Expected PDF export to run. exports=${JSON.stringify(diagnostics.exports)} warnings=${JSON.stringify(diagnostics.warnings)} errors=${JSON.stringify(diagnostics.errors)}`;
}

async function setSource(browserInstance, value) {
  await browserInstance.execute((nextSource) => {
    window.__TIKZ_EDITOR_APP_TEST_API__.setSource(nextSource);
  }, value);
  let lastSource = "";
  let lastSnapshotSource = "";
  await browserInstance.waitUntil(async () => {
    lastSource = await browserInstance.execute(() => window.__TIKZ_EDITOR_APP_TEST_API__.getSource());
    lastSnapshotSource = await browserInstance.execute(() => window.__TIKZ_EDITOR_APP_TEST_API__.getSnapshotSource());
    return lastSource === value && lastSnapshotSource === value;
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected test API source and snapshot to update to ${JSON.stringify(value)}; lastSource=${JSON.stringify(lastSource)} lastSnapshotSource=${JSON.stringify(lastSnapshotSource)}`
  });
}

async function queueUnsavedDecision(browserInstance, decision) {
  await browserInstance.execute((nextDecision) => {
    window.__DESKTOP_E2E_UNSAVED_DECISIONS__.push(nextDecision);
  }, decision);
}

async function clearUnsavedDecisions(browserInstance) {
  await browserInstance.execute(() => {
    window.__DESKTOP_E2E_UNSAVED_DECISIONS__.length = 0;
  });
}

async function setDesktopClosedFlag(browserInstance, closed) {
  await browserInstance.execute((nextClosed) => {
    window.__DESKTOP_E2E_CLOSED__ = nextClosed;
  }, closed);
}

async function closeAllDocumentsDiscardingChanges(browserInstance) {
  await clearUnsavedDecisions(browserInstance);
  await queueUnsavedDecision(browserInstance, "discard");
  await dispatchCommand(browserInstance, "file.close-all-documents");
  await expectCount(browserInstance, "[data-testid^='tab-switch-']", 1);
  await clearUnsavedDecisions(browserInstance);
}

async function getUnsavedPromptCount(browserInstance) {
  return await browserInstance.execute(() => window.__DESKTOP_E2E_UNSAVED_PROMPTS__.length);
}

async function expectUnsavedPromptCount(browserInstance, expectedCount) {
  let lastObserved = -1;
  await browserInstance.waitUntil(async () => {
    lastObserved = await getUnsavedPromptCount(browserInstance);
    return lastObserved === expectedCount;
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected unsaved prompt count to become ${expectedCount}; last observed ${lastObserved}`
  });
}

async function expectCount(browserInstance, selector, expectedCount) {
  let lastObserved = -1;
  await browserInstance.waitUntil(async () => {
    lastObserved = await count(browserInstance, selector);
    return lastObserved === expectedCount;
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected ${selector} count to become ${expectedCount}; last observed ${lastObserved}`
  });
}

async function count(browserInstance, selector) {
  return (await browserInstance.$$(selector)).length;
}

async function expectTextContains(browserInstance, selector, snippet) {
  let lastText = "";
  let lastSource = "";
  await browserInstance.waitUntil(async () => {
    const text = await browserInstance.execute((targetSelector) => {
      return document.querySelector(targetSelector)?.textContent ?? "";
    }, selector);
    lastText = text;
    lastSource = await browserInstance.execute(() => window.__TIKZ_EDITOR_APP_TEST_API__.getSource());
    return text.includes(snippet);
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected ${selector} text to include ${snippet}`
  }).catch(error => {
    throw new Error(`${error.message}; lastText=${JSON.stringify(lastText)} lastSource=${JSON.stringify(lastSource)}`, { cause: error });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function unusedLocalPort() {
  const server = net.createServer();
  return await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function isPortOpen(port) {
  return await new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(250);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, "127.0.0.1");
  });
}

function resolveNativeDriver() {
  const envCandidates = [
    process.env.WEBKIT_WEBDRIVER_PATH,
    process.env.NATIVE_WEBDRIVER_PATH
  ].filter(Boolean);
  const pathCandidates = binariesFromPath(process.platform === "win32" ? ["msedgedriver.exe"] : ["WebKitWebDriver"]);
  const fallbackCandidates = process.platform === "win32" ? [] : [
    "/usr/bin/WebKitWebDriver",
    "/usr/libexec/webkit2gtk-4.1/WebKitWebDriver",
    "/usr/libexec/webkit2gtk-4.0/WebKitWebDriver"
  ];

  const candidates = [...envCandidates, ...pathCandidates, ...fallbackCandidates];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function binariesFromPath(names) {
  const rawPath = process.env.PATH ?? "";
  if (!rawPath) {
    return [];
  }
  const entries = rawPath.split(path.delimiter).filter(Boolean);
  const candidates = [];
  for (const entry of entries) {
    for (const name of names) {
      candidates.push(path.join(entry, name));
    }
  }
  return candidates;
}
