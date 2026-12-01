import type { DocumentGraphicsPreviewBundle } from "@tikz-editor/core/graphics/index";

export type ThumbnailRenderParseOptions = {
  activeRootId: string;
  includeContextDefinitions: boolean;
  recover?: boolean;
};

export type ThumbnailRenderSvgOptions = {
  padding?: number;
};

export type ThumbnailRenderRequest = {
  type: "render";
  requestId: string;
  groupId: string;
  source: string;
  figureId: string;
  figureSignature: string;
  /** Path-free graphics preview state registered separately with the worker. */
  graphicsPreviewBundleKey?: string;
  /** Present for deck frames: render this Beamer frame's final overlay step. */
  deckFrameIndex?: number;
  /** Deck frames only: render as if switched to this presentation theme (the theme gallery). */
  presentationTheme?: string;
  /** Deck frames only: this overlay step instead of the final one. */
  deckStep?: number;
  parseOptions: ThumbnailRenderParseOptions;
  svgOptions?: ThumbnailRenderSvgOptions;
};

export type ThumbnailRegisterGraphicsMessage = {
  type: "registerGraphics";
  bundle: DocumentGraphicsPreviewBundle;
};

export type ThumbnailUnregisterGraphicsMessage = {
  type: "unregisterGraphics";
  cacheKey: string;
};

export type ThumbnailCancelGroup = {
  type: "cancelGroup";
  groupId: string;
};

/**
 * Whether the main thread's platform reads TeX font files (the desktop):
 * the worker then reads them through it, by `ThumbnailReadTexFontFiles`.
 */
export type ThumbnailTexFontFilesAvailable = {
  type: "texFontFiles";
  available: boolean;
};

/** The main thread's answer to `ThumbnailReadTexFontFiles`: each file's bytes, or null. */
export type ThumbnailTexFontFilesRead = {
  type: "texFontFilesRead";
  readId: number;
  files: (ArrayBuffer | null)[];
  /** The read failed (the shell or the network): the worker asks again later. */
  failed?: true;
};

export type ThumbnailWorkerRequestMessage =
  | ThumbnailRegisterGraphicsMessage
  | ThumbnailUnregisterGraphicsMessage
  | ThumbnailRenderRequest
  | ThumbnailCancelGroup
  | ThumbnailTexFontFilesAvailable
  | ThumbnailTexFontFilesRead;

/** The worker asks the main thread for TeX font files (Tauri cannot be called from a worker). */
export type ThumbnailReadTexFontFiles = {
  type: "readTexFontFiles";
  readId: number;
  names: string[];
};

export type ThumbnailRenderSuccess = {
  type: "result";
  ok: true;
  requestId: string;
  groupId: string;
  figureId: string;
  figureSignature: string;
  svg: string;
  /** Deck renders: the number of frames in the document. */
  frameCount?: number;
};

export type ThumbnailRenderFailure = {
  type: "result";
  ok: false;
  requestId: string;
  groupId: string;
  figureId: string;
  figureSignature: string;
  error: string;
};

export type ThumbnailWorkerResponseMessage = ThumbnailRenderSuccess | ThumbnailRenderFailure;
