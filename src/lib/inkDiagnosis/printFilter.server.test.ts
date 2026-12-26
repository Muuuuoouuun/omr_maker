import { deflateSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { AnnotationMode, getDocument, ImageKind, OPS, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it, vi } from "vitest";
import { makePrintFilter } from "./printFilter.server";

const width = 120, height = 80;

function fixture(x = 160, y = 10) {
    const matrix = [40, 0, 0, 30, x, y];
    const ops = [OPS.save, OPS.transform, OPS.dependency, OPS.paintImageXObject, OPS.restore];
    const args: unknown[] = [null, matrix, ["photo"], ["photo", 1000, 801], null];
    const getOperatorList = vi.fn(async () => ({ fnArray: ops, argsArray: args }));
    const photo: Record<string, unknown> = {
        kind: ImageKind.RGB_24BPP, width: 1000, height: 801, data: { byteLength: 1000 * 801 * 3 },
    };
    const page = {
        getOperatorList, rotate: 0, objs: { has: () => true, get: () => photo },
    } as unknown as PDFPageProxy;
    const ctx = createCanvas(width, height).getContext("2d");
    ctx.setTransform(1, 0, 0, -1, 0, height);
    const build = () => makePrintFilter(page, ctx, width, height);
    async function paint() {
        const filter = await build();
        if (!filter) return true;
        for (const i of [0, 1]) expect(filter(i)).toBe(true);
        ctx.transform(40, 0, 0, 30, x, y);
        expect(filter(2)).toBe(true);
        const draw = filter(3);
        expect(filter(4)).toBe(true);
        return draw;
    }
    return { matrix, ops, args, photo, getOperatorList, page, ctx, build, paint };
}

describe("offscreen print images", () => {
    it("keeps the four-pixel safety band, touching images and partially visible content", async () => {
        for (const [x, y] of [[-44, 0], [124, 0], [0, 84], [0, -34], [119, 5], [-15, 0], [10, 10]]) {
            expect(await fixture(x, y).paint()).toBe(true);
        }
        for (const [x, y] of [[-45, 0], [125, 0], [0, 85], [0, -35]]) {
            expect(await fixture(x, y).paint()).toBe(false);
        }
    });

    it("scans once per page, including concurrent and repeated vector-only crops", async () => {
        const vector = fixture();
        vector.ops[3] = OPS.showText;
        expect(await Promise.all([vector.build(), vector.build()])).toEqual([undefined, undefined]);
        expect(await vector.build()).toBeUndefined();
        expect(vector.getOperatorList).toHaveBeenCalledExactlyOnceWith({ annotationMode: AnnotationMode.DISABLE });
        const image = fixture();
        const other = createCanvas(width, height).getContext("2d");
        const [a, b] = await Promise.all([image.build(), makePrintFilter(image.page, other, width, height)]);
        expect(a).toBeTypeOf("function");
        expect(b).not.toBe(a);
        expect(image.getOperatorList).toHaveBeenCalledTimes(1);
    });

    it("never filters after encountering a mask, group, custom graphics state or form", async () => {
        for (const op of [OPS.beginGroup, OPS.beginAnnotation, OPS.setGState, OPS.paintImageMaskXObject,
            OPS.beginMarkedContentProps, OPS.paintFormXObjectBegin, OPS.setFillTransparent]) {
            const f = fixture();
            f.ops.unshift(op);
            f.args.unshift(null);
            expect(await f.build()).toBeUndefined();
        }
    });

    it("preserves small images, inline images, masks and malformed operation sequences", async () => {
        for (const op of [OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat]) {
            const f = fixture();
            f.ops[3] = op;
            expect(await f.build()).toBeUndefined();
        }
        for (const [index, args] of [
            [3, ["photo", 1000, 800]], [3, ["photo", 5000, 5000]], [3, []], [3, null],
            [2, ["other"]], [1, [40, 1, 0, 30, 160, 10]], [1, [40, 0, 0, 0, 160, 10]],
            [1, [40, 0, 0, 30, NaN, 10]], [1, [40, 0, 0, 30, , 10]],
        ] as const) {
            const f = fixture();
            f.args[index] = args;
            expect(await f.build()).toBeUndefined();
        }
        const f = fixture();
        f.ops.pop();
        expect(await f.build()).toBeUndefined();
    });

    it("keeps unverified or translucent images, mismatched transforms and unexpected display state", async () => {
        for (const change of [{ smask: true }, { bitmap: {} }, { mask: {} }, { kind: ImageKind.RGBA_32BPP },
            { height: 99 }, { data: null }]) {
            const f = fixture();
            Object.assign(f.photo, change);
            expect(await f.paint()).toBe(true);
        }
        const mismatch = fixture();
        mismatch.matrix[4] += 2;
        expect(await mismatch.paint()).toBe(true);
        const transparent = fixture();
        transparent.ctx.globalAlpha = .5;
        expect(await transparent.paint()).toBe(true);
        const rotated = fixture();
        rotated.ctx.rotate(.5);
        expect(await rotated.paint()).toBe(true);
        const noSave = fixture();
        expect((await noSave.build())?.(3)).toBe(true);
    });

    it("falls back when PDF.js fails or the image is not resolved", async () => {
        const f = fixture();
        f.getOperatorList.mockRejectedValueOnce(new Error("no list"));
        expect(await f.build()).toBeUndefined();
        const g = fixture();
        vi.spyOn(g.page.objs, "has").mockReturnValue(false);
        expect(await g.paint()).toBe(true);
        const h = fixture();
        vi.spyOn(h.page.objs, "get").mockImplementation(() => { throw new Error("unresolved"); });
        expect(await h.paint()).toBe(true);
    });
});

// A vector rectangle and a raster on the opposite side of a real
// one-page PDF. No official test paper or student work is part of this test.
function printedSheet(masked: boolean) {
    const image = deflateSync(Buffer.alloc(1000 * 801 * 3, 80));
    const content = "0 0 1 rg 10 10 40 30 re f\nq 80 0 0 60 200 10 cm /Photo Do Q\n";
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 80] /Resources << /XObject << /Photo 4 0 R >> >> /Contents 5 0 R >>",
        "<< /Type /XObject /Subtype /Image /Width 1000 /Height 801 /ColorSpace /DeviceRGB /BitsPerComponent 8 "
            + (masked ? "/SMask 6 0 R " : "")
            + "/Filter /FlateDecode /Length " + image.length + " >>\nstream\n" + image.toString("latin1") + "\nendstream",
        "<< /Length " + content.length + " >>\nstream\n" + content + "endstream",
    ];
    if (masked) {
        const mask = deflateSync(Buffer.alloc(1000 * 801, 128));
        objects.push("<< /Type /XObject /Subtype /Image /Width 1000 /Height 801 /ColorSpace /DeviceGray "
            + "/BitsPerComponent 8 /Filter /FlateDecode /Length " + mask.length + " >>\nstream\n"
            + mask.toString("latin1") + "\nendstream");
    }
    let bytes = "%PDF-1.7\n";
    const table = ["0000000000 65535 f "];
    for (const [index, body] of objects.entries()) {
        table.push(String(bytes.length).padStart(10, "0") + " 00000 n ");
        bytes += String(index + 1) + " 0 obj\n" + body + "\nendobj\n";
    }
    const start = bytes.length;
    bytes += "xref\n0 " + table.length + "\n" + table.join("\n") + "\ntrailer\n<< /Size "
        + table.length + " /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF\n";
    return new Uint8Array(Buffer.from(bytes, "latin1"));
}

it.each([false, true])("preserves PDF.js pixels for hidden, partial and visible rasters (soft mask %s)", async masked => {
    const task = getDocument({ data: printedSheet(masked), useWorkerFetch: false, useWasm: false, stopAtErrors: true });
    try {
        const doc = await task.promise;
        const page = await doc.getPage(1);
        // PDF.js resolves the inspection and display dependencies separately.
        // Wait here to exercise the eligible path deterministically. Production
        // retains the paint if the image has not finished decoding.
        const list = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
        const [id] = list.argsArray[list.fnArray.indexOf(OPS.paintImageXObject)];
        await new Promise<void>(resolve => page.objs.get(id, () => resolve()));
        for (const offset of [0, 110, 180]) {
            let skipped = 0;
            async function render(optimize: boolean) {
                const canvas = createCanvas(width, height);
                const filter = optimize && await makePrintFilter(page, canvas.getContext("2d"), width, height);
                await page.render({
                    canvas: canvas as unknown as HTMLCanvasElement,
                    viewport: page.getViewport({ scale: 1 }), annotationMode: AnnotationMode.DISABLE,
                    transform: [1, 0, 0, 1, -offset, 0],
                    operationsFilter: filter ? i => {
                        const keep = filter(i);
                        if (!keep) skipped++;
                        return keep;
                    } : undefined,
                }).promise;
                return canvas.encodeSync("png");
            }
            expect((await render(true)).equals(await render(false))).toBe(true);
            expect(skipped).toBe(!masked && offset === 0 ? 1 : 0);
        }
    } finally {
        await task.destroy();
    }
});
