import "next/dist/compiled/server-only";

import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { join } from "node:path";
import type { QuestionPdfRegion } from "@/types/omr";
import type { InkEvidence } from "./types";
import { MAX_PROBLEM_PDF_BYTES } from "./limits";
import { makePrintFilter } from "./printFilter.server";
import { createPrintEvidenceIndex, type MatchPrint, type PrintImage } from "./printEvidence.server";
import { inkRegionsOverlap, isSafeInkRegion } from "./geometry";

const A4_RATIO = 595.28 / 841.89;

// Vector digits stay identical on serverless hosts without any installed fonts.
// They live in a separate gutter, never over the student's expression.
const DIGITS = [
    "1111110", "0110000", "1101101", "1111001", "0110011",
    "1011011", "1011111", "1110000", "1111111", "1111011",
];
const SEGMENTS = [
    [0,0,8,0], [8,0,8,8], [8,8,8,16], [0,16,8,16], [0,8,0,16], [0,0,0,8], [0,8,8,8],
];

function numberInMargin(ctx: SKRSContext2D, id: number, x: number, y: number) {
    const digits = String(id);
    ctx.save();
    ctx.translate(x - (digits.length === 1 ? 4 : 11), y - 8);
    ctx.strokeStyle = "#25526e";
    ctx.lineWidth = 2.6;
    for (const digit of digits) {
        ctx.beginPath();
        SEGMENTS.forEach(([x1, y1, x2, y2], index) => {
            if (DIGITS[Number(digit)][index] === "1") {
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
            }
        });
        ctx.stroke();
        ctx.translate(14, 0);
    }
    ctx.restore();
}

/** Rasterize only the visible student ink. No encoded PDF, timing, path strings or metadata leave the server. */
export async function renderInkSheet(evidence: InkEvidence, pageRatio = A4_RATIO): Promise<string | null> {
    const { steps, truncated } = evidence;
    if (truncated || !steps.length || steps.length > 24 || !Number.isFinite(pageRatio) || pageRatio <= 0) return null;
    const pageWidth = 595.28, pageHeight = pageWidth / pageRatio;
    const margin = 64;
    const rowWidth = Math.max(...steps.map(step => step.bounds.width * pageWidth));
    const scale = Math.min(4, 1040 / Math.max(rowWidth, 1));
    const width = Math.max(400, margin + Math.ceil(rowWidth * scale) + 44);
    const heights = steps.map(step => Math.max(65, Math.ceil(step.bounds.height * pageHeight * scale) + 38));
    const height = heights.reduce((sum, h) => sum + h, 0);
    if (!Number.isFinite(width + height) || height > 4096 || width * height > 4_000_000) return null;
    const ctx = createCanvas(width, height).getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#eaf2f7";
    ctx.fillRect(0, 0, margin, height);
    ctx.lineJoin = ctx.lineCap = "round";
    let top = 0;
    for (const [index, { bounds, fragments, id }] of steps.entries()) {
        if (!Number.isInteger(id) || id < 1 || id > 24) return null;
        const y = top + heights[index] / 2;
        numberInMargin(ctx, id, margin / 2, y);
        ctx.strokeStyle = "#101c29";
        ctx.fillStyle = "#101c29";
        for (const fragment of fragments) {
            if (!fragment.points.length) continue;
            ctx.beginPath();
            ctx.lineWidth = Math.max(1.8, Math.min(10, (fragment.width ?? 1.7) * scale * .75));
            for (const [i, p] of fragment.points.entries()) {
                const px = margin + 22 + (p.x - bounds.x) * pageWidth * scale;
                const py = y + (p.y - bounds.y - bounds.height / 2) * pageHeight * scale;
                if (i === 0) {
                    ctx.moveTo(px, py);
                    if (fragment.points.length === 1) {
                        ctx.arc(px, py, ctx.lineWidth / 2, 0, Math.PI * 2);
                        ctx.fill();
                    }
                } else ctx.lineTo(px, py);
            }
            if (fragment.points.length > 1) ctx.stroke();
        }
        top += heights[index];
        ctx.fillStyle = "#cedfe8";
        ctx.fillRect(0, top - 1, width, 1);
    }
    // Keep the bounded bitmap and encoder in the same lifetime. Queuing native
    // encode jobs for short-lived sheets crashed Node under repeated GC.
    return ctx.canvas.encodeSync("png").toString("base64");
}

export type ProblemCrop = { png: string; pageRatio: number; passagePngs?: string[]; matchPrint?: MatchPrint };

// Missing, non-embedded fonts can leave a successfully rendered crop blank.
// Skia's raw RGBA is premultiplied: pure white over paper has R = G = B = A,
// including transparent pixels. Stop at the first visible mark, even a tiny one.
function hasVisiblePrint(pixels: Uint8Array): boolean {
    for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3];
        if (pixels[i] < alpha || pixels[i + 1] < alpha || pixels[i + 2] < alpha) return true;
    }
    return false;
}

/** One document per request, with no shared data or whole-page fallback. */
export async function cropProblemPdf(
    bytes: Uint8Array, region: QuestionPdfRegion, passageRegions: QuestionPdfRegion[] = [], locate = false,
): Promise<ProblemCrop | null> {
    if (!isSafeInkRegion(region) || bytes.byteLength > MAX_PROBLEM_PDF_BYTES || !bytes.byteLength) return null;
    const includePassages = passageRegions.length > 0 && passageRegions.length <= 3
        && passageRegions.every((r, i) => isSafeInkRegion(r) && !inkRegionsOverlap(r, region)
            && !passageRegions.slice(0, i).some(other => inkRegionsOverlap(other, r)));

    // Destroying PDF.js during startup can leave its loading promise pending
    // and reject outside the caller. Bound the response independently and let
    // the job clean up once its current asynchronous operation settles.
    const budget = includePassages ? 15_000 : 8_000;
    const deadline = performance.now() + budget;
    const timeout = Promise.withResolvers<null>();
    const timer = setTimeout(() => timeout.resolve(null), budget);
    let closed = false;
    const expired = () => closed || performance.now() >= deadline;
    try {
        const job = renderProblemPdf(bytes, region, includePassages ? passageRegions : [], expired, locate);
        const result = await Promise.race([job, timeout.promise]);
        return expired() ? null : result;
    } catch {
        return null;
    } finally {
        closed = true;
        clearTimeout(timer);
    }
}

async function renderProblemPdf(
    bytes: Uint8Array, region: QuestionPdfRegion, passageRegions: QuestionPdfRegion[], expired: () => boolean, locate: boolean,
): Promise<ProblemCrop | null> {
    const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
    if (expired()) return null;
    const dir = join(process.cwd(), "node_modules", "pdfjs-dist");
    const task = pdf.getDocument({
        data: new Uint8Array(bytes),
        useWorkerFetch: false, enableXfa: false, useWasm: false, useSystemFonts: false, disableFontFace: true,
        // PDF.js requires a literal trailing slash, including on Windows.
        cMapUrl: join(dir, "cmaps") + "/", cMapPacked: true,
        standardFontDataUrl: join(dir, "standard_fonts") + "/",
        maxImageSize: 16_000_000, canvasMaxAreaInBytes: 64_000_000, stopAtErrors: true,
        verbosity: pdf.VerbosityLevel.ERRORS,
    });
    try {
        const doc = await task.promise;
        const index = locate ? createPrintEvidenceIndex() : undefined;
        // PDF.js reuses page proxies, fonts and decoded resources within this document.
        // Render one bounded canvas at a time so long reading passages cannot spike memory.
        async function crop({ page, x, y, width, height }: QuestionPdfRegion, image: PrintImage = "question") {
            const passage = image !== "question";
            if (expired() || page > doc.numPages) return null;
            const source = await doc.getPage(page);
            if (expired()) return null;
            const size = source.getViewport({ scale: 1 });
            const pageRatio = size.width / size.height;
            if (!(pageRatio >= .3 && pageRatio <= 3) || ![size.width, size.height].every(n => n >= 40 && n <= 7200)) return null;
            const scale = Math.min(4, (passage ? 900 : 1120) / (width * size.width),
                1536 / (height * size.height), 4800 / Math.max(size.width, size.height));
            const viewport = source.getViewport({ scale });
            // Round inwards to ensure no neighbouring pixels can enter the selected question.
            const left = Math.ceil(viewport.width * x), top = Math.ceil(viewport.height * y);
            const w = Math.floor(viewport.width * (x + width)) - left;
            const h = Math.floor(viewport.height * (y + height)) - top;
            if (w < 40 || h < 32) return null;
            const canvas = createCanvas(w, h);
            const operationsFilter = await makePrintFilter(source, canvas.getContext("2d"), w, h);
            if (expired()) return null;
            await source.render({
                viewport, operationsFilter, canvas: canvas as unknown as HTMLCanvasElement,
                transform: [1, 0, 0, 1, -left, -top], annotationMode: pdf.AnnotationMode.DISABLE,
            }).promise;
            if (expired()) return null;
            const pixels = canvas.data();
            if (!hasVisiblePrint(pixels)) return null;
            if (index) await index.add(source, viewport, { left, top, width: w, height: h }, image, pixels);
            if (expired()) return null;
            const png = canvas.encodeSync("png");
            return png.byteLength > 1_500_000 ? null : { png: png.toString("base64"), pageRatio };
        }
        const problem = await crop(region);
        if (!problem) return null;
        const passagePngs: string[] = [];
        for (const box of passageRegions) {
            const result = await crop(box, (passagePngs.length + 1) as 1 | 2 | 3).catch(() => null);
            if (!result) return problem; // Never label a partial passage as complete.
            passagePngs.push(result.png);
        }
        const matchPrint = index?.finish();
        return { ...problem, ...(passagePngs.length && { passagePngs }), ...(matchPrint && { matchPrint }) };
    } finally {
        await task.destroy().catch(() => {});
    }
}
