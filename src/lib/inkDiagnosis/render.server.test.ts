import { createCanvas as pdfPage } from "canvas";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { buildInkFixtures } from "../../../scripts/ink-diagnosis-fixtures/index.mjs";
import { extractInkEvidence } from "./geometry";
import { cropProblemPdf, renderInkSheet } from "./render.server";
import { validateInkVisionInput } from "./vision.server";

const question = { page: 2, x: .1, y: .1, width: .3, height: .35 };
const passage = { ...question, page: 1 };
const secondColumn = { ...passage, x: .58 };

function documentBytes(firstColumn = "#dddddd") {
    const canvas = pdfPage(400, 600, "pdf");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 400, 600);
    ctx.fillStyle = firstColumn;
    ctx.fillRect(40, 60, 120, 210);
    ctx.fillStyle = "#00aa00";
    ctx.fillRect(232, 60, 120, 210);
    ctx.addPage();
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 400, 600);
    ctx.fillStyle = "#003399";
    ctx.fillRect(40, 60, 120, 210);
    ctx.fillStyle = "#000000";
    ctx.fillRect(250, 60, 70, 210);
    return new Uint8Array(canvas.toBuffer());
}

async function pixels(base64: string) {
    const image = await loadImage(Buffer.from(base64, "base64"));
    const context = createCanvas(image.width, image.height).getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
}

describe("teacher-approved image rendering", () => {
    it("separates pages, columns and printed context and never renders outside the chosen box", async () => {
        const bytes = documentBytes();
        const output = await cropProblemPdf(bytes, question, [passage, secondColumn]);
        expect(output?.pageRatio).toBeCloseTo(2 / 3);
        expect(output?.passagePngs).toHaveLength(2);
        const parts = [output!.png, ...output!.passagePngs!];
        for (const [index, color] of [[0,51,153], [221,221,221], [0,170,0]].entries()) {
            const { data, width, height } = await pixels(parts[index]);
            expect(width).toBeGreaterThan(400);
            expect(height).toBeLessThanOrEqual(1536);
            let wrong = 0;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i] !== color[0] || data[i+1] !== color[1] || data[i+2] !== color[2] || data[i+3] !== 255) wrong++;
            }
            expect(wrong).toBe(0);
        }
        expect(bytes.byteLength).toBeGreaterThan(0);
        expect(await cropProblemPdf(bytes, question, [passage, secondColumn])).toEqual(output);
    });

    it("omits an all-white question even if the neighboring passage has visible content", async () => {
        const bytes = documentBytes("#ffffff");
        expect(await cropProblemPdf(bytes, passage, [secondColumn])).toBeNull();
    });

    it("keeps the problem but omits the entire passage if any printed segment is white", async () => {
        const bytes = documentBytes("#ffffff");
        const problem = await cropProblemPdf(bytes, question);
        expect(problem?.png).toBeTruthy();
        for (const regions of [[passage], [secondColumn, passage], [passage, secondColumn]]) {
            expect(await cropProblemPdf(bytes, question, regions)).toEqual(problem);
        }
    });

    it("preserves a tiny visible mark at the far corner without treating a neighboring empty area as print", async () => {
        const page = pdfPage(400, 600, "pdf");
        const ctx = page.getContext("2d");
        ctx.fillStyle = "#333333";
        ctx.fillRect(159.5, 269.5, .5, .5);
        const bytes = new Uint8Array(page.toBuffer());
        const result = await cropProblemPdf(bytes, passage);
        expect(result?.png).toBeTruthy();
        expect(await cropProblemPdf(bytes, secondColumn)).toBeNull();
    });

    it("does not present an incomplete passage, including if just one block failed", async () => {
        const bytes = documentBytes();
        for (const boxes of [[passage, passage], [passage, question], [passage, { ...question, page: 3 }]]) {
            const result = await cropProblemPdf(bytes, question, boxes);
            expect(result).toHaveProperty("png");
            expect(result).not.toHaveProperty("passagePngs");
        }
    });

    it("rejects full pages, invalid or missing coordinates and malformed documents", async () => {
        const bytes = documentBytes();
        for (const patch of [{ page: 0 }, { page: 3 }, { width: 0 }, { height: 1 }, { width: NaN },
            { x: .95 }, { x: 0, y: 0, width: 1, height: 1 }]) {
            expect(await cropProblemPdf(bytes, { ...question, ...patch })).toBeNull();
        }
        expect(await cropProblemPdf(new Uint8Array(), question)).toBeNull();
        expect(await cropProblemPdf(new TextEncoder().encode("%PDF-1.4 invalid"), question)).toBeNull();
    });

    it("labels visible ink separately, strips replay metadata and fits the model's image contract", async () => {
        const item = buildInkFixtures()[0];
        const evidence = extractInkEvidence(item.drawings, item.region);
        const ink = await renderInkSheet(evidence);
        expect(ink).toBeTruthy();
        const other = structuredClone(evidence);
        for (const step of other.steps) {
            step.startedAt = 1;
            step.endedAt = 12;
            for (const part of step.fragments) part.completedAt = 1;
        }
        expect(await renderInkSheet(other)).toBe(ink);
        expect(validateInkVisionInput({
            inkPng: ink!, stepIds: evidence.steps.map(s => s.id), correctAnswer: 1, selectedAnswer: 2,
            answerType: "choice",
        })).toBe(true);
        const { width, height, data } = await pixels(ink!);
        expect(height).toBeGreaterThanOrEqual(65 * evidence.steps.length);
        expect(width).toBeLessThanOrEqual(1200);
        let gutter = 0, writing = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] > 64) continue;
            if ((i / 4) % width < 64) gutter++;
            else writing++;
        }
        expect(gutter).toBeGreaterThan(100);
        expect(writing).toBeGreaterThan(200);
    });

    it("withholds a truncated, oversized or unnumbered sheet", async () => {
        const item = buildInkFixtures()[0];
        const evidence = extractInkEvidence(item.drawings, item.region);
        expect(await renderInkSheet({ ...evidence, steps: [] })).toBeNull();
        expect(await renderInkSheet({ ...evidence, truncated: true })).toBeNull();
        expect(await renderInkSheet(evidence, .0001)).toBeNull();
        evidence.steps[0].id = 0;
        expect(await renderInkSheet(evidence)).toBeNull();
    });
});
