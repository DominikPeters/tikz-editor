// Compact Beamer comparisons only. Use the same Cairo renderers as
// rsvg-convert and pdftocairo, without a PNG round trip on each side.
// Usage: beamer-raster renderer.svg probe.pdf page width height > pair.rgb
#include <librsvg/rsvg.h>
#include <poppler.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static void fail(const char *message) {
    fprintf(stderr, "%s\n", message);
    exit(1);
}

// Cairo ARGB32 over white is opaque, with the alpha byte in the high bits. Average
// 2x2 samples on white, the same box filter as the full comparison.
static void emit(cairo_t *cr, int width, int height) {
    cairo_surface_t *surface = cairo_get_target(cr);
    cairo_surface_flush(surface);
    if (cairo_status(cr) || cairo_surface_status(surface)) fail("Cairo rendering failed");
    const unsigned char *data = cairo_image_surface_get_data(surface);
    int stride = cairo_image_surface_get_stride(surface);
    unsigned char *line = g_malloc(3 * width);
    for (int y = 0; y < height; y++) {
        const uint32_t *a = (const uint32_t *)(data + 2 * y * stride);
        const uint32_t *b = (const uint32_t *)(data + (2 * y + 1) * stride);
        for (int x = 0; x < width; x++, a += 2, b += 2) {
            for (int c = 0; c < 3; c++) {
                int shift = 16 - 8 * c;
                unsigned sum = ((a[0] >> shift) & 255) + ((a[1] >> shift) & 255)
                             + ((b[0] >> shift) & 255) + ((b[1] >> shift) & 255);
                line[3 * x + c] = sum / 4;
            }
        }
        if (fwrite(line, 3, width, stdout) != (size_t)width) exit(1);
    }
    g_free(line);
    cairo_destroy(cr);
}

static cairo_t *canvas(int width, int height) {
    cairo_surface_t *surface = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, width * 2, height * 2);
    cairo_t *cr = cairo_create(surface);
    cairo_surface_destroy(surface);
    cairo_set_source_rgb(cr, 1, 1, 1);
    cairo_paint(cr);
    return cr;
}

int main(int argc, char **argv) {
    if (argc != 6) return 2;
    int page = atoi(argv[3]), width = atoi(argv[4]), height = atoi(argv[5]);
    if (page < 1 || width < 1 || height < 1 || width > 8192 || height > 8192) return 2;

    GError *error = NULL;
    char *uri = g_filename_to_uri(argv[2], NULL, &error);
    if (!uri) fail(error->message);
    PopplerDocument *pdf = poppler_document_new_from_file(uri, NULL, &error);
    g_free(uri);
    if (!pdf) fail(error->message);
    PopplerPage *p = poppler_document_get_page(pdf, page - 1);
    if (!p) fail("Missing PDF page");
    double w, h;
    poppler_page_get_size(p, &w, &h);
    // pdftocairo derives its pixel dimensions by rounding up after a
    // conversion through DPI. If this adds a row or column the box filter
    // is not exactly 2:1. Request the original PNG pipeline in that case.
    if (72.0 * (2 * width) / w * w / 72 > 2 * width ||
        72.0 * (2 * height) / h * h / 72 > 2 * height) return 3;

    RsvgHandle *svg = rsvg_handle_new_from_file(argv[1], &error);
    if (!svg) fail(error->message);
    cairo_t *cr = canvas(width, height);
    RsvgRectangle viewport = {0, 0, width * 2, height * 2};
    // Match rsvg-convert --keep-aspect-ratio, anchored at the top left.
    gboolean view;
    RsvgRectangle vb;
    rsvg_handle_get_intrinsic_dimensions(svg, NULL, NULL, NULL, NULL, &view, &vb);
    if (!view || vb.width <= 0 || vb.height <= 0) return 3;
    double scale = MIN(viewport.width / vb.width, viewport.height / vb.height);
    viewport.width = scale * vb.width;
    viewport.height = scale * vb.height;
    if (!rsvg_handle_render_document(svg, cr, &viewport, &error)) fail(error->message);
    emit(cr, width, height);
    g_object_unref(svg);

    cr = canvas(width, height);
    cairo_scale(cr, 2 * width / w, 2 * height / h);
    poppler_page_render(p, cr);
    emit(cr, width, height);
    g_object_unref(p);
    g_object_unref(pdf);
    return fflush(stdout) == 0 ? 0 : 1;
}
