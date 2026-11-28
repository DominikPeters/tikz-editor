import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import os from "node:os";
import {
  expectSourceCanvasConsistency,
  gotoApp,
  readSelectedSourceIds,
  readSource,
  resetStorageBeforeNavigation,
  setCanvasTransform,
  setSource,
  waitForHitRegions
} from "./helpers";
import { parseTikz } from "../../../packages/core/src/parser/index";
import type { GroupPlotStatement } from "../../../packages/core/src/ast/types";

// Editing basics of pgfplots group plots (behaviour AD): the group is a container
// of its cells, each cell an axis. Screenshots (deviceScaleFactor 2) go to
// PGFPLOTS_E2E_SCREENSHOTS (or a temp dir).
const screenshotDir = process.env.PGFPLOTS_E2E_SCREENSHOTS ?? path.join(os.tmpdir(), "tikz-editor-groupplot-e2e");

const SOURCE = String.raw`\documentclass{article}
\usepackage{pgfplots}
\usepgfplotslibrary{groupplots}
\pgfplotsset{compat=1.18}
\begin{document}
\begin{tikzpicture}
\begin{groupplot}[group style={group size=2 by 1, horizontal sep=1.5cm}, width=5cm, height=4cm, xmin=0, xmax=3, ymin=0, ymax=3]
\nextgroupplot[title=Left]
\addplot coordinates {(0.5,0.5) (1.5,2.5) (2.5,1)};
\nextgroupplot[title=Right]
\addplot coordinates {(0.5,2) (2.5,0.5)};
\end{groupplot}
\fill (-1,-2) circle (2pt);
\end{tikzpicture}
\end{document}`;

const parsed = parseTikz(SOURCE, { includeContextDefinitions: true, recover: true });
const group = parsed.figure.body.find((statement): statement is GroupPlotStatement & typeof statement => statement.kind === "GroupPlot");
if (!group) throw new Error("no group");
const GROUP = group.id;
const LEFT = group.cells[0]!.id;
const RIGHT = group.cells[1]!.id;

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`) });
}

/** A client point on the box line of a cell: its largest path region, a little way along it. */
async function cellBoxPoint(page: Page, id: string): Promise<{ x: number; y: number }> {
  await expect(page.locator(`[data-hit-region-target-id='${id}']`).first()).toBeAttached();
  return await page.evaluate((target) => {
    let best: SVGGeometryElement | null = null; let area = -1;
    for (const element of Array.from(document.querySelectorAll(`[data-hit-region-target-id='${target}']`))) {
      if (!(element instanceof SVGGeometryElement)) continue;
      const r = element.getBoundingClientRect();
      if (r.width * r.height > area) { area = r.width * r.height; best = element; }
    }
    if (!best?.ownerSVGElement) throw new Error("no box region");
    const sample = best.getPointAtLength(best.getTotalLength() * 0.1);
    const point = best.ownerSVGElement.createSVGPoint();
    point.x = sample.x; point.y = sample.y;
    const screen = point.matrixTransform(best.getScreenCTM() ?? undefined);
    return { x: screen.x, y: screen.y };
  }, id);
}

async function pointOnRegion(page: Page, targetId: string): Promise<{ x: number; y: number }> {
  const region = page.locator(`[data-hit-region-target-id='${targetId}']`).first();
  return await region.evaluate((element) => {
    if (element instanceof SVGGeometryElement && element.ownerSVGElement) {
      const sample = element.getPointAtLength(element.getTotalLength() * 0.25);
      const point = element.ownerSVGElement.createSVGPoint();
      point.x = sample.x; point.y = sample.y;
      const screen = point.matrixTransform(element.getScreenCTM() ?? undefined);
      return { x: screen.x, y: screen.y };
    }
    const r = element.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.keyboard.down("Control");
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Control");
}

function inspector(page: Page) {
  return page.locator("[class*='_panel_']").filter({ has: page.getByText("Horizontal gap", { exact: true }) }).first();
}

test.use({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });

test.beforeEach(async ({ page }) => {
  await resetStorageBeforeNavigation(page);
  await gotoApp(page);
  await setSource(page, SOURCE);
  await waitForHitRegions(page);
  await setCanvasTransform(page, { translateX: 160, translateY: 140, scale: 1.4 });
  await waitForHitRegions(page);
});

test("a click selects the group, the next its cell, the next a plot in it", async ({ page }) => {
  const at = await cellBoxPoint(page, RIGHT);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([GROUP]);
  await expect(page.getByText("Group plot", { exact: true }).first()).toBeVisible();
  await shot(page, "01-group-selected");
  const panel = inspector(page);
  await expect(panel.getByRole("textbox", { name: "Columns", exact: true })).toHaveValue("2");
  await expect(panel.getByRole("textbox", { name: "Horizontal gap", exact: true })).toHaveValue("1.5cm");
  await expect(panel.getByRole("textbox", { name: "Vertical gap", exact: true })).toHaveAttribute("placeholder", "1cm");
  await shot(page, "02-group-inspector");
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([RIGHT]);
  await expect(page.getByText("Axis", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Title", exact: true }).first()).toHaveValue("Right");
  await shot(page, "03-cell-selected");
  const onLine = await pointOnRegion(page, `${RIGHT}:plot:0`);
  await page.mouse.click(onLine.x, onLine.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([`${RIGHT}:plot:0`]);
  await expect(page.getByText("Plot", { exact: true }).first()).toBeVisible();
  await shot(page, "04-plot-in-cell");
  await expectSourceCanvasConsistency(page, { assertNoActiveCanvasDrag: true });
});

test("dragging the group writes the first cell's at; a cell does not move alone", async ({ page }) => {
  const at = await cellBoxPoint(page, LEFT);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([GROUP]);
  await drag(page, at, 56, -28);
  await expectSourceCanvasConsistency(page, { assertNoActiveCanvasDrag: true });
  const moved = await readSource(page);
  // 56 px right, 28 px up at 1.4 px/pt: (40pt, 20pt) on the first cell.
  expect(moved).toMatch(/\\nextgroupplot\[title=Left, at=\{\([\d.]+cm,[\d.]+cm\)\}\]/u);
  expect(moved).toContain("\\nextgroupplot[title=Right]");
  await shot(page, "05-group-moved");
  // Select the right cell and try to drag it: the source does not change.
  const right = await cellBoxPoint(page, RIGHT);
  await page.mouse.click(right.x, right.y);
  await page.mouse.click(right.x, right.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([RIGHT]);
  await drag(page, right, 40, 0);
  await expectSourceCanvasConsistency(page, { assertNoActiveCanvasDrag: true });
  expect(await readSource(page)).toBe(moved);
});

test("the group inspector writes group style keys", async ({ page }) => {
  const at = await cellBoxPoint(page, LEFT);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => readSelectedSourceIds(page)).toEqual([GROUP]);
  const gap = inspector(page).getByRole("textbox", { name: "Vertical gap", exact: true });
  await gap.fill("2cm");
  await gap.press("Enter");
  await expect.poll(() => readSource(page)).toContain("group style={group size=2 by 1, horizontal sep=1.5cm, vertical sep=2cm}");
  await expectSourceCanvasConsistency(page, { assertNoActiveCanvasDrag: true });
});
