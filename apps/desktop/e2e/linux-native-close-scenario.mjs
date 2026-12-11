import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const nativeUi = fileURLToPath(new URL("./linux-native-ui.py", import.meta.url));
const tabs = "[data-testid^='tab-switch-']";
const activeTab = "[role='tab'][aria-selected='true']";

export async function scenarioLinuxNativeClose(browser, appPath) {
  const newTab = await browser.$("[data-testid='tab-new']");
  await newTab.waitForDisplayed();
  await expectTabCount(browser, 1);
  const { stdout } = await runNativeUi("pid", appPath);
  const pid = Number(stdout.trim());
  assert.ok(Number.isSafeInteger(pid) && pid > 0, `Invalid editor PID: ${stdout}`);

  await newTab.click();
  await expectTabCount(browser, 2);
  await editSource(browser);
  await clickTabClose(browser);
  await runNativeUi("choose", appPath, "Cancel");
  await expectTabCount(browser, 2);
  await browser.$(`${activeTab} [aria-label='Unsaved changes']`).waitForExist();

  await clickTabClose(browser);
  await runNativeUi("choose", appPath, "Don’t Save");
  await expectTabCount(browser, 1);

  await editSource(browser);
  await runNativeUi("quit", appPath);
  await runNativeUi("choose", appPath, "Don’t Save");
  await expectProcessExit(pid);
}

async function clickTabClose(browser) {
  await browser.$(activeTab).moveTo();
  await browser.$(`${activeTab} [data-testid^='tab-close-']`).click();
}

async function editSource(browser) {
  await browser.$(".cm-content[contenteditable='true']").click();
  await browser.keys(" ");
  await browser.$(`${activeTab} [aria-label='Unsaved changes']`).waitForExist();
}

async function expectTabCount(browser, expected) {
  let observed;
  await browser.waitUntil(async () => {
    observed = (await browser.$$(tabs)).length;
    return observed === expected;
  }, {
    timeout: 10_000,
    timeoutMsg: `Expected ${expected} open document tabs`
  }).catch(error => {
    throw new Error(`Expected ${expected} open document tabs, found ${observed}`, { cause: error });
  });
}

async function runNativeUi(action, ...args) {
  try {
    return await run("/usr/bin/python3", [nativeUi, action, ...args], { timeout: 35_000 });
  } catch (error) {
    throw new Error(`Native Linux UI action "${action}" failed: ${error.stderr || error.message}`, { cause: error });
  }
}

async function expectProcessExit(pid) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const status = await readFile(`/proc/${pid}/stat`, "utf8");
      // An exited child can remain a zombie until WebKitWebDriver reaps it.
      if (status.slice(status.lastIndexOf(")") + 2).startsWith("Z ")) return;
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    await delay(100);
  }
  assert.fail(`TikZ Editor process ${pid} stayed alive after File → Quit and Don’t Save`);
}
