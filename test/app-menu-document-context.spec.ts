import { describe, expect, it } from "vitest";
import { APP_MENU_DEFINITION, APP_MENU_COMMAND_IDS, appMenuForDocument } from "../packages/app/src/app-menu/index.js";

describe("document and presentation menus", () => {
  it("adds Present for decks and keeps drawing tools accessible inside an embedded diagram", () => {
    const drawing = appMenuForDocument(APP_MENU_DEFINITION, { kind: "tikz", nestedDrawing: false, presenting: false });
    expect(drawing.some(section => section.id === "present")).toBe(false);
    const deck = appMenuForDocument(APP_MENU_DEFINITION, { kind: "beamer", nestedDrawing: false, presenting: false });
    expect(deck.some(section => section.id === "present")).toBe(true);
    expect(deck.some(section => section.id === "path")).toBe(false);
    // On a slide, Insert's drawing tools open the slide's drawing layer.
    const insert = deck.find(section => section.id === "insert")!;
    expect(insert.items.some(item => item.kind === "command" && item.commandId === APP_MENU_COMMAND_IDS.INSERT_RECT)).toBe(true);
    const nested = appMenuForDocument(APP_MENU_DEFINITION, { kind: "beamer", nestedDrawing: true, presenting: false });
    expect(nested.some(section => section.id === "path")).toBe(true);
    expect(nested.some(section => section.id === "present")).toBe(true);
  });
  it("retains session controls on a TikZ tab and routes the focused viewer's close action as Close Window", () => {
    const menu = appMenuForDocument(APP_MENU_DEFINITION, { kind: "tikz", nestedDrawing: false, presenting: true, focus: "presenter" });
    const present = menu.find(section => section.id === "present")!;
    expect(present.items.some(item => item.kind === "command" && item.commandId === APP_MENU_COMMAND_IDS.PRESENT_END)).toBe(true);
    expect(present.items.some(item => item.kind === "command" && item.commandId === APP_MENU_COMMAND_IDS.PRESENT_CURRENT)).toBe(false);
    const close = menu.find(section => section.id === "file")!.items.find(item => item.kind === "command" && item.commandId === APP_MENU_COMMAND_IDS.CLOSE_DOCUMENT);
    expect(close).toMatchObject({ label: "Close Window" });
  });
  it("leaves the slide strip, overlays, notes and presenting out of a one-frame poster's menus", () => {
    const commands = (menu: ReturnType<typeof appMenuForDocument>) => menu.flatMap(section => section.items.flatMap(item => item.kind === "command" ? [item] : []));
    const deck = commands(appMenuForDocument(APP_MENU_DEFINITION, { kind: "beamer", nestedDrawing: false, presenting: false }));
    const poster = commands(appMenuForDocument(APP_MENU_DEFINITION, { kind: "beamer", nestedDrawing: false, presenting: false, poster: true }));
    for (const id of [APP_MENU_COMMAND_IDS.TOGGLE_FIGURES_PANEL, APP_MENU_COMMAND_IDS.TOGGLE_BUILDS_PANEL, APP_MENU_COMMAND_IDS.TOGGLE_NOTES_PANEL]) {
      expect(deck.some(item => item.commandId === id)).toBe(true);
      expect(poster.some(item => item.commandId === id)).toBe(false);
    }
    for (const id of [APP_MENU_COMMAND_IDS.PRESENT_CURRENT, APP_MENU_COMMAND_IDS.PRESENT_BEGINNING, APP_MENU_COMMAND_IDS.PRESENT_WINDOW, APP_MENU_COMMAND_IDS.PRESENT_REHEARSE, APP_MENU_COMMAND_IDS.PRESENT_OPTIONS]) {
      expect(deck.some(item => item.commandId === id)).toBe(true);
      expect(poster.some(item => item.commandId === id)).toBe(false);
    }
    expect(poster.find(item => item.commandId === APP_MENU_COMMAND_IDS.FIT_TO_CONTENT)).toMatchObject({ label: "Fit Page" });
    expect(poster.some(item => item.commandId === APP_MENU_COMMAND_IDS.ZOOM_TO_COLUMN)).toBe(true);
    const drawing = commands(appMenuForDocument(APP_MENU_DEFINITION, { kind: "tikz", nestedDrawing: false, presenting: false, poster: true }));
    expect(drawing.some(item => item.commandId === APP_MENU_COMMAND_IDS.ZOOM_TO_COLUMN)).toBe(false);
  });
});
