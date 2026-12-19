import { execFileSync } from "node:child_process";

// Compare flat fills separately from glyph geometry. A global raster
// threshold could hide a small but completely wrong block background.
export function blockPaintProbes(render, nativeTrace, oracleTrace) {
  const probes = [];
  const glyphs = [...nativeTrace.glyphs, ...oracleTrace.glyphs];
  // Pictures and images in a block paint over its fill: a sample there would
  // measure the drawing (a plot's bars, an image), not the block background.
  const painted = [
    ...(render.layout.embeddedTikz ?? []).map(tikz => tikz.bounds),
    ...nativeTrace.rectangles.filter(rect => rect.role === "image"),
  ];
  for (const block of render.layout.items.filter(item => item.kind === "block" && item.visibility !== "hidden")) {
    // Each nested block has its own probes. Its paint (including rounded
    // transitions and shadows) is not a flat sample of the parent's fill.
    const nestedBlocks = render.layout.items.filter(item => item.kind === "block" && item.id !== block.id && item.visibility !== "hidden" &&
      block.sourceSpan.from <= item.sourceSpan.from && item.sourceSpan.to <= block.sourceSpan.to);
    for (const role of ["block-title", "block-body"]) {
      const paragraph = render.layout.paragraphs.find(p => p.role === role &&
        render.layout.items.some(item => item.paragraphId === p.paragraphId && item.parentId === block.id));
      if (!paragraph || paragraph.bounds.height <= 0) continue;
      const bounds = paragraph.bounds;
      // A diagram's strokes are not in the glyph trace. Prefer exposed
      // background, including a narrower gutter on heavily shrunk slides.
      let point = null;
      search: for (const inset of [8, 4]) {
        for (const fraction of [.5, .25, .75]) {
          const y = bounds.y + bounds.height * fraction;
          for (let x = bounds.x + bounds.width - inset; x >= bounds.x + inset; x -= 4) {
            if (nestedBlocks.some(item => x >= item.bounds.x - 6 && x <= item.bounds.x + item.bounds.width + 6 &&
                y >= item.bounds.y - 6 && y <= item.bounds.y + item.bounds.height + 6) ||
                glyphs.some(g => x >= g.x - 2 && x <= g.x + g.width + 2 &&
                y >= g.y - g.height - 2 && y <= g.y + g.depth + 2)) continue;
            if (painted.some(box => x >= box.x - 4 && x <= box.x + box.width + 4 &&
                y >= box.y - 4 && y <= box.y + box.height + 4)) continue;
            point = { x, y };
            break search;
          }
        }
      }
      if (point) probes.push({ id: `${block.id}:${role}`, ...point });
    }
  }
  return probes;
}

function paintProbes(render, nativeTrace, oracleTrace, additionalProbes, paintImages) {
  const automaticProbes = blockPaintProbes(render, nativeTrace, oracleTrace);
  if (paintImages) for (const graphic of nativeTrace.rectangles.filter(rect => rect.role === "image")) {
    const points = graphic.paintProbes ?? [.25, .75].flatMap(y => [.25, .75].map(x => ({ x: graphic.x + graphic.width * x, y: graphic.y + graphic.height * y })));
    for (const [index, point] of points.entries()) {
      automaticProbes.push({ id: `${graphic.id}:image:${Math.floor(index / 2)}:${index % 2}`, ...point });
    }
  }
  const ids = new Set(automaticProbes.map(probe => probe.id));
  for (const probe of additionalProbes) {
    if (typeof probe.id !== "string" || !probe.id || ids.has(probe.id) || !Number.isFinite(probe.x) || !Number.isFinite(probe.y) ||
        probe.x <= 0 || probe.x >= render.svg.viewBox.width || probe.y <= 0 || probe.y >= render.svg.viewBox.height) {
      throw new Error("Invalid or duplicate explicit paint probe.");
    }
    ids.add(probe.id);
  }
  return [...automaticProbes, ...additionalProbes];
}

function readRgb(path, width, height) {
  const size = width * height * 3;
  const pixels = execFileSync("magick", [path, "-alpha", "off", "-depth", "8", "rgb:-"], { maxBuffer: size + 1 });
  if (pixels.length !== size) throw new Error("Invalid paint mask dimensions.");
  return pixels;
}

// ImageMagick's former 3x3 crop and %[fx:mean.r*255] use six significant
// digits. Clip the sampling window at page boundaries.
export function sampleRgb(pixels, width, height, x, y) {
  const sum = [0, 0, 0];
  let count = 0;
  for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
    for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column++) {
      const offset = (row * width + column) * 3;
      for (let channel = 0; channel < 3; channel++) sum[channel] += pixels[offset + channel];
      count++;
    }
  }
  if (!count) throw new Error("Paint probe falls outside the page.");
  return sum.map(value => Number((value / count).toPrecision(6)));
}

/** Decode each page once for all colour masks and block/image samples.
 * Compact comparisons can defer rasterization until a probe needs it. */
export function measureBeamerPaint(render, nativeTrace, oracleTrace, width, height, options, rasterize) {
  const probes = paintProbes(render, nativeTrace, oracleTrace, options.paintProbes ?? [], options.paintImages);
  const colors = options.paintColors ?? [];
  if (!probes.length && !colors.length) return { paint: { tolerance: 2, samples: [] }, colorMasks: [] };
  const raster = rasterize();
  const nativePixels = raster.nativePixels ?? readRgb(raster.nativePng, width, height);
  const oraclePixels = raster.oraclePixels ?? readRgb(raster.oraclePng, width, height);
  const samples = probes.map(probe => {
    const x = Math.round(probe.x * width / render.svg.viewBox.width);
    const y = Math.round(probe.y * height / render.svg.viewBox.height);
    const native = sampleRgb(nativePixels, width, height, x, y);
    const oracle = sampleRgb(oraclePixels, width, height, x, y);
    return { ...probe, native, oracle, maxChannelDelta: Math.max(...native.map((v, i) => Math.abs(v - oracle[i]))) };
  });
  const colorMasks = colors.map(({ color }) => compareColorPixels(nativePixels, oraclePixels, color, width));
  return { paint: { tolerance: 2, samples }, colorMasks };
}

export function paintContractFailures(paint) {
  return (paint?.samples ?? []).filter(sample => !Number.isFinite(sample.maxChannelDelta) || sample.maxChannelDelta > paint.tolerance)
    .map(sample => `Block paint ${sample.id}: RGB delta ${sample.maxChannelDelta} exceeds ${paint.tolerance}`);
}

/** Compare the complete footprint of a fixture's unique flat TikZ paint.
 * Independent of text tracing and its deliberately untraced PGF regions. */
export function compareColorMasks(nativePng, oraclePng, width, height, colors = []) {
  if (!colors.length) return [];
  const native = readRgb(nativePng, width, height), oracle = readRgb(oraclePng, width, height);
  return colors.map(({ color }) => compareColorPixels(native, oracle, color, width));
}

export function compareColorPixels(native, oracle, color, width) {
  if (!/^#[0-9a-f]{6}$/iu.test(color)) throw new Error("Invalid paint-mask color.");
  if (native.length !== oracle.length || native.length % 3 !== 0) throw new Error("Invalid RGB pixels.");
  const target = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16));
  const matches = (pixels, index) => Math.abs(pixels[index] - target[0]) <= 2 &&
    Math.abs(pixels[index + 1] - target[1]) <= 2 && Math.abs(pixels[index + 2] - target[2]) <= 2;
  const pixelCount = native.length / 3;
  const edgeTolerancePx = width === undefined ? 0 : 1;
  const gridWidth = width ?? pixelCount;
  if (!Number.isSafeInteger(gridWidth) || gridWidth <= 0 || pixelCount % gridWidth !== 0) throw new Error("Invalid mask width.");
  const gridHeight = pixelCount / gridWidth;
  const nativeMask = new Uint8Array(pixelCount), oracleMask = new Uint8Array(pixelCount);
  let nativePixels = 0, oraclePixels = 0, disagreement = 0, interiorDisagreement = 0;
  for (let index = 0; index < pixelCount; index++) {
    nativeMask[index] = Number(matches(native, index * 3));
    oracleMask[index] = Number(matches(oracle, index * 3));
    nativePixels += nativeMask[index];
    oraclePixels += oracleMask[index];
  }
  const coverageChannel = target.indexOf(Math.min(...target));
  const coverageRange = 255 - target[coverageChannel];
  const onWhiteCoverageRamp = (pixels, index) => {
    if (coverageRange === 0) return false;
    const coverage = (255 - pixels[index * 3 + coverageChannel]) / coverageRange;
    return coverage >= 0 && coverage <= 1 && target.every((channel, offset) =>
      Math.abs(pixels[index * 3 + offset] - (255 - coverage * (255 - channel))) <= 2);
  };
  const nearBoundary = (mask, pixels, index) => {
    const x = index % gridWidth, y = Math.floor(index / gridWidth);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      const outside = nx < 0 || nx >= gridWidth || ny < 0 || ny >= gridHeight;
      const neighborIndex = ny * gridWidth + nx;
      const neighbor = outside ? 0 : mask[neighborIndex];
      if (neighbor !== mask[index]) return true;
      // A thin glyph/stroke may have no fully opaque sample on one side.
      // Its changing target-to-white coverage still marks an edge inside
      // the same 1px band. Constant missing paint and other ink colors do not.
      if (!outside && onWhiteCoverageRamp(pixels, index) && onWhiteCoverageRamp(pixels, neighborIndex) &&
          target.some((_, channel) => pixels[index * 3 + channel] !== pixels[neighborIndex * 3 + channel])) return true;
    }
    return false;
  };
  for (let index = 0; index < pixelCount; index++) {
    if (nativeMask[index] === oracleMask[index]) continue;
    disagreement++;
    // Poppler hints text and rounds fill edges differently from librsvg.
    // Ignore only disagreements in BOTH masks' one-pixel boundary bands.
    // A new hole or missing shape inside otherwise matching paint still fails.
    if (!edgeTolerancePx || !nearBoundary(nativeMask, native, index) || !nearBoundary(oracleMask, oracle, index)) interiorDisagreement++;
  }
  return { color, nativePixels, oraclePixels, disagreement, relativeDifference: disagreement / Math.max(nativePixels, oraclePixels, 1), edgeTolerancePx,
    boundaryMethod: "binary-and-white-coverage", interiorDisagreement };
}
