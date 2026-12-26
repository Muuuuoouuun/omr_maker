import { expect, it, vi } from "vitest";
import { reusePrintedCrop } from "@/lib/inkDiagnosis/paperCache.server";
import { benchmarkPreparation } from "./benchmark-preparation.mjs";

const region = { page: 1, x: .1, y: .15, width: .35, height: .25 };
const sample = {
    bytes: new Uint8Array([1, 2, 3]), region, passages: [{ ...region, page: 2 }],
    drawings: { previous: "original", current: "retake" },
    reference: {
        subject: "korean", problemPng: "question", passagePngs: ["passage"],
        inkPng: "retake", previous: { inkPng: "original" },
    },
};

function renderer() {
    return {
        reusePrintedCrop,
        cropProblemPdf: vi.fn(async () => ({
            png: "question", passagePngs: ["passage"], pageRatio: .7, matchPrint: vi.fn(),
        })),
        extractInkEvidence: vi.fn((sheet: string) => sheet),
        renderInkSheet: vi.fn(async (ink: string) => ink),
    };
}

it("times exactly one print render per preview pair and always prepares both sets of handwriting", async () => {
    const app = renderer();
    const summary = await benchmarkPreparation(app, [sample]);
    expect(summary).toMatchObject({ samples: 1, rounds: 5, comparisons: 5 });
    // One unmeasured warmup, then five pairs with independent session generations.
    expect(app.cropProblemPdf).toHaveBeenCalledTimes(6);
    expect(app.cropProblemPdf).toHaveBeenCalledWith(sample.bytes, region, sample.passages, true);
    expect(app.extractInkEvidence).toHaveBeenCalledTimes(22);
    expect(app.renderInkSheet).toHaveBeenCalledTimes(22);
});

it("rejects speed measurements if the repeated request uses different handwriting", async () => {
    const app = renderer();
    app.renderInkSheet.mockImplementation(async ink => app.renderInkSheet.mock.calls.length === 5 ? "wrong" : ink);
    await expect(benchmarkPreparation(app, [sample])).rejects.toThrow();
    expect(app.renderInkSheet).toHaveBeenCalledTimes(6);
});

it("rejects a substituted passage even when the shape and passage count match", async () => {
    const wrong = { ...sample, reference: { ...sample.reference, passagePngs: ["other"] } };
    await expect(benchmarkPreparation(renderer(), [wrong])).rejects.toThrow();
});
