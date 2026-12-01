export const FEATURE_IDS = [
  "path_statement",
  "scope_statement",
  "foreach_statement",
  "foreach_path_operation",
  "foreach_node_operation",
  "pic_operation",
  "unknown_statement",
  "pgfmath_expression",
  "pgfmath_seed_commands",
  "pgfmath_random_functions",
  "pgfmath_number_printing", // \pgfmathprintnumber[to] in node text and the /pgf/number format/ keys.
  "pgfmath_declare_function", // declare function and trig format, scoped like TeX groups.
  "options_structured",
  "transform_cm", // Affine matrices and their xslant/yslant shorthands.
  "path_shading",
  "path_patterns",
  "path_shadows",
  "path_clipping",
  "use_as_bounding_box",
  "backgrounds_library",
  "pgf_layers", // \pgfdeclarelayer, \pgfsetlayers and {pgfonlayer}: paint order, graphic-state reset, unlisted layers.
  "pgf_environments", // {pgfscope}, {pgfinterruptboundingbox}, {pgftransparencygroup}, {pgflowlevelscope}, {pgfviewboxscope}.
  "arrow_tips",
  "path_operators_basic",
  "path_operator_curves",
  "path_cycle",
  "shape_rectangle",
  "shape_rounded_rectangle",
  "shape_chamfered_rectangle",
  "shape_cross_out",
  "shape_strike_out",
  "shape_circle",
  "shape_magnifying_glass",
  "shape_circle_split",
  "shape_circle_solidus",
  "shape_ellipse_split",
  "shape_diamond_split",
  "shape_rectangle_split",
  "shape_ellipse",
  "shape_diamond",
  "shape_trapezium",
  "shape_semicircle",
  "shape_isosceles_triangle",
  "shape_kite",
  "shape_dart",
  "shape_circular_sector",
  "shape_cylinder",
  "shape_regular_polygon",
  "shape_star",
  "shape_cloud",
  "shape_starburst",
  "shape_signal",
  "shape_tape",
  "shape_rectangle_callout",
  "shape_ellipse_callout",
  "shape_cloud_callout",
  "shape_single_arrow",
  "shape_double_arrow",
  "matrix_node",
  "fit_node",
  "named_coordinates",
  "calc_coordinates",
  "graph_operation",
  "plot_operation",
  "plot_marks",
  "plot_marks_library",
  "to_operation",
  "edge_operation",
  "child_operation",
  "edge_from_parent_operation",
  "tree_layout_keys",
  "tree_level_styles",
  "tree_every_child_styles",
  "tree_anchor_keys",
  "tree_missing_child",
  "tree_auto_naming",
  "tree_deferred_hooks",
  "svg_operation",
  "let_operation",
  "decorate_operation",
  "decorate_option",
  "decoration_pathmorphing",
  "decoration_pathreplacing",
  "decoration_fractals",
  "decoration_shape_marks",
  "decoration_footprints",
  "decoration_shape_backgrounds",
  "keyword_ellipse",
  "keyword_arc",
  "keyword_grid",
  "keyword_to",
  "keyword_edge",
  "keyword_controls",
  "keyword_and",
  "svg_path",
  "svg_circle",
  "svg_text",
  "text_includegraphics",
  "text_tabular", // Source-backed LaTeX tabular and booktabs alignments.
  "text_math_fonts", // Literal mathcodes, genuine math alphabets, scoped bold math and class font substitutions.
  "text_math_symbol_fonts", // bbm, dsfont, bbold and pifont: \mathbbm, \mathds, bbold's \mathbb, \ding and \Pisymbol.
  "text_dirac_notation", // Fixed braket delimiters and scalable Bra/Ket with source-owned math.
  "text_font_packages", // TikZ documents' preamble text fonts: font packages read from a TeX installation and their options, families named by hand, T1/T2A, \familydefault.
  "beamer_scientific_notation", // Default decimal/scientific quantities and named units.
  "beamer_preformatted", // Bounded listings, alltt, verbatim, semiverbatim and \verb.
  "text_transform_boxes", // Source-backed graphicx transforms of text/math and paragraph boxes.
  "beamer_document_scan",
  "beamer_document_inspector", // Safe document-scoped theme, page, navigation, short-metadata and color-side edits.
  "beamer_list_templates", // Source-backed enumerate mini templates, list reveal and safe list conversion.
  "beamer_frame_shrink", // Stock shrink/squeeze arithmetic and body paint transforms.
  "beamer_frame_flow", // Measured headings, scoped macros, metadata and recursive frame/column/block flow.
  "beamer_titlepages", // Measured stock/modern titlepages, authored metadata and the default compilation date.
  "beamer_theme_colors", // Ordered preamble and scoped frame-local block color roles and aliases.
  "beamer_tcolorbox", // Ordinary unbroken standard-skin package boxes.
  "beamer_slide_manager", // Authored frame insertion, dependency-aware reorder with concrete effect checks, duplication, clipboard paste and deletion.
  "beamer_direct_resize", // Source-backed columns, image corners, and explicit vertical spacing.
  "beamer_builds", // Overlay inventory, canvas rule creation/removal, numeric timing, and boundary edits.
  "beamer_source_placeholders", // Bounded opaque content in frame, column, block and theorem flow.
  "beamer_hyperlinks",
  // Manual entries and stock Beamer templates, verified against LuaLaTeX.
  "beamer_manual_bibliography",
  "beamer_footnotes",
  "beamer_speaker_notes", // Presenter-only notes stay excluded at frame/column flow boundaries too.
  "beamer_float_captions",
  "beamer_frame_continuations",
  "beamer_overlay_pictures", // TikZ `overlay` pictures: empty boxes in the text, drawn over the page.
  "beamer_poster", // beamerposter page sizes, scaled font table and list registers.
  "beamer_text_encodings", // T1/T2A text fonts (fontenc, babel's Cyrillic languages), Russian hyphenation and spacing.
  "pdflatex_text_fonts", // OT1 text in Computer Modern, and lmodern's Type 1 fonts, with their TFM metrics, in TikZ documents and Beamer decks that name pdfLaTeX.
  "beamer_font_packages", // times, helvet, newtxtext, courier, mathptmx, txfonts, inconsolata under pdfLaTeX, read from a TeX installation (or the web app's copies).
  // pgfplots (design/pgfplots.md): linear axes evaluated and drawn, checked against a LuaLaTeX oracle.
  "pgfplots_axis",
  "pgfplots_ticks",
  "pgfplots_axis_descriptions",
  "pgfplots_axis_coordinates",
  "pgfplots_log_axes",
  "pgfplots_axis_lines",
  "pgfplots_addplot_coordinates",
  "pgfplots_addplot_expression",
  "pgfplots_addplot_table",
  "pgfplots_addplot_other_inputs",
  "pgfplots_addplot3",
  "pgfplots_legend",
  "pgfplots_plot_styles",
  "pgfplots_pgfplotsset",
  "pgfplots_bars",
  "pgfplots_area",
  "pgfplots_fill_between",
  "pgfplots_error_bars",
  "pgfplots_symbolic_coords",
  "pgfplots_nodes_near_coords",
  "pgfplots_document_lengths",
  "pgfplots_groupplots",
  "render_pipeline"
] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];
