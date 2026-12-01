import type { CapabilityMatrix } from "./types.js";

export const capabilityMatrix: CapabilityMatrix = {
  path_statement: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "stable",
    fixtures: ["basic_draw"]
  },
  scope_statement: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["scope_transform"]
  },
  foreach_statement: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["foreach_basic", "foreach_options_core"],
    notes: "Expanded during semantic evaluation with provenance metadata on generated scene elements."
  },
  foreach_path_operation: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["foreach_path_basic"]
  },
  foreach_node_operation: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["foreach_node_basic"]
  },
  pic_operation: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pic_inline_code", "pic_simple_definition", "pic_path_placement", "pic_template_editing"],
    notes:
      "Supports inline pics/code, simple .pic and pics/name/.style={code=...} definitions, placement, simple transforms, and template-based inspector edits. Parameterized and built-in library pics are deferred."
  },
  unknown_statement: {
    parser: "stable",
    semantic: "partial",
    svg: "none",
    edit: "none",
    fixtures: ["unknown_statement"]
  },
  pgfmath_expression: {
    parser: "none",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["pgfmath_expression"]
  },
  pgfmath_seed_commands: {
    parser: "none",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["pgfmath_seed_commands"]
  },
  pgfmath_random_functions: {
    parser: "none",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["pgfmath_random_functions"]
  },
  pgfmath_number_printing: {
    parser: "none",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["pgfmath_number_printing"]
  },
  pgfmath_declare_function: {
    parser: "none",
    semantic: "partial",
    svg: "stable",
    edit: "none",
    fixtures: ["pgfmath_declare_function"],
    notes:
      "declare function and trig format=deg|rad apply to pgfmath expressions in the picture, scope, path or pic that sets them. trig format does not yet change polar coordinates or angle keys such as rotate, and a \\foreach variable still replaces a parameter of the same name."
  },
  options_structured: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["option_styles"]
  },
  transform_cm: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["transform_cm", "transform_slant"],
    notes: "Affine cm matrices and ordered xslant/yslant shorthands apply in picture, scope, path and node options."
  },
  path_shading: {
    parser: "stable",
    semantic: "stable",
    svg: "partial",
    edit: "partial",
    fixtures: ["shading_styles"],
    notes:
      "Core axis/radial/ball shading keys map to SVG gradients; advanced functional shadings currently fall back with SVG diagnostics."
  },
  path_patterns: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["pattern_styles"]
  },
  path_shadows: {
    parser: "stable",
    semantic: "stable",
    svg: "partial",
    edit: "none",
    fixtures: ["shadow_styles"],
    notes:
      "General/drop/copy/double-copy/circular shadow presets resolve to semantic shadow layers and render via SVG duplicates; advanced fading variants remain partial."
  },
  path_clipping: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["path_clipping"]
  },
  use_as_bounding_box: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["use_as_bounding_box"]
  },
  backgrounds_library: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["backgrounds_library"],
    notes:
      "V1 supports background scopes and documented end-picture background rectangle/grid/side hooks via semantic scene layers."
  },
  pgf_layers: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["pgf_layers"],
    notes:
      "Layers declared before or in the picture, painted in the order of the list at the picture's end; layer content resets the PDF graphic state and escapes enclosing clips as in pdfTeX; unlisted, discard and lost-to-main content is dropped with diagnostics. `on background layer` shares the mechanism. Statements inside are edited like a scope's; the environment cannot take options."
  },
  pgf_environments: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgf_environments"],
    notes:
      "{pgfscope} groups like a scope; {pgfinterruptboundingbox} keeps its content out of the bounding box; {pgflowlevelscope} and {pgfviewboxscope} apply their canvas transformation to coordinates only (line widths and text unscaled) and leave the bounding box alone; {pgftransparencygroup} draws its content ungrouped. Each warns where it differs from TeX."
  },
  arrow_tips: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["arrow_tips"]
  },
  path_operators_basic: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["basic_draw"]
  },
  path_operator_curves: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["curve_operator"]
  },
  path_cycle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["cycle_polygon"]
  },
  shape_rectangle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["rectangle_shape"]
  },
  shape_rounded_rectangle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["rounded_rectangle_shape"]
  },
  shape_chamfered_rectangle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["chamfered_rectangle_shape"]
  },
  shape_cross_out: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["cross_out_shape"]
  },
  shape_strike_out: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["strike_out_shape"]
  },
  shape_circle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["circle_shape"]
  },
  shape_magnifying_glass: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["magnifying_glass_shape"]
  },
  shape_circle_split: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["circle_split_shape"]
  },
  shape_circle_solidus: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["circle_solidus_shape"]
  },
  shape_ellipse_split: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["ellipse_split_shape"]
  },
  shape_diamond_split: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["diamond_split_shape"]
  },
  shape_rectangle_split: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["rectangle_split_shape"]
  },
  shape_ellipse: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["ellipse_shape"]
  },
  shape_diamond: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["diamond_shape"]
  },
  shape_trapezium: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["trapezium_shape"]
  },
  shape_semicircle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["semicircle_shape"]
  },
  shape_isosceles_triangle: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["isosceles_triangle_shape"]
  },
  shape_kite: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["kite_shape"]
  },
  shape_dart: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["dart_shape"]
  },
  shape_circular_sector: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["circular_sector_shape"]
  },
  shape_cylinder: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["cylinder_shape"]
  },
  shape_regular_polygon: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["regular_polygon_shape"]
  },
  shape_star: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["star_shape"]
  },
  shape_cloud: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["cloud_shape"]
  },
  shape_starburst: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["starburst_shape"]
  },
  shape_signal: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["signal_shape"]
  },
  shape_tape: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["tape_shape"]
  },
  shape_rectangle_callout: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["rectangle_callout_shape"]
  },
  shape_ellipse_callout: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["ellipse_callout_shape"]
  },
  shape_cloud_callout: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["cloud_callout_shape"]
  },
  shape_single_arrow: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["single_arrow_shape"]
  },
  shape_double_arrow: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["double_arrow_shape"]
  },
  matrix_node: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["matrix_basic"]
  },
  fit_node: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["fit_basic"]
  },
  named_coordinates: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["coordinate_operation"]
  },
  calc_coordinates: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["calc_coordinates"],
    notes: "Visual translation preserves calc expressions by editing a numeric Cartesian offset or appending one. Relative calc coordinates, singular transforms, and shared expanded source are not rewritten."
  },
  graph_operation: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["graph_operation"]
  },
  plot_operation: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["plot_operation"]
  },
  plot_marks: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["plot_marks"],
    notes: "Basic marks (*, x, +, ball) with mark size, mark options (style and local transform), mark repeat/phase/indices, mark=none and only marks, painted after the path under the canvas transform; geometry matches PGF within 0.01pt. ball uses an SVG radial-gradient approximation of the ball shading; the text mark is not rendered."
  },
  plot_marks_library: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["plot_marks_library"],
    notes: "Every mark of the PGF plotmarks library, including mark color for the half-filled marks; geometry matches PGF within 0.01pt. Export infers \\usetikzlibrary{plotmarks}."
  },
  to_operation: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["to_operation"]
  },
  edge_operation: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["edge_operation"]
  },
  child_operation: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["tree_child_operation"]
  },
  edge_from_parent_operation: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_edge_from_parent"]
  },
  tree_layout_keys: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["tree_layout_keys"]
  },
  tree_level_styles: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_level_styles"]
  },
  tree_every_child_styles: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_every_child_styles"]
  },
  tree_anchor_keys: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_anchor_keys"]
  },
  tree_missing_child: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_missing_child"]
  },
  tree_auto_naming: {
    parser: "none",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["tree_auto_naming"]
  },
  tree_deferred_hooks: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["tree_deferred_hooks"],
    notes: "Low-level tree hooks are parsed and diagnosed, then default tree layout/edge behavior is used as fallback."
  },
  svg_operation: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["svg_operation"]
  },
  let_operation: {
    parser: "stable",
    semantic: "none",
    svg: "none",
    edit: "none",
    fixtures: ["let_operation"]
  },
  decorate_operation: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decorate_operation"]
  },
  decorate_option: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decorate_option"]
  },
  decoration_pathmorphing: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_pathmorphing"]
  },
  decoration_pathreplacing: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_pathreplacing"]
  },
  decoration_fractals: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_fractals"]
  },
  decoration_shape_marks: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_shape_marks"]
  },
  decoration_footprints: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_footprints"]
  },
  decoration_shape_backgrounds: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["decoration_shape_backgrounds"]
  },
  keyword_ellipse: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["ellipse_keyword"]
  },
  keyword_arc: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["arc_keyword"]
  },
  keyword_grid: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["grid_keyword"]
  },
  keyword_to: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["to_operation"]
  },
  keyword_edge: {
    parser: "stable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["edge_operation"]
  },
  keyword_controls: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["curve_operator"]
  },
  keyword_and: {
    parser: "stable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["curve_operator"]
  },
  svg_path: {
    parser: "not-applicable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["basic_draw"]
  },
  svg_circle: {
    parser: "not-applicable",
    semantic: "stable",
    svg: "stable",
    edit: "none",
    fixtures: ["circle_shape"]
  },
  svg_text: {
    parser: "not-applicable",
    semantic: "stable",
    svg: "stable",
    edit: "stable",
    fixtures: ["node_text"]
  },
  text_includegraphics: {
    parser: "not-applicable",
    semantic: "stable",
    svg: "stable",
    edit: "partial",
    fixtures: ["node_text_includegraphics"],
    notes:
      "PNG/JPEG/SVG and rasterized PDF graphics. graphicx keys run left to right as in graphicx.sty (width/height/totalheight/scale/angle/origin/keepaspectratio, `!`), trim/viewport/bb (pdftex.def) with clip and the star, the two-bracket corner form, draft boxes, Beamer overlay specifications, and \\graphicspath lookup in \\Gin@extensions order. Unreadable files draw pdftex's 72bp draft box; undrawn keys are reported as warnings. Insert → Image, paste and drop add a `\\node[inner sep=0pt]` holding the image to a figure, with the file placed as on slides; resizing a node whose text is only `\\includegraphics` scales its size keys uniformly. Image-specific inspector fields exist only on slides."
  },
  text_tabular: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "none",
    fixtures: ["text_tabular"],
    notes: "Shared TeX text boxes support l/c/r, fixed-width p columns, array m/b columns and font/alignment declarations, repeated preambles, multicolumn, intercolumn inserts, scoped registers, row spacing, kernel/array rules and stock booktabs rules, spacing and trimmed partial rules. Cell and preamble glyphs retain source ownership through the common text/math renderer. Column macros, multicolumn boundary inserts, nonparagraph vertical cell material and package-specific table engines remain visible source literals."
  },
  text_math_fonts: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "none",
    fixtures: ["text_math_fonts"],
    notes: "Shared math layout supports literal LaTeX mathcodes, scoped math alphabets in the designs LaTeX's .fd files give each size (cmti8 for script \\mathit at 11pt) and in the bold math version's fonts, boldsymbol and the common bm alphabet with genuine bold fonts, class-specific Latin/operator substitutions, nested Roman alphabets, scripts and accents. Literal bars and vert are single; escaped bars and Vert are double. Literal punctuation uses its declared font and atom class, including ordinary slash spacing. Escaped percent uses the active operators font. bm's unavailable bold extension fallback (pmb) is explicitly unsupported; arbitrary math font declarations are not executed. Dedicated parser, spacing, font and LuaLaTeX glyph checks cover these contracts.",
  },
  text_math_symbol_fonts: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "none",
    fixtures: ["text_math_symbol_fonts"],
    notes: "bbm's \\mathbbm, \\mathbbmss and \\mathbbmtt are set in the fonts NFSS loads for each size (ubbm.fd's designs, a size outside its table substituted as pdfLaTeX does), with the TFMs' metrics and outlines traced from the METAFONT sources (vendored, loaded on first use; the sans and typewriter sizes draw their 10pt design fitted to each glyph). dsfont's \\mathds (dsrom, or dsss with `sans`), bbold's \\mathbb (digits, letters and Greek capitals) and pifont's \\ding and \\Pisymbol{pzd|psy} in text are set in the TFM and Type 1 fonts read from the TeX installation the platform offers (the desktop app's) or from the copies the web app serves (scripts/collect-web-tex-fonts.mjs); without one, AMS blackboard capitals, Roman characters, a check mark, a cross or a bullet stand in and the package is reported at its \\usepackage, as a file the installation lacks is. Literal \\usepackage lines in a TikZ document's or a deck's preamble select bbold's \\mathbb and dsfont's sans option. Box widths and glyph positions are checked against pdfLaTeX (\\wd, latex + dvitype) and frames against dvilualatex. A character the font lacks (TeX leaves it out) makes the formula fall back to its source, as for mathrsfs. In math, \\ding and \\Pisymbol set their character through its math code, as TeX does ($\\ding{51}$ is a Roman 3). \\boldmath sets \\mathbbm and \\mathbbmss in bbm's bold designs (vendored likewise). \\dingline, \\dingfill, dinglist and other Pi font families are not implemented.",
  },
  text_transform_boxes: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "none",
    fixtures: ["text_transform_boxes"],
    notes: "Shared TeX text layout supports graphicx rotatebox, scalebox, reflectbox and resizebox/star with source-backed text/math, rules and natural-height minipage/parbox composition. Rotation origins, explicit pivots, anisotropic/negative scales and nested transforms preserve painted glyph positions, font axes and caret source ownership. Explicit-height paragraph boxes, unsupported content and complex transform dimensions remain visible source material."
  },
  beamer_slide_manager: {
    parser: "not-applicable", semantic: "not-applicable", svg: "not-applicable", edit: "partial",
    fixtures: ["beamer_slide_manager"],
    notes: "Shared dockable navigator with strip, vertical and grid layouts; source-backed section headings and frame multiselection with a counted drag preview. Copy/paste uses frame-source clipboard text, preserves comments, and renames colliding literal labels and references in one undo step. Complete authored frames support insertion, reorder, duplication with literal label/reference renaming, and deletion. Source operations preserve attached comments. Reordering checks groups, conditional branches and macro bindings, follows understood macro invocations with their actual arguments, and identifies concrete state changes; private literal definitions and their understood dependencies can travel with slides. Identified state changes or changed bindings require review with source excerpts; unknown command uses and opaque expansions do not warn. Uncertain ownership prevents automatic dependency relocation; structural crossings and missing known providers are blocked. Active slide, selection and overlay positions follow frame moves and undo. Source dimming is applied only to the matching source revision. Rendering resolves macros visible at each frame, including between-frame redefinitions. Generated or incomplete frames and computed labels require source editing."
  },
  beamer_direct_resize: {
    parser: "not-applicable",
    semantic: "not-applicable",
    svg: "not-applicable",
    edit: "partial",
    fixtures: ["beamer_direct_resize"],
    notes: "Canvas dividers resize adjacent columns together while preserving their combined width and authored units. Selected resolved images resize proportionally using their existing width/height or scale options. Explicit vertical spacing exposes draggable bands in frames, columns, blocks, and paragraphs. Numeric vspace edits preserve units and stars; smallskip/medskip/bigskip convert to fixed vspace only when resized. Flexible fills and complex dimensions remain source-editable. Gestures preview source changes and commit one undo step. Column widths resolve absolute units and textwidth, linewidth, columnwidth, and paperwidth references."
  },
  beamer_builds: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "not-applicable",
    edit: "partial",
    fixtures: ["beamer_builds"],
    notes:
      "Source-backed overlay inventory and effective per-step states for supported Beamer overlays, including branches, nested rules, pauses, inherited list defaults and `\\beamerdefaultoverlayspecification` / a frame's `[<spec>]` (plain items and actionenv environments: blocks, theorems, proof, quote, columns, column; `\\action`), shown as inherited, not editable rows. Overlay commands at statement level in a TikZ picture (`\\node<2->`, `\\only<2->{…}`, `\\onslide`, `\\pause`) are parsed into the TikZ AST and applied by its evaluator per step, in slide pictures and the drawing layer alike; inside node text they are resolved as text. Canvas object menus add/remove visibility rules for blocks, items and figures, and navigate shared/complex owners to the Overlays panel. Numeric specs support direct edits and from/only/through timing commands. Single numeric visibility ranges support boundary dragging with transient source previews and one undo commit. Relative, inverted and branching rules retain their own editing semantics."
  },
  beamer_document_scan: {
    parser: "stable",
    semantic: "none",
    svg: "none",
    edit: "none",
    fixtures: ["beamer_document_scan"],
    notes:
      "Headless source scanner inventories Beamer frames, sections, frame headers, preamble metadata, and nested TikZ roots. Frame content lowering and rendering are tracked by later Beamer phases."
  },
  beamer_document_inspector: {
    parser: "not-applicable", semantic: "not-applicable", svg: "not-applicable", edit: "partial",
    fixtures: ["beamer_document_inspector"],
    notes: "Source-backed presentation inspector edits registered theme options and component themes, class aspect ratio and exclusive base font flags, stock navigation visibility and header/footer short forms, plus per-side color-role values and resets with document named-color swatches. Document actions resolve current source without rendered frame geometry and retain undo/redo, comments and unrelated declarations. Metadata reads the last executing preamble declaration; an absent short form inherits the full text, an empty short form hides it, and reset restores inheritance. Scoped, computed, redefined or ambiguous targets and custom navigation programs require source editing. Color resets remove repeated authored side keys while retaining starred clears, the other side and inheritance/use declarations. Object inspector actions edit list reveal defaults and bounded enumerate mini templates, and replace image filenames while preserving sizing/crop and resetting PDF page selection. The app imports browser assets into persistent storage and uses relative native references when possible; deferred replacements retain revision/selection ownership and undo/redo. Unsupported rotation/graphics overlays remain source-editable."
  },
  beamer_frame_shrink: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["beamer_frame_shrink"],
    notes: "Stock shrink frames expand body text widths before layout, apply TeX's minimum/overflow scale and cramped list item separation, and retain unscaled titles/chrome. Body glyphs/rules, caret stops and source hit bounds share the same outer transform. Squeeze uses live cramped item separation without scaling. Frame zoom and arbitrary shrink/template redefinitions remain unsupported.",
  },
  beamer_list_templates: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["beamer_list_templates"],
    notes: "Literal enumerate mini templates support ungrouped 1/a/A/i/I counters and grouped literal prefixes/suffixes. Per-list templates override the theme marker and preserve custom item labels and counters. Inspector list edits retain item-specific overlays, write canonical reveal-before-label order and distinguish inherited defaults from explicit 1- visibility. Enumerate-to-itemize conversion removes enumerate-only labels. Custom TeX template programs and ambiguous repeated arguments remain source-editable.",
  },
  beamer_frame_flow: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_frame_flow"],
    notes: "Source-backed frame titles/subtitles and title overlays, empty titles, class size ladders, command/environment columns and default/explicit column glue participate in common paragraph and block/list flow. Columns and nested blocks inside block bodies compose recursively with their measured box height/depth. Ordinary pictures sharing prose remain in that paragraph. Local command definitions, aliases and group restoration execute before text expansion, including bindings carried across structural flow. Short infolines metadata retains its unbreakable TeX box. Default, sidebar, shadow, smoothbars/smoothtree and modern heading boxes measure wrapped content; Moloch subtitles retain their own font and template baseline register. Infolines author/institute/date and sidebar author metadata, scoped paragraph alignment and picture boxes inside center environments, columns and blocks, text/math/list overlayarea boxes, default/ball section-subsection contents, and modern head/title/foot progress bars have independent LuaLaTeX checks. Lists, optical bullet fonts and display skips honor all eight Beamer class sizes (8–20pt). Generated section-hook frames, arbitrary TOC/template programs and package frontends remain outside this bounded support.",
  },
  beamer_titlepages: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["beamer_titlepages"],
    notes: "Measured default/rounded/inmargin and distinct Metropolis/Moloch titlepage templates support title/subtitle wrapping, author/institute/date metadata, titlegraphics, class font sizes, literal preamble font-role settings and maketitle. Source-backed metadata retains edit scopes. The default date and \\today use a compilation date frozen per prepared document; literal top-level preamble year/month/day assignments provide reproducible dates. Metropolis uses native Fira Sans Light/Regular and their italics, with Latin Modern overrides retained. Literal block font declarations execute within frame/group lifetime. \\and separates authors by \\quad and institutes by \\\\[1em], as beamer defines it, and an institute's \\\\[1em] or \\\\[2ex] is measured in the institute's font. Arbitrary template code, font parents, Fira Mono and general fontspec programs are not executed.",
  },
  beamer_theme_colors: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_theme_colors"],
    notes: "Preamble setbeamercolor declarations interleave with theme components, supporting fg/bg expressions, ordered parent/use roles and starred resets, definecolor/colorlet aliases and background-canvas inheritance. Dove's monochrome roles and text-alert weight, serif TU optical sizes and professionalfonts math-replacement suppression are registered stock components. Literal frame-local block role declarations retain source order and group lifetime; title-only background colorboxes retain asymmetric color separation. Arbitrary color macros and general TeX execution remain outside this support boundary.",
  },
  beamer_tcolorbox: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_tcolorbox"],
    notes: "Basic tcolorbox standard-skin boxes support source-backed titles/body, stock colors/rules/padding/corners, ordinary font and dimension options, minipage text/list layout and surrounding spacing. Skins, breakable/side-by-side or nested boxes, lower panels, global tcbset and arbitrary style code retain bounded unsupported source cards with diagnostics.",
  },
  beamer_source_placeholders: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_source_placeholders"],
    notes:
      "Beamer frame, column, block and theorem flow render bounded source cards for unsupported environments and failed paragraph layout, preserving supported siblings, overlay-aware geometry and click-to-source selection. Inline fallback remains separate."
  },
  beamer_hyperlinks: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_references"],
    notes: "Beamer document renderer resolves frame labels, label/hypertarget destinations, hyperlink/hyperref links and safe href/url links. Numeric ref/eqref values and document-wide tags support equation/equation* with explicit tags or automatic numbers. Canvas activation is disabled during text editing. Other counters, full hyperref package execution and PDF annotations are not implemented."
  },
  beamer_manual_bibliography: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_references"],
    notes: "Beamer document renderer supports manual thebibliography/bibitem entries, numeric/custom citation labels, multi-key cite with an optional note, and citation navigation. Stock bibliography markers (default/article, text, book, online, triangle), label widths, hanging indentation, entry colors and newblock spacing are checked against LuaLaTeX. Arbitrary bibliography template/font/color redefinitions and BibTeX/biblatex processing are not implemented."
  },
  beamer_speaker_notes: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_speaker_notes"],
    notes: "Literal standard note commands are excluded from audience output and exposed separately for the presenter. Supports overlay specifications, accumulated prose and [item] entries, the final outside-frame note, and unscoped AtBeginNote/AtEndNote hooks. The Notes panel edits a slide's literal notes inside and after its frame as LaTeX, writes a new note at the end of the frame, removes emptied notes, and holds back text that would end a note or frame early. Custom note macros, scoped hooks and note-page PDF templates are not implemented, and hooks and notes from macros are not editable.",
  },
  beamer_footnotes: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_footnotes"],
    notes: "Beamer frame footnotes support automatic or explicit numeric marks, multiple and wrapped notes, the stock bottom rule and text template, and explicit [frame] notes inside columns or blocks. Glyph sizes, superscript placement and insertion geometry are checked against LuaLaTeX. Minipage-local footnotes, footnotemark/footnotetext and arbitrary template/font redefinitions are not implemented.",
  },
  beamer_overlay_pictures: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_overlay_pictures"],
    notes: "A tikzpicture with `overlay` among its own options is set as TeX sets it, an empty box in the paragraph around it, and drawn from that place over the page; with `remember picture` its `current page` node is the page. Explicit true/false options respect source order. Paragraph glue, the picture's origin and its text are checked against LuaLaTeX in frames, lists, columns, blocks and under \\only/\\uncover. Shapes can be selected and edited directly on the slide without changing the active frame or text-editing surface. Drawing tools reuse a visible layer or create one with the first drawing, in one undo step: a `tikzlayer` environment at the end of the frame, defined in the preamble (with the TikZ package when needed) as `\\par\\nointerlineskip` and a remembered overlay picture, so the frame's text does not move (checked against LuaLaTeX). A `tikzlayer` is a drawing layer only while every definition of it is the editor's; where the author defines their own, new layers are plain pictures joined to the frame without moving its text. Copied slides carry the definition, and pasting adds it where it is missing (or, into a deck with its own `tikzlayer`, writes each layer as a plain picture). Deleting the last drawing removes the empty picture. The viewed overlay step and slide viewport are shared with the layer. Absolute and relative PGF path/node overlay specifications and nested Beamer visibility wrappers are projected before TikZ parsing; covered paths retain geometry without paint. Seeded LuaLaTeX fuzzing gates every overlay page and explicit colored path footprints. Pictures inherit visible preamble/frame styles, colors and macros, and have separate SVG IDs for clips, gradients and patterns. Drags, inspector scrubs and structurally masked node typing reuse parsing, semantic checkpoints and per-object SVG paint; the slide is laid out with the layer undrawn, and that layout stands while the layer keeps its length; 500-object, text-heavy layers and resize/rotate/paste/cancellation are covered by regressions. The `\\tikz` command form, references between remembered pictures, `remember picture` set through styles, scaling by frame shrink and drawing covered pictures invisibly are not implemented.",
  },
  beamer_poster: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_poster"],
    notes: "A literal top-level `\\usepackage[...]{beamerposter}` (1.13) sets the page from its size (a0b to a4, or custom width and height in cm), orientation (landscape unless portrait is given; custom sizes ignore it) and scale. The text width is the paper's at package load minus Beamer's margins; later literal `\\setlength{\\paperwidth}` and `{\\paperheight}` change the page only, as in TeX. Size commands use the package's table at its two-decimal font scale, including \\veryHuge, \\VeryHuge and \\VERYHuge; they leave display and list registers at the class values, \\normalfont selects \\normalsize without resetting family, series or shape, and list margins and \\labelsep are the package's em of the class font. Theme margins in em and ex use the font current while themes load. Paper dimensions and decimal factors on registers are scanned to scaled points as TeX does. Page, text, list, block, display and Madrid chrome positions are checked against LuaLaTeX at A0, A1 and A3 with 11pt and 17pt classes. Loads through macros, groups, conditionals, theme files or input files are reported and not executed; poster themes' custom templates and poster-specific editing are not implemented.",
  },
  beamer_text_encodings: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_text_encodings"],
    notes: "In a deck pdfLaTeX compiles, `\\usepackage[…]{fontenc}` (its last option) and babel's Cyrillic main languages select T1 or T2A, and text is set in the EC and LH faces NFSS loads for each family, series, shape and size (cm-super's outlines), with their TFM widths, kerns and ligatures (Beamer's own T1/cmss sizes: ecss0600 for \\tiny, no sans small caps); Beamer's \\mathit, \\mathsf, \\mathtt and \\mathbf are set in the encoding's faces as beamerbasefont.sty declares them, and under \\boldmath in its b series (ecrb/larb for \\mathrm, medium ecss for \\mathit and \\mathbf, sansmathaccent's bold letters); lmodern keeps Latin Modern's OpenType faces for T1 (its Type 1 faces in a deck that names pdfLaTeX: pdflatex_text_fonts) and makes T2A text cmr. Glyph positions are checked against latex and dvitype. Russian sets babel's \\frenchspacing and hyphenates with ruhyphen (pdfTeX) or hyph-ru (LuaTeX, XeTeX), both checked against \\showhyphens. A character a Beamer text font lacks is left out, as TeX does, with a warning at its paragraph. Faces load on demand; each draws one 10pt outline per shape, fitted to the face's own widths, x-height and slant. TS1 symbols, other encodings and languages' patterns, \\accent composites (é under T2A), and compound-word hyphen patterns are not implemented; TikZ documents' encodings are text_font_packages'.",
  },
  pdflatex_text_fonts: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["pdflatex_text_fonts"],
    notes: "A TikZ document or Beamer deck whose `% !TEX program` line names pdfLaTeX (the only signal read as naming it; one that names no engine keeps LuaLaTeX's Latin Modern OpenType faces) sets its OT1 text as pdfLaTeX does: in Computer Modern's Type 1 fonts with their TFM metrics, in the face NFSS loads for each family, series, shape and size (the nearest declared size, Beamer's own OT1 cmr and cmss declarations: cmss10 at 10.95pt, cmss8 at 6pt, cmssbx10 for b), and with lmodern in Latin Modern's Type 1 fonts (rm-lmr10, and ec-lmr10 under T1) with their TFMs' heights and depths, at the size ranges of its .fd files. The faces are read from the TeX installation the platform offers (the desktop app's), as font packages' are: TFM, and the Type 1 font and encoding pdftex.map names; only which face NFSS loads is generated (a small table, probed from pdfLaTeX). Without a TeX installation, or on the web, whose served font files do not include them, the text keeps Latin Modern's OpenType faces and a warning at the magic comment says so; a face the installation lacks is set in its Latin Modern stand-in, reported there too. Typed quotes and dashes are the TFMs' ligatures (cmtt's ' is its curly quote), as are \\textquotedblleft, \\textendash, \\textexclamdown and the other text symbol commands; OT1's accented letters, and T1's that have no slot of their own (\\=a, \\k{u}, utf8's ī as \\=\\i), are TeX's \\accent constructions (t1enc.def's ogonek and cedilla placement), over \\i and \\j where the letter is dotless; lmodern's \\textquotesingle and \\textasciigrave are set in its own TS1 faces (ts1-lmr10 and kin), \\textbf and the other upright text commands put the italic correction of the letter before them ahead of the space (LaTeX's \\check@icl). Beamer's math letters are sansmathaccent's mathkerncmss, \\mathbf cmssbx10, and the serif theme with lmodern keeps LaTeX's math alphabets. With lmodern (not its `nomath` option) math is set in its math fonts as pdfLaTeX sets it, read from the TeX installation like the text faces: lmmi, lmsy, lmex10 (at 10pt at every size, omxlmex.fd's sfixed) and its OT1 faces for operators and \\mathrm, \\mathbf, \\mathit, \\mathsf and \\mathtt, lmmib, lmbsy and the bold faces in the bold version and for \\boldsymbol and bm, at its .fd files' size ranges, with the fonts' own math parameters; Beamer's own math replacements keep their Latin Modern sans faces; without an installation, math keeps Computer Modern's fonts. Glyph fonts and positions are checked against latex and dvitype.",
  },
  beamer_font_packages: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["beamer_font_packages"],
    notes: "In a deck pdfLaTeX compiles in OT1 or T1, literal `\\usepackage{times}`, `{helvet}` (with `scaled`, a factor applied with TeX's arithmetic), `{newtxtext}` (`osf`, `lf`, `p`, `t`, `scaled`, `helvratio`, `tighter`, `looser`, `spacing`/`stretch`/`shrink` in em, `nohelv`, `nott`, `largesc`), `{courier}`, `{mathptmx}` and `{txfonts}` (their text families) and `{inconsolata}` (`scaled`, `varl`, `var0`, `varqu`, `mono`, `narrow`, its spacing keys in em, `nott`, `hyphenate`) set the families they name, in loading order with the families the preamble names by hand (`\\renewcommand{\\rmdefault}{ptm}`, \\sfdefault, \\ttdefault, `\\def`; lmodern after them undoes them); `\\renewcommand{\\familydefault}{\\rmdefault}` makes the deck's text serif as newtxtext does. Text in those families is set in the faces NFSS loads for each series, shape and size, as pdfLaTeX was probed for them (scripts/generate-tex-file-font-data.mjs): Beamer's text is Helvetica with times as with helvet, and newtxtext makes it serif while math letters and digits stay in its sans family. The faces' TFMs, virtual fonts and Type 1 outlines are read from the TeX installation the platform offers (the desktop app's) or from the copies the web app serves (scripts/collect-web-tex-fonts.mjs; not newtxtext's), loaded before a frame is laid out; without one the deck keeps its fonts and each package is reported. OT1's accented letters are TeX's \\accent constructions. TikZ pictures in a frame set their node text in the frame's fonts, as TeX does. Glyph positions are checked against latex and dvitype. Other package options are reported as not applied; families the preview has no faces of are reported; \\textquotesingle and \\textasciigrave are set in the family's TS1 face (or the substitute family's, as LaTeX's textcomp subsets choose), and under T1 in Computer Modern's tc* faces (desktop; the web app serves the packages' TS1 faces but not cm-super's); math fonts, no T2A, and package loads through macros or files are not followed.",
  },
  text_font_packages: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "none",
    fixtures: ["text_font_packages"],
    notes: "A TikZ document (any class but beamer) takes its node text fonts from the literal \\usepackage lines of its preamble and the families it names by hand (`\\renewcommand{\\rmdefault}{ptm}`, \\sfdefault, \\ttdefault, `\\def`), in order, as pdfLaTeX sets them: times, helvet (`scaled`), courier, newtxtext (figure options, `scaled`, `helvratio`, spacing options, `nohelv`, `nott`, `largesc`; its \\rmdefault and \\familydefault are set at the end of the preamble), mathptmx's and txfonts' text families and inconsolata (`scaled`, `varl`, `var0`, `varqu`, `mono`, `narrow`, spacing keys, `nott`, `hyphenate`, and the interword space its .fd sets) in OT1 or T1, their faces read from the TeX installation the platform offers (the desktop app's) as in Beamer decks; a family named without its package is set as its .fd file alone loads it; families no package sets are T1's EC or T2A's LH faces under `\\usepackage[T1]{fontenc}`, T2A or a Cyrillic babel language (with babel's Russian spacing and hyphenation), Latin Modern when named (lmr, lmss, lmtt), else Latin Modern (in a document that names pdfLaTeX, OT1 text in Computer Modern and lmodern's in its Type 1 faces: pdflatex_text_fonts); `\\renewcommand{\\familydefault}{\\sfdefault}` makes text in no family sans, while a node's explicit `font=\\rmfamily` is \\rmdefault's family and `\\normalfont` \\familydefault's. A node's \\rmfamily, \\sffamily, \\ttfamily, series and shape select among them, and \\text, \\textrm, \\textbf and the like in node math are set in them, in the node's font. Under LuaLaTeX and XeLaTeX (magic comment, fontspec, Lua packages) the document keeps Latin Modern. Without a TeX installation each package (and each family named by hand) is reported and Latin Modern is used; a face the installation lacks is reported at its package or \\renewcommand; options not applied and families the preview has no faces of are reported. Glyph fonts and positions are checked against pdfLaTeX (latex and dvitype, and the PDF). \\textquotesingle and \\textasciigrave are set in the TS1 face LaTeX's textcomp chooses (the family's, a substitute family's for a symbol its subset lacks, Computer Modern's tc* under T1). Math fonts (mathptmx's, txfonts' and newtxmath's) and newtxtext's theorem and `trueslanted` options are not implemented.",
  },
  text_dirac_notation: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["text_dirac_notation"],
    notes: "Source-backed math supports braket's fixed bra, ket and braket, including a single unbraced token, plus scalable Bra/Ket. Delimiter classes, nested fractions, glyphs and spacing are checked against LuaLaTeX. Braket/Set/set and automatic middle delimiters are not implemented."
  },
  beamer_scientific_notation: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["beamer_scientific_notation"],
    notes: "Beamer body paragraphs lower default SI/si/num decimal and e-notation quantities, named SI units, milli/kilo/centi/nano prefixes, squared/cubed and nonsticky per. Numeric input keeps source ranges and unit output owns its authored factor. Package configuration, localization, uncertainty, grouping, micro and S columns are outside this subset and expressions receive package diagnostics."
  },
  beamer_preformatted: {
    parser: "partial", semantic: "not-applicable", svg: "partial", edit: "partial",
    fixtures: ["beamer_preformatted"],
    notes: "Beamer listings supports fullflexible typewriter blocks, preserved spaces/tabs and blank lines, basic font sizes and Python token styles; alltt and Beamer's semiverbatim retain TeX controls, groups and overlays (semiverbatim's \\\\, \\{ and \\} print the characters); verbatim, verbatim* and \\verb/\\verb* print their source. As in pdfLaTeX, these are set in \\verbatim@font (\\normalfont\\ttfamily) with spaces kept (a tab is one space; trailing spaces of a line dropped; an indented \\end adds a blank line), one line per source line in a trivlist; verbatim, \\verb, listings and alltt in a fragile frame set `<>,'-` and the backquote without ligatures (\\@noligs), and with upquote (loaded by itself or by inconsolata; listings also by its `upquote` key) set ' and ` in the TS1 face (\\textquotesingle, \\textasciigrave); semiverbatim keeps the font's ligatures. The starred forms set spaces as the typewriter font's slot 32 (\\asciispace; cmtt's for Latin Modern). In a frame that is not fragile, alltt and semiverbatim are one typewriter paragraph of the already-read tokens set with \\frenchspacing, and verbatim and \\verb get an error diagnostic (LaTeX stops, or reports \\verb illegal in argument) while showing what a fragile frame sets. Listings are spaced \\medskipamount above and below whatever precedes and follows them. Literal source has structural editing ownership. Unsupported listing options/styles receive a package diagnostic. \\verb in a command's or an environment's argument (read as tokens first) gets an error diagnostic, as in LaTeX. Line numbers, frames, line wrapping, escape modes, arbitrary language definitions and fancyvrb/minted are not implemented."
  },
  beamer_float_captions: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_float_captions"],
    notes: "Beamer figure/table environments participate in centered source-backed flow. Captions support the default and numbered stock templates, optional short text, stock label separators, caption-name color and class-size-specific caption fonts. Ordinary caption/subcaption-package captions support short centered or wrapped ragged-right text and unnumbered caption* without advancing counters. Struts, bottom minipage depth and caption skips are checked against LuaLaTeX. Subcaption image panels support explicit widths, bottom alignment, letter labels and hfill composition with local graphicx trim/clip. Arbitrary caption template/font/package-option redefinitions are not implemented.",
  },
  beamer_frame_continuations: {
    parser: "partial",
    semantic: "not-applicable",
    svg: "partial",
    edit: "partial",
    fixtures: ["beamer_frame_continuations"],
    notes: "Beamer allowframebreaks renders forced and automatic continuation pages at legal vertical breaks, with stock continuation titles, list glue, split topskip, and footnotes on the final page. Continuation page count is distinct from overlay step count. LuaLaTeX glyph and rule snapshots cover these contracts. Arbitrary continuation template definitions and custom output-routine changes are not implemented.",
  },
  pgfplots_axis: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_axis"],
    notes: "`axis` (linear; log axes: pgfplots_log_axes): size model (width, height, scale only axis, unit vectors, scale, `axis equal`, `axis equal image`, `unit vector ratio(*)`, `unit rescale keep size`: behaviour AA), automatic and explicit limits with enlargement, axis box, clip, grids, tick marks, paint order, at/anchor and `name`/`current axis` anchors, checked against LuaLaTeX on the oracle fixtures (test/pgfplots-oracle-compare.spec.ts). The axis is one selectable object. Unsupported keys warn by name. Editing: move writes `at=`, resize writes `width`/`height` (inverse size model), inspector sections (elements, labels, size, limits, axis lines, modes, ticks: step, positions, labels, label size/colour/rotation, number format; grid line colour and dash, legend position), one-click title/label/legend add and remove, insert plot, reset plot style (test/pgfplots-chart-elements.spec.ts), Change Chart Type for the axis and each plot where the switch is known clean, each offered switch checked against LuaLaTeX (test/pgfplots-chart-type.spec.ts, experiment E26), a data grid for coordinates and inline or `\\pgfplotstableread` tables (test/pgfplots-plot-data.spec.ts), insert templates for seven chart kinds (test/pgfplots-editing.spec.ts). On Beamer slides: the lengths and text colour of the picture's place (behaviour Y4), `\\only`/`\\alt`/`\\pause` in the axis body as pgfplots applies them (Y5), Insert on a slide adds a picture with the axis, checked against LuaLaTeX (test/pgfplots-beamer.spec.ts)."
  },
  pgfplots_ticks: {
    parser: "not-applicable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_ticks"],
    notes: "Automatic ticks (step, list, few-ticks fallback), explicit lists with `...`, `\\empty`, `data`, `xtick distance`, `xticklabels`, minor ticks, tick align/pos, tick label position, number formatting via `\\pgfmathprintnumber`, scaled ticks with the scale label (`true|false|base 10:e|real:num|manual:{label}{\\pgfmathparse{…}}`, `scale ticks above/below exponent`; behaviour T6), `extra x ticks` with labels, `xmajorticks`/`ticks=none`, `tickwidth`, rotated tick labels (behaviour I, J, D, T); `xminorticks=false` is diagnosed."
  },
  pgfplots_axis_descriptions: {
    parser: "not-applicable",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_axis_descriptions"],
    notes: "`xlabel`, `ylabel`, `title` placed per behaviour E1-E3 as nodes through the TikZ node pipeline, with label/title styles, `label shift`, fonts; the picture bounding box per F1. Editing: labels and title are sub-selections, edited in place on the canvas (text spans into `xlabel=` and friends)."
  },
  pgfplots_axis_coordinates: {
    parser: "not-applicable",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_axis_coordinates"],
    notes: "Embedded TikZ in an axis: `axis cs`, `rel axis cs`, `axis description cs` through a coordinate-system registry, bare coordinates as axis cs (the data map is the frame transform, so coordinate edit handles work), clipped at the right paint slot; unknown `<name> cs:` is diagnosed instead of being read as canvas. `\\begin{scope}[...]` in the body (any depth, in loops and groups) holds plots too: its options are appended to theirs, its transformation moves plot lines twice and marks once, its `\\clip` clips the lines (behaviour AC5); a scope `on background layer` is diagnosed."
  },
  pgfplots_log_axes: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_log_axes"],
    notes: "`semilogxaxis`, `semilogyaxis`, `loglogaxis`, `xmode=log` (from options or `every axis` styles; a bare `\\pgfplotsset{xmode=log}` has no effect, as in pgfplots): internal log coordinate, `log basis x`, enlargement in log space, non-positive points discarded, the measured automatic tick rule (decade and fractional steps), minor log ticks, `10^k`, `m·10^k` (extra ticks) and `log ticks with fixed point` labels, `xtickten`, explicit lists (behaviour Q). Bare coordinates and `axis cs` map their logarithm and dragging writes data values. Fractional-step tick positions ignore TeX's fixed-point drift (Q3b); `try min ticks log` other than 3 is diagnosed."
  },
  pgfplots_axis_lines: {
    parser: "not-applicable",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_axis_lines"],
    notes: "`axis lines`, `axis x/y line` and starred variants (box, bottom/left, top/right, middle/center, none), `hide axis`, `hide x axis`, the every (non) boxed styles (centred ticks, no enlargement, stealth tips), ticks and labels on the drawn line, `hide obscured x ticks`, label placement per mode, `axis line style` and the outer/inner/x/y variants, `x dir=reverse` (behaviour R, S1). `separate axis lines=true` and `axis line shift` are diagnosed."
  },
  pgfplots_addplot_coordinates: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_addplot_coordinates"],
    notes: "`\\addplot coordinates` draws sharp lines and marks with the default cycle list, `\\addplot+`/`\\addplot[...]` semantics, line options, `only marks`, `mark`, `mark size`, `mark options`. Symbolic coordinates and error bars are not drawn. Editing: point handles rewrite one `(x,y)` in data units; plots are sub-selections with an inspector, deletable and reorderable with their legend entry."
  },
  pgfplots_addplot_expression: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_addplot_expression"],
    notes: "`\\addplot {expr}` and parametric `({x},{y})` are sampled in pgfmath float mode (no TeX dimension limit): `domain`, `samples`, `samples at`, `variable`, `trig format plots`, `declare function`, macros; `unbounded coords=discard|jump`, `restrict x/y to domain[*]`. Checked against LuaLaTeX on 44 expressions (behaviour M). `x filter/.code` and `\\addplot3` expressions are not supported."
  },
  pgfplots_addplot_table: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_addplot_table"],
    notes: "Inline tables, files through the document resolver (`readTextFile`; a missing file or a host without a document folder is diagnosed by name) and `\\pgfplotstableread` tables; column names and indices, `x expr`/`y expr` with `\\thisrow`, `\\thisrowno`, `\\coordindex`, `\\lineno`; `col sep`, `row sep` (incl. `crcr`), `header`, `skip first n`, comment/ignore/white space chars, `\\pgfplotstableset`; `unbounded coords`, `each nth point`, `restrict x/y/expr to domain`, `skip coords between index` (behaviour V). `create col/…` and `read completely` are not supported."
  },
  pgfplots_addplot_other_inputs: {
    parser: "partial",
    semantic: "none",
    svg: "none",
    edit: "none",
    fixtures: ["pgfplots_addplot_other_inputs"],
    notes: "gnuplot, function, shell, file and graphics inputs are recorded as raw text only (`fill between`: see pgfplots_fill_between)."
  },
  pgfplots_addplot3: {
    parser: "partial",
    semantic: "none",
    svg: "none",
    edit: "none",
    fixtures: ["pgfplots_addplot3"],
    notes: "`\\addplot3` parses and is marked 3D; 3D axes are out of scope for now."
  },
  pgfplots_legend: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_legend"],
    notes: "Legends from `\\addlegendentry[opts]`, `\\legend`, `legend entries`, `\\addlegendimage`, laid out as PGF's matrix with the documented `every axis legend` style: `legend pos`, `legend style` (at, anchor, draw, fill, font, nodes, cells, column/row sep, every even column), `legend columns` (incl. -1), `legend cell align`, `legend plot pos`, `reverse legend`, `transpose legend`, `line legend`, `area legend`, `empty legend`, `legend image post style`, `forget plot` (behaviour L). Bar legends, `legend image code/.code` and `legend to name`/`\\ref` are diagnosed. Editing: the legend is a sub-selection; dragging writes `legend style={at=...,anchor=...}` or snaps to `legend pos`; entry texts edit in place."
  },
  pgfplots_plot_styles: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_plot_styles"],
    notes: "Plot handlers `sharp plot`, `smooth` (`tension`, initially 0.5), `const plot` (mark left/right/mid), `jump mark left/right/mid`, `ycomb`, `xcomb`; predefined cycle lists (color, black white, exotic, mark list, color list, linestyles, linestyles*), `cycle list={...}` forms, `cycle list shift`, `every axis plot no N`, axis-level `no markers`, `mark repeat`, `mark phase`, `mark indices`, `mark options={scale=...}` (behaviour P). The TikZ context (behaviour AC): picture and enclosing-scope options (line width and `draw=` reset at the axis, colour, font, dash, opacity kept, `every picture` re-applied), `every path` (after plot styles, before element styles), `every mark`, `every node`; `every node` with `draw` and `every mark` in axis options are diagnosed. `cycle multi list` is not supported. Editing: the plot inspector writes colour, line width and style, mark, mark size, only marks, no markers, smooth (`\\addplot+[...]` keeps the cycle list)."
  },
  pgfplots_bars: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_bars"],
    notes: "`ybar`/`xbar` as axis styles (bar cycle list, automatic shifts, ticks outside, bar legend images) and plot handlers, `bar width`/`bar shift` in pt or axis units, `ybar/xbar stacked` and `stack plots` (separate positive/negative sums), `ybar/xbar interval` (behaviour U). Bars on log axes (`log origin`) and the interval axis style's tick labels are not reproduced."
  },
  pgfplots_area: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_area"],
    notes: "`\\closedcycle` (to y = 0 clamped into the limits; stacked areas back along the plot below), `-- (axis cs:…) -- cycle` after the input, `node[pos=…]`/`coordinate[pos=…]` on the plot by data-unit arc length, `area style` (behaviour W). Other trailing path operations are diagnosed."
  },
  pgfplots_fill_between: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_fill_between"],
    notes: "The `fillbetween` library (behaviour AE): `name path` on plots (the line as drawn) and on TikZ paths in the axis or the picture; `\\addplot fill between[of=A and B]` with `reverse=auto|true|false`, `inner moveto=connect|keep`, `split` (exact intersections of lines and curves) with `every segment`, `every odd/even segment`, `every segment no <i>`, `every last segment`, `soft clip`, `soft clip first/second` with `domain`, `domain y`, a rectangle or a named rectangle; the cycle list, `area legend`, layer `pre main` and the paint order of layered axes (`set layers`, `axis on top`). Diagnosed: unknown or later names, `only marks`, bar and closed inputs, `on layer` other than `pre main`, non-rectangular soft clips, `split` with a `reverse` that disagrees with `auto`, `every fill between plot`, `\\tikzfillbetween` and `intersection segments`. Editing: select, delete (with the fills that use a plot's name), colour and opacity."
  },
  pgfplots_error_bars: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_error_bars"],
    notes: "`error bars/` x and y: `dir`, `explicit`, `explicit relative`, `fixed`, `fixed relative`, explicit values from `+-`/`+=`/`-=` and table error columns, `error bar style`, `error mark`, `error mark options` (behaviour X2)."
  },
  pgfplots_symbolic_coords: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_symbolic_coords"],
    notes: "`symbolic x coords`/`symbolic y coords` in coordinates and tables, with name tick labels (behaviour X1). `[normalized]` and `dateplot` are not supported."
  },
  pgfplots_nodes_near_coords: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "none",
    fixtures: ["pgfplots_nodes_near_coords"],
    notes: "`nodes near coords[=text]`, `nodes near coords align`, `every node near coord`, `point meta=explicit symbolic` (behaviour X3). Other `point meta` sources are not used."
  },
  pgfplots_document_lengths: {
    parser: "partial",
    semantic: "partial",
    svg: "not-applicable",
    edit: "none",
    fixtures: ["pgfplots_document_lengths"],
    notes: "`\\textwidth`, `\\linewidth`, `\\columnwidth`, `\\textheight`, paper sizes, `\\axisdefaultwidth/height` and `\\setlength` registers in axis options: the host's frame width, else the measured class values (article, standalone, amsart, beamer with size, paper and twocolumn options), else article 10pt with a diagnostic (behaviour Y)."
  },
  pgfplots_groupplots: {
    parser: "partial",
    semantic: "partial",
    svg: "partial",
    edit: "partial",
    fixtures: ["pgfplots_groupplots"],
    notes: "`groupplot` with `\\nextgroupplot[...]` cells (library groupplots, behaviour AD): `group style` keys `group size`, `columns`, `rows`, `horizontal sep`, `vertical sep`, `every plot`, `empty plot`, `xlabels at`, `ylabels at`, `xticklabels at`, `yticklabels at`, `x/y descriptions at`, `group name`; cells placed by their neighbours' box anchors and named `<group name> c<i>r<j>`. Each cell is an axis for editing; cells cannot be moved on their own; a moved group writes the first cell's `at`."
  },
  pgfplots_pgfplotsset: {
    parser: "partial",
    semantic: "partial",
    svg: "not-applicable",
    edit: "none",
    fixtures: ["pgfplots_pgfplotsset"],
    notes: "`\\pgfplotsset` in the preamble, picture and axis: key styles (`.style`, `.append style`, `.prefix style`), documented short style keys, user styles, `every axis`, `every axis plot`, element styles (`every tick`, `every axis grid`, labels), `cycle list`, `compat`. `.code` handlers warn."
  },
  render_pipeline: {
    parser: "not-applicable",
    semantic: "none",
    svg: "stable",
    edit: "none",
    fixtures: ["basic_draw", "circle_shape", "node_text"]
  }
};
