import { describe, expect, it } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import { buildRasterPdfFromJpegPages, drawPdfDrawingsToCanvas } from "@/lib/annotatedPdfExport";
import { normalizedEraserSize } from "./drawingPath";

async function blobText(blob: Blob): Promise<string> {
    return new TextDecoder("latin1").decode(await blob.arrayBuffer());
}

describe("annotated PDF export", () => {
    it.each([
        { width: 1024, height: 1448, y: .211, retained: true },
        { width: 390, height: 552, y: .216, retained: false },
    ])("projects an eraser captured at $width CSS px to a separately scaled PDF", ({ width, height, y, retained }) => {
        const ctx = createCanvas(1190, 1684).getContext("2d");
        const points = (py: number) => [{ x: .25, y: py }, { x: .35, y: py }];
        const pen = JSON.stringify({ mode: "pen", width: 2, points: points(.2) });
        const eraser = JSON.stringify({
            mode: "eraser", width: 22, points: points(y), eraserSize: normalizedEraserSize(22, { width, height }),
        });
        drawPdfDrawingsToCanvas(ctx as unknown as CanvasRenderingContext2D, [pen, eraser], 1190, 1684, 2);
        expect(ctx.getImageData(357, 337, 1, 1).data[3]).toBe(retained ? 255 : 0);
        expect(ctx.getTransform().a).toBe(1);
    });

    it("erases to the actual turning point of a pixel swipe and preserves legacy smoothing", () => {
        const pen = JSON.stringify({ mode: "pen", width: 2, points: [{ x: .325, y: .3 }, { x: .338, y: .3 }] });
        const swipe = { mode: "eraser", width: 22, points: [.25, .34, .25].map(x => ({ x, y: .3 })) };
        const alpha = (normalized: boolean) => {
            const ctx = createCanvas(1000, 1400).getContext("2d");
            const eraserSize = normalized ? normalizedEraserSize(22, { width: 1000, height: 1400 }) : undefined;
            const paths = [pen, JSON.stringify({ ...swipe, eraserSize })];
            drawPdfDrawingsToCanvas(ctx as unknown as CanvasRenderingContext2D, paths, 1000, 1400);
            return ctx.getImageData(332, 420, 1, 1).data[3];
        };
        expect(alpha(false)).toBe(255);
        expect(alpha(true)).toBe(0);
    });

    it("builds a raster PDF container from JPEG page bytes", async () => {
        const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
        const blob = buildRasterPdfFromJpegPages([
            {
                jpegBytes,
                imageWidth: 2,
                imageHeight: 2,
                pageWidth: 100,
                pageHeight: 120,
            },
        ]);

        const pdf = await blobText(blob);

        expect(blob.type).toBe("application/pdf");
        expect(pdf.startsWith("%PDF-1.4")).toBe(true);
        expect(pdf).toContain("/Type /Catalog");
        expect(pdf).toContain("/Type /Page");
        expect(pdf).toContain("/Filter /DCTDecode");
        expect(pdf).toContain("/MediaBox [0 0 100.00 120.00]");
        expect(pdf.trim().endsWith("%%EOF")).toBe(true);
    });

    it("requires at least one rendered page", () => {
        expect(() => buildRasterPdfFromJpegPages([])).toThrow("At least one page is required");
    });
});
