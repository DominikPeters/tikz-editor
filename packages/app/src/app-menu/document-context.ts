import type { DocumentKind } from "@tikz-editor/core/document/kind";
import { APP_MENU_COMMAND_IDS as IDS, type AppMenuCommandId, type AppMenuDefinition, type AppMenuItem } from "./types";
const LAUNCH_COMMANDS: readonly AppMenuCommandId[] = [IDS.PRESENT_CURRENT, IDS.PRESENT_BEGINNING, IDS.PRESENT_WINDOW, IDS.PRESENT_REHEARSE];

function trim(items: AppMenuItem[]): AppMenuItem[] {
  const result: AppMenuItem[] = [];
  for (const item of items) {
    if (item.kind !== "separator" || (result.length && result.at(-1)?.kind !== "separator")) result.push(item);
  }
  while (result.at(-1)?.kind === "separator") result.pop();
  return result;
}
const SLIDE_PANEL_COMMANDS: readonly AppMenuCommandId[] = [IDS.TOGGLE_FIGURES_PANEL, IDS.TOGGLE_BUILDS_PANEL, IDS.TOGGLE_NOTES_PANEL];

/**
 * Document commands follow the tab; drawing tools follow its active editing
 * surface. A one-frame beamerposter document (`poster`) has no slide strip,
 * overlays, notes or presentation.
 */
export function appMenuForDocument(definition: AppMenuDefinition, context: { kind: DocumentKind; nestedDrawing: boolean; presenting: boolean; focus?: "editor" | "audience" | "presenter"; poster?: boolean }): AppMenuDefinition {
  const deck = context.kind === "beamer", drawing = !deck || context.nestedDrawing;
  const poster = deck && context.poster === true;
  return definition.flatMap(section => {
    if (section.id === "present" && (!deck || poster) && !context.presenting) return [];
    if (section.id === "path" && !drawing) return [];
    const items = section.items.flatMap<AppMenuItem>(item => {
      if (item.kind !== "command") return [item];
      if (item.commandId === IDS.NEW_BEAMER_DOCUMENT && deck) return [];
      if (item.commandId === IDS.NEW_TIKZ_DOCUMENT && !deck) return [];
      if (item.commandId === IDS.NEW_DOCUMENT) return [{ ...item, label: deck ? "New Beamer Presentation" : "New TikZ Drawing" }];
      if (section.id === "present") {
        const launch = LAUNCH_COMMANDS.includes(item.commandId);
        if (launch ? !deck || poster || context.presenting : item.commandId !== IDS.PRESENT_OPTIONS && !context.presenting) return [];
      }
      if (!deck && (item.commandId === IDS.TOGGLE_BUILDS_PANEL || item.commandId === IDS.TOGGLE_NOTES_PANEL)) return [];
      if (poster && SLIDE_PANEL_COMMANDS.includes(item.commandId)) return [];
      if (poster && item.commandId === IDS.SHOW_COMPILED_SLIDE) return [{ ...item, label: item.label.replace("Slide", "Poster") }];
      // On a slide, Insert's drawing tools open the slide's drawing layer.
      if (!drawing && item.commandId === IDS.SHOW_COMPILED_PICTURE) return [];
      if (!deck && item.commandId === IDS.SHOW_COMPILED_SLIDE) return [];
      if (item.commandId === IDS.ZOOM_TO_COLUMN && !deck) return [];
      if (item.commandId === IDS.FIT_TO_CONTENT && poster) return [{ ...item, label: "Fit Page" }];
      if (item.commandId === IDS.TOGGLE_FIGURES_PANEL) return [{ ...item, label: deck ? "Slides" : "Figures" }];
      if (item.commandId === IDS.CLOSE_DOCUMENT && context.focus && context.focus !== "editor") return [{ ...item, label: "Close Window" }];
      if (item.commandId === IDS.FORMAT_TIKZ && deck) return [{ ...item, label: "Format Source Code" }];
      return [item];
    });
    return items.length ? [{ ...section, items: trim(items) }] : [];
  });
}
