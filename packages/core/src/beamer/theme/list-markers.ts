import { requireArrayValue } from "../../utils/collections.js";
import { formatSvgNumber as fmt } from "../../svg/format.js";
import { texLength } from "../../text/tex/coordinates.js";
import { resolveComputerModernMathOpticalFont } from "../../text/tex/math/font-profile.js";
import type { TexListMarkerProfile } from "../../text/tex/layout-options.js";
import type { ResolvedTexFont } from "../../text/tex/index.js";
import type { SimpleTexListKind } from "../../text/tex/ir.js";
import { createBeamerTexTextFontProfile } from "./font.js";
import type {
  BeamerThemeTemplateRef,
  ResolvedBeamerTheme,
} from "./types.js";
import { resolveBeamerThemeColor } from "./resolve.js";
import { beamerFontSizeProfile, beamerNamedFontSize } from "./font-sizes.js";

const WHITE = "#ffffff";
const BLACK = "#000000";

/** beamerbaselocalstructure.sty's makelabel selects the current list-depth role. */
export function resolveBeamerListLabelColor(theme: ResolvedBeamerTheme, kind: SimpleTexListKind, _labelDepth: number, listDepth: number): string | undefined {
  const prefix = ["", "sub", "subsub"][Math.max(0, Math.min(listDepth - 1, 2))];
  const role = kind === "bibliography" ? "bibliography item" : kind === "description" ? "description item" : `${kind} ${prefix}item`;
  return resolveBeamerThemeColor(theme, role).fg;
}

/**
 * Resolve the active inner-theme item templates into measured marker boxes.
 *
 * The returned SVG uses the text engine's 1000-units-per-em convention, so
 * marker painting, VList box geometry, and editor hit geometry share one box.
 */
export function resolveBeamerItemizeMarkers(
  theme: ResolvedBeamerTheme,
  ambientSizePt = theme.fonts["normal-text"].sizePt
): readonly TexListMarkerProfile[] {
  const font = { ...theme.fonts["normal-text"], sizePt: ambientSizePt };
  const fontProfile = createBeamerTexTextFontProfile(font);
  const resolvedFont = fontProfile.resolveTextFont(
    fontProfile.defaultFontState,
    texLength(font.sizePt),
    fontProfile.metricProvider
  );
  const xHeightEm = resolvedFont.data.fontdimen.xheight;
  // beamerposter loads type1cm, which replaces umsa.fd's optical size ranges.
  const markerFont = (size: number) => fontProfile.metricProvider.resolveFont({
    fontId: resolveComputerModernMathOpticalFont("amsSymbolsA", texLength(size), true, font.computerModernSizes),
    atPt: texLength(size),
  });
  const triangleFont = markerFont(font.sizePt);
  const circleFont = fontProfile.metricProvider.resolveFont({
    // beamerbaseauxtemplates.sty paints the circle template as
    // `\donotcoloroutermaths$\bullet$` in the normal math-symbol face.
    fontId: "cmsy10",
    atPt: texLength(font.sizePt),
  });
  const tiny = beamerNamedFontSize(beamerFontSizeProfile(theme), "tiny");
  const tinySymbolFont = markerFont(tiny.sizePt);
  const canvas =
    resolveBeamerThemeColor(theme, "normal text").bg ?? WHITE;

  return theme.templates.bullets.map((template, index) => {
    const family = template.id.split("/").at(-1);
    const projectedRole = requireArrayValue(["item projected", "subitem projected", "subsubitem projected"], index);
    const structure = (family === "ball" ? resolveBeamerThemeColor(theme, projectedRole).bg : undefined) ??
      resolveBeamerListLabelColor(theme, "itemize", index + 1, index + 1) ??
      resolveBeamerThemeColor(theme, "normal text").fg ?? BLACK;
    // The sphere helper selects \normalsize, and the deeper square
    // templates select \small independently of the list body's size.
    const markerSizePt = family === "ball"
      ? beamerNamedFontSize(beamerFontSizeProfile(theme), "normalsize").sizePt
      : family === "square" && index > 0 ? 10 : font.sizePt;
    const markerXHeightEm = markerSizePt === font.sizePt ? xHeightEm : fontProfile.resolveTextFont(
      fontProfile.defaultFontState, texLength(markerSizePt), fontProfile.metricProvider
    ).data.fontdimen.xheight;
    const templateMarker = markerForTemplate({
      template,
      depth: index + 1,
      fontSizePt: markerSizePt,
      xHeightEm: markerXHeightEm,
      triangleFont,
      circleFont,
      tinySymbolFont,
      structure,
      canvas,
    });
    const scale = markerSizePt / font.sizePt;
    const marker = scale === 1 ? templateMarker : {
      ...templateMarker,
      widthEm: templateMarker.widthEm * scale,
      heightEm: templateMarker.heightEm * scale,
      depthEm: templateMarker.depthEm * scale,
    };
    return theme.templates.block.id === "beamer/block/inmargin"
      ? {
          ...marker,
          rightEdgeOffsetEm:
            -(index === 0 ? 1.5 : index === 1 ? 1.125 : 0.75) *
            xHeightEm,
        }
      : marker;
  });
}

export function resolveBeamerEnumerateMarker(
  theme: ResolvedBeamerTheme,
  itemIndex: number,
  labelDepth: number,
  ambientSizePt?: number
): TexListMarkerProfile | undefined {
  const template = theme.templates.enumerations[
    Math.max(0, Math.min(labelDepth - 1, theme.templates.enumerations.length - 1))
  ];
  const family = template?.id.split("/").at(-1);
  if (family !== "ball" && family !== "square" && family !== "circle") {
    return undefined;
  }
  const bodyFont = theme.fonts["normal-text"];
  const projectedRole = requireArrayValue(["item projected", "subitem projected", "subsubitem projected"], Math.max(0, Math.min(labelDepth - 1, 2)));
  const fontProfile = createBeamerTexTextFontProfile(bodyFont);
  const resolvedBodyFont = fontProfile.resolveTextFont(
    fontProfile.defaultFontState,
    texLength(ambientSizePt ?? bodyFont.sizePt),
    fontProfile.metricProvider
  );
  const projectedSize = beamerNamedFontSize(beamerFontSizeProfile(theme), family === "ball" ? "tiny" : "scriptsize");
  const projectedFont = fontProfile.resolveTextFont(fontProfile.defaultFontState,
    texLength(projectedSize.sizePt), fontProfile.metricProvider);
  const text = String(itemIndex);
  const projectedRun = fontProfile.metricProvider.shapeText(text, projectedFont);
  const textWidthEm = Number(projectedRun.width) / bodyFont.sizePt;
  const projectedGlyphs = projectedRun.items.filter((item) =>
    item.kind === "glyph"
  );
  const projectedHeight = Math.max(
    0,
    ...projectedGlyphs.map((glyph) => Number(glyph.height))
  );
  const projectedDepth = Math.max(
    0,
    ...projectedGlyphs.map((glyph) => Number(glyph.depth))
  );
  const projectedCenterPt =
    (projectedHeight - projectedDepth) / 2;
  const xHeightEm = resolvedBodyFont.data.fontdimen.xheight * (ambientSizePt ?? bodyFont.sizePt) / bodyFont.sizePt;
  const normalSize = beamerNamedFontSize(beamerFontSizeProfile(theme), "normalsize").sizePt;
  const normalFont = fontProfile.resolveTextFont(fontProfile.defaultFontState, texLength(normalSize), fontProfile.metricProvider);
  const shadingXHeightEm = normalFont.data.fontdimen.xheight * normalSize / bodyFont.sizePt;
  if (family === "circle") {
    const projectedXHeightPt =
      projectedFont.data.fontdimen.xheight * Number(projectedFont.atPt);
    const pictureWidthPt = 2 * projectedXHeightPt;
    const pictureHeightPt = 2 * projectedXHeightPt;
    const centerXPt = projectedXHeightPt;
    const centerAboveBaselinePt = 0.75 * projectedXHeightPt;
    const radiusPt = 1.2 * projectedXHeightPt;
    const background =
      resolveBeamerThemeColor(theme, projectedRole).bg ??
      resolveBeamerThemeColor(theme, "item").fg ??
      resolveBeamerThemeColor(theme, "structure").fg ??
      "#3333b3";
    const foreground =
      resolveBeamerThemeColor(theme, projectedRole).fg ?? WHITE;
    const widthEm = pictureWidthPt / bodyFont.sizePt;
    const heightEm = pictureHeightPt / bodyFont.sizePt;
    return withInMarginEnumerateOffset(theme, xHeightEm, {
      widthEm,
      heightEm,
      depthEm: 0,
      traceAsGlyph: true,
      projectedText: {
        text,
        fontId: projectedFont.id,
        fontSizePt: Number(projectedFont.atPt),
        color: foreground,
        xEm: (centerXPt - Number(projectedRun.width) / 2) / bodyFont.sizePt,
        baselineOffsetEm: 0,
      },
      svgBody:
        `<circle data-beamer-list-marker="enumerate-circle" ` +
        `cx="${fmt(centerXPt * 100)}" ` +
        `cy="${fmt(-centerAboveBaselinePt * 100)}" ` +
        `r="${fmt(radiusPt * 100)}" fill="${background}"/>`,
    });
  }
  if (family === "square") {
    const projectedXHeightPt =
      projectedFont.data.fontdimen.xheight * Number(projectedFont.atPt);
    const boxWidthPt = 2.25 * projectedXHeightPt;
    const boxHeightPt = 1.85 * projectedXHeightPt;
    const boxDepthPt = 0.4 * projectedXHeightPt;
    const background =
      resolveBeamerThemeColor(theme, projectedRole).bg ??
      resolveBeamerThemeColor(theme, "item").fg ??
      resolveBeamerThemeColor(theme, "structure").fg ??
      "#3333b3";
    const foreground =
      resolveBeamerThemeColor(theme, projectedRole).fg ?? WHITE;
    const widthEm = boxWidthPt / bodyFont.sizePt;
    const heightEm = boxHeightPt / bodyFont.sizePt;
    const depthEm = boxDepthPt / bodyFont.sizePt;
    return withInMarginEnumerateOffset(theme, xHeightEm, {
      widthEm,
      heightEm,
      depthEm,
      paintBoundsEm: {
        x: 0,
        y: 0,
        width: widthEm,
        height: heightEm + depthEm,
      },
      projectedText: {
        text,
        fontId: projectedFont.id,
        fontSizePt: Number(projectedFont.atPt),
        color: foreground,
        xEm: (widthEm - textWidthEm) / 2,
        baselineOffsetEm: 0,
      },
      svgBody:
        `<rect data-beamer-list-marker="enumerate-square" x="0" ` +
        `y="${fmt(-boxHeightPt * 100)}" ` +
        `width="${fmt(boxWidthPt * 100)}" ` +
        `height="${fmt((boxHeightPt + boxDepthPt) * 100)}" ` +
        `fill="${background}"/>`,
    });
  }
  const boxWidthEm = 2 * xHeightEm;
  const sphereSizeEm = 1.06 * shadingXHeightEm;
  const sphereScale = labelDepth === 1 ? 1.75 : 1.4;
  const bottomEx = labelDepth === 1 ? .65 : .55;
  const textRaisePt = labelDepth === 1 ? .5 : 0;
  // beamerbaseauxtemplates.sty's projected-ball pgfpicture spans
  // (-1ex,-.65ex)..(1ex,1ex) at level one and uses -.55ex below
  // deeper labels. The shading scales by 1.75 / 1.4 independently of that
  // logical box; only the first-level projected number is raised by .5pt.
  const paintXEm = (boxWidthEm - sphereScale * sphereSizeEm) / 2;
  const paintTopFromBaselineEm = -bottomEx * xHeightEm - sphereScale * .53 * shadingXHeightEm;
  const paintYEm = (1 + bottomEx) * xHeightEm + paintTopFromBaselineEm;
  const background =
    resolveBeamerThemeColor(theme, projectedRole).bg ??
    resolveBeamerThemeColor(theme, "item").fg ??
    resolveBeamerThemeColor(theme, "structure").fg ??
    "#3333b3";
  const foreground =
    resolveBeamerThemeColor(theme, projectedRole).fg ?? WHITE;
  const canvas =
    resolveBeamerThemeColor(theme, "normal text").bg ?? WHITE;
  const size = sphereSizeEm * bodyFont.sizePt * 100;
  // The picture's logical box and its scaled shading have distinct bounds.
  // Shipout tracing includes the PDF matrix around the shading rule.
  const visualSize = sphereScale * size;
  const visualX =
    (boxWidthEm * bodyFont.sizePt * 100 - visualSize) / 2;
  const visualTop =
    paintTopFromBaselineEm * bodyFont.sizePt * 100;

  return withInMarginEnumerateOffset(theme, xHeightEm, {
    widthEm: boxWidthEm,
    heightEm: (1 + bottomEx) * xHeightEm,
    depthEm: 0,
    paintBoundsEm: {
      x: paintXEm,
      y: paintYEm,
      width: sphereScale * sphereSizeEm,
      height: sphereScale * sphereSizeEm,
    },
    projectedText: {
      text,
      fontId: projectedFont.id,
      fontSizePt: Number(projectedFont.atPt),
      color: foreground,
      xEm: (boxWidthEm - textWidthEm) / 2,
      baselineOffsetEm:
        (-bottomEx * xHeightEm * bodyFont.sizePt - textRaisePt + projectedCenterPt) /
        bodyFont.sizePt,
    },
    svgBody: sphereSvgBody({
      id: `beamer-enumerate-ball-${labelDepth}-${itemIndex}-${sanitizeId(background)}`,
      size: visualSize,
      x: visualX,
      top: visualTop,
      structure: background,
      canvas,
      markerKind: "enumerate-ball",
    }),
  });
}

function withInMarginEnumerateOffset(
  theme: ResolvedBeamerTheme,
  xHeightEm: number,
  marker: TexListMarkerProfile
): TexListMarkerProfile {
  return theme.templates.block.id === "beamer/block/inmargin"
    ? { ...marker, rightEdgeOffsetEm: -1.5 * xHeightEm }
    : marker;
}

function markerForTemplate(params: {
  template: BeamerThemeTemplateRef;
  depth: number;
  fontSizePt: number;
  xHeightEm: number;
  triangleFont: ResolvedTexFont;
  circleFont: ResolvedTexFont;
  tinySymbolFont: ResolvedTexFont;
  structure: string;
  canvas: string;
}): TexListMarkerProfile {
  const family = params.template.id.split("/").at(-1);
  if (family === "ball") {
    return ballMarker(params);
  }
  if (family === "square") {
    return squareMarker(params);
  }
  if (family === "circle") {
    return circleGlyphMarker(params);
  }
  if (family === "tiny-triangle") {
    return tinyAmsMarker(params, 0x49, "tiny-triangle");
  }
  if (family === "tiny-star") {
    return tinyAmsMarker(params, 0x46, "tiny-star");
  }
  if (family === "metropolis") {
    return circleGlyphMarker({ ...params, unraised: true });
  }
  if (family === "moloch") {
    return circleGlyphMarker({ ...params, unraised: true, code: params.depth === 2 ? 14 : 15 });
  }
  return triangleMarker(params);
}

function tinyAmsMarker(
  params: {
    fontSizePt: number;
    tinySymbolFont: ResolvedTexFont;
    structure: string;
  },
  code: number,
  markerKind: string
): TexListMarkerProfile {
  const metric = params.tinySymbolFont.data.chars[String(code)];
  if (metric?.width == null || metric.height == null) {
    throw new Error(`The msam7 marker metric ${code} is unavailable.`);
  }
  const scale = Number(params.tinySymbolFont.atPt) / params.fontSizePt;
  const raiseEm = 1.5 / params.fontSizePt;
  return {
    widthEm: metric.width * scale,
    heightEm: metric.height * scale + raiseEm,
    depthEm: (metric.depth ?? 0) * scale - raiseEm,
    glyph: {
      text: String.fromCodePoint(code),
      code,
      fontId: params.tinySymbolFont.id,
      fontSizePt: Number(params.tinySymbolFont.atPt),
      color: params.structure,
      baselineOffsetEm: -raiseEm,
    },
    svgBody: `<g data-beamer-list-marker="${markerKind}"/>`,
  };
}

function ballMarker(params: {
  depth: number;
  fontSizePt: number;
  xHeightEm: number;
  structure: string;
  canvas: string;
}): TexListMarkerProfile {
  // beamerbaseauxtemplates.sty declares bigsphere as 1.06ex square and
  // smallsphere as 0.854ex square. All sphere templates restore \normalsize
  // and raise the painted shading by 0.2pt.
  const diameterEm =
    (params.depth === 1 ? 1.06 : 0.854) * params.xHeightEm;
  const raiseEm = 0.2 / params.fontSizePt;
  const size = diameterEm * params.fontSizePt * 100;
  const raise = 0.2 * 100;
  const id = `beamer-ball-${params.depth}-${sanitizeId(params.structure)}`;

  return {
    widthEm: diameterEm,
    heightEm: diameterEm + raiseEm,
    depthEm: -raiseEm,
    svgBody: sphereSvgBody({
      id,
      size,
      x: 0,
      top: -(raise + size),
      structure: params.structure,
      canvas: params.canvas,
      markerKind: "ball",
    }),
  };
}

function sphereSvgBody(params: {
  id: string;
  size: number;
  x: number;
  top: number;
  structure: string;
  canvas: string;
  markerKind: string;
}): string {
  const pale = mixHex(params.structure, WHITE, 0.15);
  const light = mixHex(params.structure, WHITE, 0.75);
  const dark = mixHex(params.structure, BLACK, 0.7);
  const darker = mixHex(params.structure, BLACK, 0.5);
  const centerX = params.x + params.size / 2;
  const centerY = params.top + params.size / 2;
  return (
    `<g data-beamer-list-marker="${params.markerKind}">` +
    `<defs><radialGradient id="${params.id}" gradientUnits="userSpaceOnUse" ` +
    `cx="${fmt(params.x + params.size * 0.326)}" ` +
    `cy="${fmt(params.top + params.size * 0.287)}" ` +
    `r="${fmt(params.size * 0.72)}">` +
    `<stop offset="0" stop-color="${pale}"/>` +
    `<stop offset="0.31" stop-color="${light}"/>` +
    `<stop offset="0.62" stop-color="${dark}"/>` +
    `<stop offset="0.85" stop-color="${darker}"/>` +
    `<stop offset="1" stop-color="${params.canvas}"/>` +
    `</radialGradient></defs>` +
    `<circle cx="${fmt(centerX)}" cy="${fmt(centerY)}" ` +
    `r="${fmt(params.size / 2)}" fill="url(#${params.id})"/>` +
    `</g>`
  );
}

/** PGF's toc/bigsphere use an offset inner focal point and a centered
 * outer circle; preserve both centers instead of approximating the light. */
export function beamerContentsSphere(params: { id: string; x: number; y: number; size: number; background: string; canvas: string; section: boolean }): string {
  const { id, x, y, size, background, canvas, section } = params;
  const ex = size / (section ? 2.6 : 1.06);
  const radius = size / 2;
  const colors = section
    ? [mixHex(background, WHITE, .35), mixHex(background, WHITE, .75), mixHex(mixHex(background, BLACK, .7), canvas, .9), mixHex(mixHex(background, BLACK, .5), canvas, .9), canvas]
    : [mixHex(background, WHITE, .15), mixHex(background, WHITE, .75), mixHex(background, BLACK, .7), mixHex(background, BLACK, .5), canvas];
  const radii = section ? [0, .44 / 1.3, .88 / 1.3, 1.2 / 1.3, 1] : [0, .1643835 / .53, .3287671 / .53, .4520547 / .53, 1];
  return `<defs><radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(radius)}" fx="${fmt(x - (section ? .5 : .1849315) * ex)}" fy="${fmt(y - (section ? .6 : .2260273) * ex)}">` +
    colors.map((color, i) => `<stop offset="${fmt(requireArrayValue(radii, i))}" stop-color="${color}"/>`).join("") +
    `</radialGradient></defs><rect x="${fmt(x - radius)}" y="${fmt(y - radius)}" width="${fmt(size)}" height="${fmt(size)}" fill="url(#${id})"/>`;
}

function triangleMarker(params: {
  depth: number;
  fontSizePt: number;
  triangleFont: ResolvedTexFont;
  structure: string;
}): TexListMarkerProfile {
  // beamerinnerthemedefault.sty:
  // \raise1.25pt\hbox{$\blacktriangleright$}, with 1.5pt at deeper levels.
  const metric = params.triangleFont.data.chars["73"];
  const widthEm = metric?.width;
  const heightEm = metric?.height;
  if (widthEm == null || heightEm == null) {
    throw new Error("The msam10 blacktriangleright metric is unavailable.");
  }
  const depthEm = metric?.depth ?? 0;
  const raiseEm = (params.depth === 1 ? 1.25 : 1.5) / params.fontSizePt;
  return {
    widthEm,
    heightEm: heightEm + raiseEm,
    depthEm: depthEm - raiseEm,
    glyph: {
      text: "I",
      code: 73,
      fontId: params.triangleFont.id,
      fontSizePt: Number(params.triangleFont.atPt),
      color: params.structure,
      baselineOffsetEm: -raiseEm,
    },
    svgBody: "",
  };
}

function squareMarker(params: {
  depth: number;
  fontSizePt: number;
  xHeightEm: number;
  structure: string;
}): TexListMarkerProfile {
  // beamerbaseauxtemplates.sty: \vrule width 1ex height 1ex.
  const sizeEm = params.xHeightEm;
  const size = sizeEm * params.fontSizePt * 100;
  return {
    widthEm: sizeEm,
    heightEm: sizeEm,
    depthEm: 0,
    svgBody:
      `<rect data-beamer-list-marker="square" x="0" y="${fmt(-size)}" ` +
      `width="${fmt(size)}" height="${fmt(size)}" fill="${params.structure}"/>`,
  };
}

function circleGlyphMarker(params: {
  depth: number;
  fontSizePt: number;
  circleFont: ResolvedTexFont;
  structure: string;
  code?: number;
  unraised?: boolean;
}): TexListMarkerProfile {
  const code = params.code ?? 15;
  const metric = params.circleFont.data.chars[String(code)];
  if (
    metric?.width == null ||
    metric.height == null
  ) {
    throw new Error("The cmsy10 bullet metric is unavailable.");
  }
  const scale = Number(params.circleFont.atPt) / params.fontSizePt;
  const raiseEm = params.unraised ? 0 : (params.depth === 1 ? 1.25 : 1.5) / params.fontSizePt;
  return {
    widthEm: metric.width * scale,
    heightEm: metric.height * scale + raiseEm,
    depthEm: (metric.depth ?? 0) * scale - raiseEm,
    glyph: {
      text: String.fromCodePoint(code),
      code,
      fontId: params.circleFont.id,
      fontSizePt: Number(params.circleFont.atPt),
      color: params.structure,
      baselineOffsetEm: raiseEm === 0 ? 0 : -raiseEm,
    },
    svgBody: '<g data-beamer-list-marker="circle"/>',
  };
}

function mixHex(left: string, right: string, leftWeight: number): string {
  const leftRgb = parseHex(left);
  const rightRgb = parseHex(right);
  if (!leftRgb || !rightRgb) {
    return left;
  }
  const channel = (index: number) =>
    Math.round(
      requireArrayValue(leftRgb, index) * leftWeight +
      requireArrayValue(rightRgb, index) * (1 - leftWeight)
    );
  return `#${[0, 1, 2]
    .map((index) => channel(index).toString(16).padStart(2, "0"))
    .join("")}`;
}

function parseHex(value: string): readonly [number, number, number] | null {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(value);
  return match
    ? [
        Number.parseInt(requireArrayValue(match, 1), 16),
        Number.parseInt(requireArrayValue(match, 2), 16),
        Number.parseInt(requireArrayValue(match, 3), 16),
      ]
    : null;
}

function sanitizeId(value: string): string {
  return value.replaceAll(/[^a-z0-9_-]/giu, "");
}
