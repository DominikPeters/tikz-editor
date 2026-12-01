// SVG path helpers for the font generators.
//
// dvisvgm writes coordinates in PostScript big points; the renderer draws a
// glyph's 10pt outline in TeX points. A glyph extracted "at 10pt" is
// therefore 72/72.27 of its true size until scaled by BIG_POINTS_TO_POINTS.
export const BIG_POINTS_TO_POINTS = 72.27 / 72;

const TOKEN = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/gu;
const PARAMETERS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };

function format(value, decimals) {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  if (Object.is(rounded, -0) || rounded === 0) return "0";
  return String(rounded);
}

/** Commands of a path with absolute coordinates (as dvisvgm writes without --relative). */
function absoluteCommands(path) {
  const tokens = path.match(TOKEN) ?? [];
  const commands = [];
  let index = 0;
  let command = "";
  while (index < tokens.length) {
    if (/^[a-zA-Z]$/u.test(tokens[index])) command = tokens[index++];
    const upper = command.toUpperCase();
    if (command !== upper) throw new Error(`Expected absolute path commands, found ${command}`);
    const count = PARAMETERS[upper];
    if (count === undefined) throw new Error(`Unsupported path command ${command}`);
    const values = tokens.slice(index, index + count).map(Number);
    index += count;
    commands.push({ op: upper, values });
    // Further pairs after M are linetos.
    if (upper === "M") command = "L";
    if (count === 0) continue;
  }
  return commands;
}

/** Scales every coordinate; a linear map without translation, so it suits absolute and relative paths alike. */
export function scaleSvgPath(path, factor, decimals = 6) {
  // Rebuilt from tokens: compact input such as `.5.5` is two numbers.
  let out = "";
  let previousNumber = false;
  for (const token of path.match(TOKEN) ?? []) {
    if (/^[a-zA-Z]$/u.test(token)) {
      out += token;
      previousNumber = false;
      continue;
    }
    const value = format(Number(token) * factor, decimals);
    out += previousNumber && !value.startsWith("-") ? ` ${value}` : value;
    previousNumber = true;
  }
  return out;
}

/**
 * An absolute path in relative commands to `decimals` places. Each step is
 * the difference of the rounded absolute positions, so rounding never
 * accumulates along the outline.
 */
export function toRelativeSvgPath(path, factor = 1, decimals = 3) {
  const round = (value) => Math.round(value * factor * 10 ** decimals) / 10 ** decimals;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let out = "";
  const delta = (from, to) => format(to - from, decimals);
  for (const { op, values } of absoluteCommands(path)) {
    if (op === "Z") {
      out += "z";
      x = startX;
      y = startY;
      continue;
    }
    if (op === "H") {
      const nx = round(values[0]);
      out += `h${delta(x, nx)}`;
      x = nx;
      continue;
    }
    if (op === "V") {
      const ny = round(values[0]);
      out += `v${delta(y, ny)}`;
      y = ny;
      continue;
    }
    const points = [];
    for (let index = 0; index < values.length; index += 2) points.push([round(values[index]), round(values[index + 1])]);
    out += op.toLowerCase() + points.map(([px, py]) => `${delta(x, px)} ${delta(y, py)}`).join(" ");
    const [endX, endY] = points[points.length - 1];
    x = endX;
    y = endY;
    if (op === "M") {
      startX = x;
      startY = y;
    }
  }
  return out;
}
