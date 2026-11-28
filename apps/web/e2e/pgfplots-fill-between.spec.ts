import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import os from "node:os";
import {
  expectSourceCanvasConsistency,
  focusCanvas,
  gotoApp,
  readSelectedSourceIds,
  readSource,
  resetStorageBeforeNavigation,
  setCanvasTransform,
  setSource,
  waitForHitRegions
} from "./helpers";
import { parseTikz } from "../../../packages/core/src/parser/index";
import { evaluateTikzFigure } from "../../../packages/core/src/semantic/evaluate";
import { readChartTypeConversions } from "../../../packages/core/src/edit/pgfplots/chart-type";

// Editing basics of a fill between plot (behaviour AE): selected by a click on
// its region, listed in the Objects panel, colour in the plot inspector with a
// fixed Type, deleted with the plot whose name it uses (one undo step), and
// the chart-type switch refuses the named plot. Screenshots go to
// FILL_BETWEEN_SHOTS (or a temp dir).
const shotDir = process.env.FILL_BETWEEN_SHOTS ?? path.join(os.tmpdir(), "tikz-editor-fill-between");
// The library line and `\\pgfplotsset` are statements 0 and 1.
const AXIS = "axis:2";
const FILL = `${AXIS}:plot:2`;
const SOURCE = String.raw`\documentclass{article}
\usepackage{pgfplots}
\usepgfplotslibrary{fillbetween}
\pgfplotsset{compat=1.18}
\begin{document}
\begin{tikzpicture}
\begin{axis}[xmin=0, xmax=4, ymin=-1, ymax=4, legend pos=north west]
\addplot[blue, name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};
\addlegendentry{upper}
\addplot[red, name path=B] coordinates {(0,0) (1,0.5) (2,0) (3,1) (4,0.5)};
\addlegendentry{lower}
\addplot[orange] fill between[of=A and B];
\addlegendentry{between}
\end{axis}
\end{tikzpicture}
\end{document}`;

type TestApi = { __TIKZ_EDITOR_APP_TEST_API__: { selectSourceIds: (ids: string[]) => void } };

test.use({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: Number(process.env.FILL_BETWEEN_SCALE ?? "2") });

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
}

async function settled(page: Page): Promise<void> {
  await expectSourceCanvasConsistency(page, { assertNoActiveCanvasDrag: true });
}

async function select(page: Page, id: string): Promise<void> {
  await page.evaluate((sourceId) => (window as unknown as TestApi).__TIKZ_EDITOR_APP_TEST_API__.selectSourceIds([sourceId]), id);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([id]);
}

/** The reason core gives for a refused plot type (so the test does not repeat its wording). */
function refusal(source: string, elementId: string): string {
  const parsed = parseTikz(source, { includeContextDefinitions: true });
  const list = readChartTypeConversions(source, elementId, evaluateTikzFigure(parsed.figure, source).scene.elements);
  const option = (list?.options ?? []).find((candidate) => !candidate.available && !candidate.current);
  if (!option || option.available || option.current) throw new Error(`no refusal for ${elementId}`);
  return option.reason;
}

function inspector(page: Page) {
  return page.locator("[class*='_panel_']").filter({ has: page.getByText("Legend entry", { exact: true }) }).first();
}

test.beforeEach(async ({ page }) => {
  await resetStorageBeforeNavigation(page);
  await gotoApp(page);
  await setSource(page, SOURCE);
  await waitForHitRegions(page);
  await setCanvasTransform(page, { translateX: 200, translateY: 120, scale: 1.5 });
  await waitForHitRegions(page);
});

test("a click on the filled region selects the axis, a second one the fill between plot", async ({ page }) => {
  // A point inside the region (the fill's region box, 60% across and 45% down: between the two plots).
  const region = page.locator(`[data-hit-region-target-id='${FILL}']`).first();
  await expect(region).toBeAttached();
  const box = await region.boundingBox();
  if (!box) throw new Error("no region");
  const at = { x: box.x + box.width * 0.6, y: box.y + box.height * 0.45 };
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([AXIS]);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([FILL]);
  await shot(page, "fill-selected");
});

test("Objects panel lists the fill as Fill between A and B", async ({ page }) => {
  await page.getByText("Objects", { exact: true }).first().click();
  const row = page.getByRole("button", { name: "Fill between A and B — between", exact: true });
  await expect(row).toBeVisible();
  await row.click();
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([FILL]);
  await shot(page, "objects-panel-fill");
});

test("plot inspector: no Type field, colour writes `color`, one undo step", async ({ page }) => {
  await select(page, FILL);
  const panel = inspector(page);
  // A fill between plot has no type: no Type field (and no refusal note).
  await expect(panel.locator("button[aria-label='Color']").first()).toBeVisible();
  await expect(panel.getByRole("button", { name: "Type", exact: true })).toHaveCount(0);
  await expect(panel.getByText(refusal(SOURCE, FILL), { exact: true })).toHaveCount(0);
  for (const gone of ["Type", "Mark", "Line width", "Dash style"]) await expect(panel.getByText(gone, { exact: true })).toHaveCount(0);
  await shot(page, "fill-inspector");
  await panel.locator("button[aria-label='Color']").first().click();
  await page.getByRole("button", { name: "Color blue" }).click();
  await expect.poll(() => readSource(page)).toBe(SOURCE.replace("\\addplot[orange] fill between", "\\addplot[orange, color=blue] fill between"));
  await settled(page);
  await shot(page, "fill-blue");
  await focusCanvas(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(SOURCE);
  await settled(page);
});

test("deleting a named plot deletes the fill that uses it, in one undo step", async ({ page }) => {
  await select(page, `${AXIS}:plot:0`);
  // Delete from the plot's context menu (as the chart UI does).
  const line = page.locator(`[data-hit-region-target-id='${AXIS}:plot:0']`).first();
  const point = await line.evaluate((element) => {
    if (!(element instanceof SVGGeometryElement) || !element.ownerSVGElement) throw new Error("not a path");
    const sample = element.getPointAtLength(element.getTotalLength() * 0.3);
    const svgPoint = element.ownerSVGElement.createSVGPoint();
    svgPoint.x = sample.x; svgPoint.y = sample.y;
    const screen = svgPoint.matrixTransform(element.getScreenCTM() ?? undefined);
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(point.x, point.y, { button: "right" });
  await expect(page.getByTestId("canvas-context-menu")).toBeVisible();
  await page.getByTestId("canvas-context-cmd-edit.delete").click();
  const expected = SOURCE
    .replace("\\addplot[blue, name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};\n\\addlegendentry{upper}\n", "")
    .replace("\\addplot[orange] fill between[of=A and B];\n\\addlegendentry{between}\n", "");
  await expect.poll(() => readSource(page)).toBe(expected);
  await settled(page);
  await shot(page, "named-plot-deleted");
  await focusCanvas(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(SOURCE);
  await settled(page);
});

test("the plot Type of a named plot is refused with its reason", async ({ page }) => {
  await select(page, `${AXIS}:plot:0`);
  const panel = inspector(page);
  // Every type is refused, so the field is disabled and shows the reason.
  await expect(panel.getByRole("button", { name: "Type", exact: true })).toBeDisabled();
  await expect(panel.getByText(refusal(SOURCE, `${AXIS}:plot:0`), { exact: true })).toBeVisible();
  await shot(page, "named-plot-type-refused");
});
