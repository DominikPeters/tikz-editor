import { expect, test, type Page } from "@playwright/test";
import { clickHitRegionByTargetId, gotoApp, interactionLayer, readSource, resetStorageBeforeNavigation, setSource, waitForHitRegions } from "./helpers";

function canvasPoint(page: Page, x: number, y: number) {
  return interactionLayer(page).evaluate((element, p) => {
    if (!(element instanceof SVGSVGElement)) throw new Error("Missing interaction SVG");
    const matrix = element.getScreenCTM();
    if (!matrix) throw new Error("Missing canvas transform");
    const view = element.viewBox.baseVal;
    const client = new DOMPoint(p.x * 28.4527559055, 2 * view.y + view.height - p.y * 28.4527559055).matrixTransform(matrix);
    return { x: client.x, y: client.y };
  }, { x, y });
}

test("shows, selects and moves a free anchor", async ({ page }) => {
  await resetStorageBeforeNavigation(page);
  await gotoApp(page);
  await setSource(page, String.raw`\begin{tikzpicture}
\path[use as bounding box] (-1,-2) rectangle (6,2);
\draw[fill=gray!30] (2,-0.6) rectangle (3,0.6);
\end{tikzpicture}`);
  await waitForHitRegions(page);
  await page.getByRole("button", { name: "Free Anchor", exact: true }).click();
  const anchor = await canvasPoint(page, 0, 0);
  await page.mouse.click(anchor.x, anchor.y);
  await expect.poll(() => readSource(page)).toMatch(/\\coordinate \(anchor1\) at \(/u);
  const marker = page.getByTestId("free-anchor-marker");
  await expect(marker).toBeVisible();
  await expect(page.getByRole("button", { name: "Orthogonal Arrow", exact: true })).toHaveCount(0);
  await expect(marker).toHaveAttribute("aria-label", /anchor1/);
  await marker.click();
  await expect(marker).toHaveAttribute("aria-pressed", "true");
  const beforeMove = await readSource(page);
  const markerBox = await marker.boundingBox();
  if (!markerBox) throw new Error("Missing free-anchor marker");
  await page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
  await page.mouse.down();
  const x = markerBox.x + markerBox.width / 2;
  const y = markerBox.y + markerBox.height / 2;
  const markerCenterY = async () => {
    const box = await marker.boundingBox();
    return box ? box.y + box.height / 2 : Number.NaN;
  };
  await page.mouse.move(x, y - 20, { steps: 4 });
  await expect.poll(async () => Math.abs(await markerCenterY() - (y - 20))).toBeLessThan(2);
  await page.mouse.move(x, y - 35, { steps: 3 });
  await expect.poll(async () => Math.abs(await markerCenterY() - (y - 35))).toBeLessThan(2);
  await page.mouse.up();
  await expect.poll(() => readSource(page)).not.toBe(beforeMove);
});


test("binds and creates child nodes from the right sidebar", async ({ page }) => {
  await resetStorageBeforeNavigation(page);
  await gotoApp(page);
  await setSource(page, String.raw`\begin{tikzpicture}
\node[draw] (parent) at (0,0) {Parent};
\node[draw] (child) at (3,0) {Child};
\end{tikzpicture}`);
  await clickHitRegionByTargetId(page, "path:0", { button: "right" });
  await page.getByTestId("canvas-context-cmd-node.add-relative-child").click();
  const sidebar = page.getByTestId("relative-child-panel");
  await expect(sidebar).toBeVisible();
  await sidebar.getByLabel("Child node").selectOption("path:1");
  await expect(page.getByTestId("relative-child-highlight")).toBeVisible();
  await sidebar.getByLabel("Parent anchor").selectOption("west");
  await sidebar.getByLabel("X offset (pt)").fill("-12");
  await sidebar.getByLabel("Y offset (pt)").fill("5");
  await sidebar.getByRole("button", { name: "Bind child" }).click();
  await expect.poll(() => readSource(page)).toContain("$(parent.west)+(-12pt,5pt)$");
  await sidebar.getByLabel("Child node").selectOption("");
  await sidebar.getByLabel("Node text").fill("New child");
  await sidebar.getByLabel("Parent anchor").selectOption("north");
  await sidebar.getByRole("button", { name: "Add child" }).click();
  await expect.poll(() => readSource(page)).toContain("at ($(parent.north)+(-12pt,5pt)$) {New child}");
});
