import { COMPUTER_MODERN_OT1_FONT_DATA } from "./data/computer-modern-ot1.generated.js";
import { parseGeneratedTexFontTable } from "./generated-data.js";

/**
 * The generated text and math font metrics. The data module is a string
 * with no imports, so the app's and the thumbnail worker's builds emit it as
 * one identical chunk; it is parsed and validated here, once per realm.
 */
export const COMPUTER_MODERN_OT1_FONTS = parseGeneratedTexFontTable(COMPUTER_MODERN_OT1_FONT_DATA);
