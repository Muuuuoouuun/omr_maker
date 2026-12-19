import "next/dist/compiled/server-only";
import type { SKRSContext2D } from "@napi-rs/canvas";
import type { PDFPageProxy } from "pdfjs-dist";

type Candidate = {
    id: string;
    width: number;
    height: number;
    scaleX: number;
    scaleY: number;
    x: number;
    y: number;
};
type PageImages = { images: Map<number, Candidate>; rgb: number };
type Matrix = ReturnType<SKRSContext2D["getTransform"]>;

// Page proxies belong to a single document. A vector-only page also gets
// one cached decision, even when several passage crops use it concurrently.
const scans = new WeakMap<PDFPageProxy, Promise<PageImages | undefined>>();
const BUFFER = 4; // PDF.js snaps image boundaries to device pixels.

async function inspectPage(page: PDFPageProxy): Promise<PageImages | undefined> {
    const { AnnotationMode, OPS, ImageKind } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Match the display intent and annotation mode used by cropProblemPdf.
    const { fnArray: ops, argsArray: args } = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
    if (!Array.isArray(ops) || !Array.isArray(args) || ops.length !== args.length || !ops.includes(OPS.paintImageXObject)) {
        return undefined;
    }

    // Stop at the first operation that may switch rendering surfaces, use
    // masks or alter composition. No attempt to track nested graphics state.
    const stop = new Set<number>([
        OPS.beginGroup, OPS.endGroup, OPS.beginAnnotation, OPS.endAnnotation,
        OPS.paintFormXObjectBegin, OPS.paintFormXObjectEnd, OPS.beginMarkedContent,
        OPS.beginMarkedContentProps, OPS.endMarkedContent, OPS.setGState,
        OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat,
        OPS.paintSolidColorImageMask, OPS.setFillTransparent, OPS.setStrokeTransparent,
    ]);
    const images = new Map<number, Candidate>();
    for (let i = 0; i < ops.length; i++) {
        if (stop.has(ops[i])) break;
        // Only the exact, isolated q cm /Image Do Q sequence of a flat print.
        // Never omit dependencies, masks, form XObjects, inline images or text.
        if (ops[i] !== OPS.paintImageXObject || ops[i - 3] !== OPS.save || ops[i - 2] !== OPS.transform
            || ops[i - 1] !== OPS.dependency || ops[i + 1] !== OPS.restore) continue;
        const image = args[i], dependency = args[i - 1], matrix = args[i - 2];
        if (!Array.isArray(image) || image.length !== 3 || !Array.isArray(dependency) || dependency.length !== 1
            || !Array.isArray(matrix) || matrix.length !== 6 || !Array.from(matrix).every(Number.isFinite)) continue;
        const [id, width, height] = image;
        const [scaleX, b, c, scaleY, x, y] = matrix;
        if (typeof id !== "string" || !id || dependency[0] !== id
            || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
            || width * height <= 800_000 || width * height > 16_000_000
            || b !== 0 || c !== 0 || !(scaleX > 0 && scaleY > 0)) continue;
        images.set(i, { id, width, height, scaleX, scaleY, x, y });
    }
    return images.size ? { images, rgb: ImageKind.RGB_24BPP } : undefined;
}

function simple(m: Matrix) {
    return m.b === 0 && m.c === 0 && m.a > 0 && m.d < 0
        && [m.a, m.d, m.e, m.f].every(n => Number.isFinite(n) && Math.abs(n) <= 32_768);
}

/**
 * Skip resampling only for a proven off-canvas, opaque RGB image. The
 * current canvas transform maps the PDF image's unit square to the crop.
 * Any uncertainty keeps the original PDF.js paint operation.
 */
export async function makePrintFilter(
    page: PDFPageProxy, ctx: SKRSContext2D, width: number, height: number,
): Promise<((i: number) => boolean) | undefined> {
    if (page.rotate !== 0 || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
        || width <= 0 || height <= 0 || ctx.canvas.width !== width || ctx.canvas.height !== height) return undefined;
    let scan = scans.get(page);
    if (!scan) {
        scan = inspectPage(page).catch(() => undefined);
        scans.set(page, scan);
    }
    const found = await scan;
    if (!found) return undefined;
    const { images, rgb } = found;
    let before: Matrix | undefined;
    let next = -1;
    return i => {
        try {
            if (images.has(i + 3)) {
                before = ctx.getTransform();
                next = i + 3;
            }
            if (i !== next || !before) return true;
            const base = before;
            before = undefined;
            const image = images.get(i);
            if (!image || !simple(base) || ctx.globalAlpha !== 1 || ctx.globalCompositeOperation !== "source-over"
                || ctx.filter !== "none" || ctx.shadowBlur || ctx.shadowOffsetX || ctx.shadowOffsetY) return true;
            const m = ctx.getTransform();
            // An operator list and a render may be prepared independently.
            // Confirm that their transforms agree at the actual paint index.
            if (!simple(m) || Math.abs(m.a - base.a * image.scaleX) > .01 || Math.abs(m.d - base.d * image.scaleY) > .01
                || Math.abs(m.e - (base.e + base.a * image.x)) > .01 || Math.abs(m.f - (base.f + base.d * image.y)) > .01) return true;
            if (m.e + m.a >= -BUFFER && m.e <= width + BUFFER
                && m.f >= -BUFFER && m.f + m.d <= height + BUFFER) return true;
            // Alpha and masked images can have effects beyond their bounds.
            // Consult the resolved dependency only once it is ready to paint.
            const obj = page.objs.has(image.id) && page.objs.get(image.id);
            return !obj || obj.kind !== rgb || obj.width !== image.width || obj.height !== image.height
                || obj.data?.byteLength !== image.width * image.height * 3 || !!(obj.bitmap || obj.mask || obj.smask);
        } catch {
            before = undefined;
            return true;
        }
    };
}
