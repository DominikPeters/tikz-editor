import type { ResolvedTexFont } from "../fonts/types.js";
import type { TexListLayoutProfile } from "../layout-options.js";
import { texListItemLayoutForParagraph } from "./list-labels.js";
import {
  texVBoxLayoutForScopeRole,
  texVBoxScopeForRole,
  texVBoxScopePathForParagraph,
  type TexVBoxScope,
} from "./scope-roles.js";
import type {
  TexSourceSpan,
  TexVBoxLayout,
  TexVBoxItem,
  TexVBoxRole,
  TexVListDocument,
  TexVListItem,
} from "./types.js";

interface ScopeFrame {
  readonly key: string;
  readonly role: TexVBoxRole;
  readonly items: TexVListItem[];
  layout: TexVBoxLayout;
  sourceSpan: TexSourceSpan | undefined;
}

export function groupSimpleTexVListScopes(
  vlist: TexVListDocument,
  font: ResolvedTexFont,
  listProfile?: TexListLayoutProfile
): TexVListDocument {
  const rootItems: TexVListItem[] = [];
  const stack: ScopeFrame[] = [];

  for (const [index, rawItem] of vlist.items.entries()) {
    const item = normalizeExistingVBoxScopes(rawItem, font, listProfile);
    const path = scopePathForItem(item, vlist.items[index + 1]);
    const commonPrefixLength = commonScopePrefixLength(stack, path);
    stack.length = commonPrefixLength;

    for (let pathIndex = commonPrefixLength; pathIndex < path.length; pathIndex += 1) {
      const scope = path[pathIndex];
      if (!scope) {
        continue;
      }
      const frame: ScopeFrame = {
        key: scope.key,
        role: scope.role,
        items: [],
        sourceSpan: undefined,
        layout: texVBoxLayoutForScopeRole(scope.role, font, listProfile?.dimensionFontSizePt, listProfile?.labelSepEm),
      };
      appendItem(stack, rootItems, mutableFrameToVBox(frame));
      stack.push(frame);
    }

    appendItem(stack, rootItems, item, listProfile);
  }

  return {
    ...vlist,
    items: rootItems,
  };
}

function normalizeExistingVBoxScopes(
  item: TexVListItem,
  font: ResolvedTexFont,
  listProfile?: TexListLayoutProfile
): TexVListItem {
  if (item.kind !== "vbox" || item.role) {
    return item;
  }
  return {
    ...item,
    items: groupSimpleTexVListScopes({
      kind: "vlist",
      ...(item.sourceSpan !== undefined ? { sourceSpan: item.sourceSpan } : {}),
      items: item.items,
    }, font, listProfile).items,
  };
}

function scopePathForItem(
  item: TexVListItem,
  _nextItem: TexVListItem | undefined
): readonly TexVBoxScope[] {
  if (item.kind === "paragraph") {
    return texVBoxScopePathForParagraph(item.paragraph);
  }
  if (
item.scopePath
  ) {
    return item.scopePath.map(texVBoxScopeForRole);
  }
  return [];
}

function commonScopePrefixLength(
  stack: readonly ScopeFrame[],
  path: readonly TexVBoxScope[]
): number {
  const max = Math.min(stack.length, path.length);
  for (let index = 0; index < max; index += 1) {
    // Each alignment environment owns a distinct trivlist role. Adjacent
    // siblings can have identical keys but must close and reopen their skips.
    const frame = stack[index];
    if (frame?.key !== path[index]?.key ||
        frame?.role.kind === "trivlist" && frame.role !== path[index]?.role) {
      return index;
    }
  }
  return max;
}

function appendItem(
  stack: readonly ScopeFrame[],
  rootItems: TexVListItem[],
  item: TexVListItem,
  listProfile?: TexListLayoutProfile
): void {
  const parent = stack.at(-1);
  if (parent) {
    parent.items.push(item);
    for (const frame of stack) {
      frame.sourceSpan = mergeSourceSpans(frame.sourceSpan, item.sourceSpan);
    }
    enrichListItemFrameFromParagraph(stack, item, listProfile);
    return;
  }
  rootItems.push(item);
}

function enrichListItemFrameFromParagraph(
  stack: readonly ScopeFrame[],
  item: TexVListItem,
  listProfile?: TexListLayoutProfile
): void {
  if (item.kind !== "paragraph" || !item.paragraph.listContext) {
    return;
  }
  const listItemFrame = stack.filter(frame => frame.role.kind === "list-item").at(-1);
  if (listItemFrame?.role.kind !== "list-item") {
    return;
  }
  // A nested first list can consume the parent's pending label before its
  // first prose paragraph. The continuation still needs description margins,
  // while a previously attached label must survive later continuations.
  if (listItemFrame.layout.listItem && item.paragraph.listContext.showLabel !== true) return;
  const listItem = texListItemLayoutForParagraph(
    stack,
    item.paragraph,
    listProfile
  );
  if (!listItem) {
    return;
  }
  listItemFrame.layout = {
    ...listItemFrame.layout,
    listItem,
  };
}

function mutableFrameToVBox(frame: ScopeFrame): TexVBoxItem {
  return {
    kind: "vbox",
    get sourceSpan() {
      return frame.sourceSpan;
    },
    role: frame.role,
    get layout() {
      return frame.layout;
    },
    items: frame.items,
  };
}

function mergeSourceSpans(
  current: TexSourceSpan | undefined,
  next: TexSourceSpan | undefined
): TexSourceSpan | undefined {
  if (!next) {
    return current;
  }
  if (!current) {
    return next;
  }
  return {
    start: Math.min(current.start, next.start),
    end: Math.max(current.end, next.end),
  };
}
