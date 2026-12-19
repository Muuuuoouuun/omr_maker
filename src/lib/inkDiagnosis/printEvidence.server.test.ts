import { createCanvas } from "canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import { describe, expect, it, vi } from "vitest";
import { createPrintEvidenceIndex, type MatchPrint } from "./printEvidence.server";
import { cropProblemPdf } from "./render.server";

const view = { width: 800, height: 500, transform: [1, 0, 0, -1, 0, 500] };
const crop = { left: 50, top: 70, width: 300, height: 120 };
const unknown = { status: "unverified" } as const;
const english = "Different paths led home";
const korean = "서로 다른 길을 걸었다";

function item(str: string, x = 80, y = 100, width = 120): TextItem {
    return { str, width, height: 10, dir: "ltr", fontName: "regular", hasEOL: false, transform: [10, 0, 0, 10, x, 500 - y] };
}

function page(items: TextItem[], pageNumber = 1) {
    const content: TextContent = {
        lang: null, items, styles: { regular: { ascent: .8, descent: -.2, vertical: false, fontFamily: "serif" } },
    };
    return { pageNumber, getTextContent: vi.fn(async () => content) };
}

async function build(items: TextItem[]) {
    const index = createPrintEvidenceIndex();
    await index.add(page(items), view, crop, "question");
    return index.finish();
}

it("locates a two-line English contrast longer than 80 characters only when the full clause is unique", async () => {
    const first = "the assistant did not simply record a date,";
    const second = "but also explained the reason for the delay";
    const quote = first + " " + second;
    const match = await build([item(first), item(second, 80, 118)]);
    expect(match?.("“" + quote + "”와 맞지 않아요.", "english")).toMatchObject({
        status: "verified", quote, boxes: [{}, {}],
    });
    expect(match?.("“" + quote + " today”", "english")).toEqual(unknown);
    const long = quote + " and suggested a different date for the following meeting";
    const extended = await build([item(long)]);
    expect(extended?.("“" + long + "”", "english")).toEqual(unknown);
});

function verify(match: MatchPrint | undefined, quote: string) {
    return match?.("본문에는 “" + quote + "”라고 쓰여 있다.", "english") ?? unknown;
}

describe("printed citation evidence", () => {
    it("compares a complete visible option without treating a new claim as a copy", async () => {
        const match = await build([item("② 골목이 이미 환해서"), item("③ They recorded at the library.", 80, 118),
            item("④ He owned the", 80, 136), item("camera.", 84, 154)]);
        for (const text of ["골목이 이미 환해서", "② 골목이이미환해서", "they recorded at the library", "He owned the camera."]) {
            expect(match?.isBareChoice?.(text)).toBe(true);
        }
        for (const text of ["골목이 이미 환해서가 아님", "they recorded at the library X", "He owned the", "camera", "③"]) {
            expect(match?.isBareChoice?.(text)).toBe(false);
        }
    });

    it("never treats a passage list, a cut option or a passage-like opening as the student's copied choice", async () => {
        const idx = createPrintEvidenceIndex();
        await idx.add(page([item("② 바다 근처에서", 290, 110), item("3명이 다녀왔다"), item("3.14 kilometers", 60, 150)]),
            view, crop, "question");
        await idx.add(page([item("④ Only close friends came.")], 2), view, crop, 1);
        const match = idx.finish();
        expect(match).toBeDefined();
        for (const text of ["바다 근처에서", "명이 다녀왔다", "14 kilometers", "only close friends came"]) {
            expect(match?.isBareChoice?.(text)).toBeFalsy();
        }
    });

    it("indexes a page once for simultaneous, independently scaled approved crops", async () => {
        const source = page([
            item(english), item(korean, 420, 150), item("Unapproved unrelated text", 400, 260),
            item("A partially cut sentence", 330, 140), item("Text above the upper edge", 75, 72),
            item("Text below the lower edge", 75, 189),
        ], 7);
        const idx = createPrintEvidenceIndex();
        await Promise.all([
            idx.add(source, view, crop, "question"),
            idx.add(source, { width: 1600, height: 1000, transform: [2, 0, 0, -2, 0, 1000] },
                { left: 801, top: 211, width: 501, height: 215 }, 1),
        ]);
        expect(source.getTextContent).toHaveBeenCalledTimes(1);
        const match = idx.finish();
        expect(idx.finish()).toBeUndefined();
        expect(verify(match, english)).toEqual({
            status: "verified", quote: english, image: "question",
            boxes: [{ x: .1, y: 22 / 120, width: .4, height: 10 / 120 }],
        });
        const explanation = "메모 ‘같은 길’과 원문의 “서로 다른 길을 걸었다”가 다릅니다.";
        const result = match?.(explanation, "korean");
        expect(result).toEqual({
            status: "verified", quote: korean, image: 1,
            boxes: [{ x: 39 / 501, y: 73 / 215, width: 240 / 501, height: 20 / 215 }],
        });
        expect(JSON.stringify({ match })).toBe("{}");
        for (const outside of ["Unapproved unrelated text", "A partially cut sentence", "Text above the upper edge", "Text below the lower edge"]) {
            expect(verify(match, outside)).toEqual(unknown);
        }
        if (result?.status === "verified") result.boxes[0].x = NaN;
        expect(match?.(explanation, "korean")).toMatchObject({ boxes: [{ x: 39 / 501 }] });
    });

    it.each([
        { transform: [0, 1, 1, 0, -300, 20], expected: { x: 48 / 300, y: 30 / 120, width: 10 / 300, height: 50 / 120 } },
        { transform: [-1, 0, 0, 1, 270, -300], expected: { x: 90 / 300, y: 28 / 120, width: 50 / 300, height: 10 / 120 } },
        { transform: [0, -1, -1, 0, 500, 240], expected: { x: 42 / 300, y: 40 / 120, width: 10 / 300, height: 50 / 120 } },
    ])("rotates and translates rendered lines in the actual viewport $transform", async ({ transform, expected }) => {
        const idx = createPrintEvidenceIndex();
        await idx.add(page([item(english, 80, 100, 50)]), { ...view, transform }, crop, 2);
        expect(verify(idx.finish(), english)).toEqual({ status: "verified", quote: english, image: 2, boxes: [expected] });
    });

    it("matches NFKC, collapsed whitespace and a real Hangul word broken over lines", async () => {
        const match = await build([
            item("자료의  핵심을 파악"), item("하지 못한 것은", 80, 116),
            item("학생 ３명이었다.", 80, 132), item("The oﬃce  didn’t move.", 80, 157),
        ]);
        expect(match?.("“핵심을 파악하지 못한 것은 학생 3명이었다”가 근거다.", "korean")).toEqual({
            status: "verified", image: "question", quote: "핵심을 파악하지 못한 것은 학생 3명이었다",
            boxes: [100, 116, 132].map(y => ({ x: .1, y: (y - 78) / 120, width: .4, height: 10 / 120 })),
        });
        expect(match?.("‘The OFFICE didn’t move’", "english")).toMatchObject({ status: "verified", quote: "The OFFICE didn’t move" });
        expect(match?.("“핵심을 파악한 것은 학생 3명이었다”", "korean")).toEqual(unknown);
        expect(match?.("“핵심을 파악하지 못한 것은 학생 1명이었다”", "korean")).toEqual(unknown);
        expect(match?.("“핵심을파악하지 못한 것은 학생 3명이었다”", "korean")).toEqual(unknown);
    });

    it("matches one complete line-wrapped dialogue citation, retaining the writer's quote style", async () => {
        const match = await build([item("After the rain. “The sky is clear!” he"), item("said with relief.", 80, 118)]);
        for (const quote of ['"The sky is clear!" he said with relief', "“The sky is clear!” he said with relief"]) {
            expect(verify(match, quote)).toMatchObject({ status: "verified", quote, boxes: [{}, {}] });
        }
        const reverse = await build([item('"The sky is clear!" he said with relief.')]);
        expect(verify(reverse, "“The sky is clear!” he said")).toMatchObject({ status: "verified" });
        for (const quote of [
            '"The sky is not clear!" he said', '"The sky is clear!" he sai', '"The sky is clear" he said',
            "“The sky is clear!” he never said", "The sky is clear! he said",
        ]) expect(verify(match, quote)).toEqual(unknown);
        expect(match?.('“After the rain”과 “"The sky is clear!" he said”', "english")).toEqual(unknown);
        expect(match?.('““The sky is clear!” he never said', "english")).toEqual(unknown);
        expect(match?.('""The sky is clear!" he never said"', "english")).toEqual(unknown);
    });

    it("rejects duplicate dialogue after normalization and negation just outside the quotation", async () => {
        const quote = '"We can go home!" she said';
        const match = await build([item("“We can go home!” she said"), item(quote, 80, 118)]);
        expect(verify(match, quote)).toEqual(unknown);
        const negated = await build([item("She did not “approve the plan” for them.")]);
        expect(verify(negated, '"approve the plan" for them')).toEqual(unknown);
        expect(verify(negated, 'She did not "approve the plan"')).toMatchObject({ status: "verified" });
    });

    it("joins adjacent text runs in reading order without removing signs or punctuation", async () => {
        const match = await build([
            item("−15.7 degrees Celsius", 154, 100), item("fell to", 116, 100, 35), item("Water", 80, 100, 33),
            item("She didn't accept the invitation.", 80, 120),
            item("The committee should not agree.", 80, 140),
            item("Every viewer returned today.", 80, 160),
        ]);
        expect(verify(match, "water fell to −15.7 degrees")).toMatchObject({ status: "verified" });
        for (const quote of [
            "Water fell to 15.7 degrees", "15.7 degrees Celsius", "7 degrees Celsius", "Water fell to −15.8 degrees",
            "Water fell to −15", "She did accept the invitation", "accept the invitation", "committee should",
            "viewer returned to", "very viewer returned", "Every viewer ... today",
        ]) expect(verify(match, quote)).toEqual(unknown);
    });

    it("does not combine snippets from different columns, widely separated rows, or other images", async () => {
        const source = page([
            item("The first train", 65, 100, 80), item("left earlier", 250, 100, 70),
            item("The second train", 65, 120), item("left later", 65, 155),
            item("The final train", 65, 180), item("arrived safely", 440, 100),
        ]);
        const idx = createPrintEvidenceIndex();
        await idx.add(source, view, crop, "question");
        await idx.add(source, view, { ...crop, left: 410 }, 1);
        const match = idx.finish();
        expect(verify(match, "The first train left earlier")).toEqual(unknown);
        expect(verify(match, "The second train left later")).toEqual(unknown);
        expect(verify(match, "The final train arrived safely")).toEqual(unknown);
        expect(verify(match, "arrived safely")).toMatchObject({ status: "verified", image: 1 });
    });

    it("rejects repeated occurrences, competing quotations, absent sources and insufficiently specific fragments", async () => {
        const idx = createPrintEvidenceIndex();
        await idx.add(page([item(english), item(korean, 80, 125), item("The class left. The class left.", 80, 150)]), view, crop, "question");
        await idx.add(page([item(english), item("The orchestra played", 80, 120)], 9), view, crop, 1);
        const match = idx.finish();
        expect(verify(match, english)).toEqual(unknown);
        expect(verify(match, "The class left")).toEqual(unknown);
        expect(verify(match, "The class")).toEqual(unknown);
        expect(verify(match, "orchestra")).toEqual(unknown);
        expect(match?.("“서로 다른 길”", "korean")).toEqual(unknown);
        expect(match?.("“서로 다른 길을 걸었다”에서 “다른”이 중요하다.", "korean")).toMatchObject({ status: "verified", quote: korean });
        expect(match?.("“서로 다른”과 “길을 걸었다”", "korean")).toEqual(unknown);
        expect(match?.("서로 다른 길을 걸었다", "korean")).toEqual(unknown);
        expect(match?.("“서로 다른 길을 걸었다”", "math")).toEqual(unknown);
        expect(match?.("“The orchestra played” 또는 “the orchestra slept”", "english")).toEqual(unknown);
        expect(match?.("“The orchestra played”", "korean")).toEqual(unknown);
        expect(match?.("“The orchestra played”" + "x".repeat(1200), "english")).toEqual(unknown);
    });

    it("fails closed on unsupported geometry, oversized data, missing text and parser failures", async () => {
        for (const malformed of [
            [], Array(6_001).fill(item(english)), [item("x".repeat(2_001))],
            [{ ...item(english), width: NaN }], [{ ...item(english), dir: "rtl" }],
            [{ ...item(english), transform: [10, 1, 0, 10, 80, 400] }],
            [{ ...item(english), transform: [10, 0, 0, 10, NaN, 400] }],
        ]) expect(await build(malformed)).toBeUndefined();
        const idx = createPrintEvidenceIndex();
        await idx.add(page([item(english)]), view, crop, "question");
        const missing = page([], 2);
        missing.getTextContent.mockRejectedValue(new Error("no text layer"));
        await idx.add(missing, view, crop, 1);
        expect(idx.finish()).toBeUndefined();
    });

    it("times out a stalled optional read and never exposes partial results", async () => {
        vi.useFakeTimers();
        try {
            const never = page([]);
            never.getTextContent.mockReturnValue(new Promise(() => {}));
            const idx = createPrintEvidenceIndex();
            const waiting = idx.add(never, view, crop, "question");
            await vi.advanceTimersByTimeAsync(1_201);
            await waiting;
            expect(idx.finish()).toBeUndefined();
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it("does not treat hidden OCR text as evidence even on a non-blank approved image", async () => {
        const canvas = createCanvas(500, 500, "pdf");
        const ctx = canvas.getContext("2d");
        ctx.font = "14px sans-serif";
        ctx.textDrawingMode = "glyph";
        ctx.fillStyle = "black";
        ctx.fillText("The public reading starts here.", 60, 70);
        ctx.fillStyle = "white";
        ctx.fillText("The hidden words cannot be seen.", 60, 124);
        const bytes = new Uint8Array(canvas.toBuffer());
        const task = getDocument({ data: bytes.slice(), useWorkerFetch: false, verbosity: 0 });
        try {
            const page = await (await task.promise).getPage(1);
            const layer = await page.getTextContent();
            expect(layer.items.map(i => "str" in i ? i.str : "").join("")).toContain("hidden words");
        } finally {
            await task.destroy();
        }
        const result = await cropProblemPdf(bytes, { page: 1, x: .05, y: .05, width: .84, height: .3 }, [], true);
        expect(verify(result?.matchPrint, "The public reading starts")).toMatchObject({ status: "verified" });
        expect(verify(result?.matchPrint, "The hidden words cannot be seen")).toEqual(unknown);
        expect(JSON.stringify(result)).not.toContain("hidden words");
    });

    it("checks the rendered pixels of each run and drops pixel references after indexing", async () => {
        const ink = new Uint8Array(crop.width * crop.height * 4).fill(255);
        const source = page([item("Visible heading", 80, 100, 90), item("Hidden words follow", 175, 100, 100),
            item("The printed example", 80, 135, 160)]);
        for (const base of [30, 65]) for (const col of [33, 40, 56, 80]) {
            const offset = 4 * (base * crop.width + col);
            ink.fill(0, offset, offset + 3);
        }
        const idx = createPrintEvidenceIndex();
        await idx.add(source, view, crop, 3, ink);
        ink.fill(255);
        const match = idx.finish();
        expect(verify(match, "The printed example")).toMatchObject({ status: "verified", image: 3 });
        expect(verify(match, "Hidden words follow")).toEqual(unknown);
        const bad = createPrintEvidenceIndex();
        await bad.add(source, view, crop, 2, new Uint8Array(4));
        expect(bad.finish()).toBeUndefined();
    });

    it.each(["glyph", "path"] as const)("uses the actual PDF.js layer for %s text", async drawingMode => {
        const canvas = createCanvas(500, 500, "pdf");
        const ctx = canvas.getContext("2d");
        ctx.font = "13px sans-serif";
        ctx.textDrawingMode = drawingMode;
        ctx.fillText("Morning classes were cancelled.", 60, 84);
        ctx.fillText("Evening lessons continue.", 60, 325);
        const task = getDocument({ data: new Uint8Array(canvas.toBuffer()), useWorkerFetch: false, verbosity: 0 });
        try {
            const doc = await task.promise;
            const source = await doc.getPage(1);
            const idx = createPrintEvidenceIndex();
            await idx.add(source, source.getViewport({ scale: 2 }), { left: 100, top: 90, width: 520, height: 110 }, "question");
            const match = idx.finish();
            const proof = verify(match, "morning classes were cancelled");
            if (drawingMode === "path") {
                expect(proof).toEqual(unknown);
                return;
            }
            expect(proof.status).toBe("verified");
            if (proof.status === "verified") {
                const box = proof.boxes[0];
                expect(box.x).toBeCloseTo(20 / 520, 2);
                expect(box.y).toBeLessThan((84 * 2 - 90) / 110);
                expect(box.y + box.height).toBeGreaterThan((84 * 2 - 90) / 110);
            }
            expect(verify(match, "Evening lessons continue")).toEqual(unknown);
        } finally {
            await task.destroy();
        }
    });
});
