import { describe, expect, it } from "vitest";
import { normalizedEraserSize } from "../drawingPath";
import type { QuestionPdfRegion } from "@/types/omr";
import { extractInkEvidence, hasSubstantiveInk, resolveInkRegion } from "./geometry";

const region: QuestionPdfRegion = { page: 2, x: 0.1, y: 0.1, width: 0.4, height: 0.4 };

function stroke(points: [number, number][], meta: Record<string, unknown> = {}) {
    return JSON.stringify({
        mode: "pen", color: "#123456",
        points: points.map(([x, y]) => ({ x, y, p: 0.567 })),
        ...meta,
    });
}

function extract(paths: string[]) {
    return extractInkEvidence({ 2: paths }, region);
}

function ids(paths: string[]) {
    return extract(paths).steps.map(step => step.fragments.map(part => part.strokeNumber));
}

describe("question crop selection", () => {
    const first = { questionId: 15, questionNumber: 1, pdfRegion: region };
    const marker = { questionId: 20, questionNumber: 2, pdfLocation: { x: 0.12, y: 0.1, page: 2 } };

    it("uses the explicit bounds and tolerates independent six-place coordinate rounding", () => {
        const touching = { questionId: 16, questionNumber: 2, pdfRegion: { ...region, y: 0.499999 } };
        expect(resolveInkRegion(first, [first, touching])).toEqual(region);
        const rounded = { ...first, pdfRegion: { ...region, x: 0.600001 } };
        const crop = resolveInkRegion(rounded, [rounded])!;
        expect(crop.x + crop.width).toBe(1);
        expect(resolveInkRegion({ ...marker }, [first])).toBeNull();
        expect(resolveInkRegion(first, [first, first])).toBeNull();
    });

    it("uses both explicit and inferred neighboring positions as boundaries", () => {
        const below = { ...first, pdfRegion: { ...region, y: 0.35 } };
        const right = { questionId: 17, questionNumber: 3, pdfLocation: { x: 0.53, y: 0.11, page: 2 } };
        const otherPage = { ...first, questionId: 18, pdfRegion: { ...region, page: 1 } };
        const rows = [marker, below, right, otherPage];
        const crop = resolveInkRegion(marker, rows)!;
        expect(crop.page).toBe(2);
        expect(crop.y + crop.height).toBeLessThan(below.pdfRegion.y);
        expect(crop.x + crop.width).toBeLessThan(right.pdfLocation.x);
        expect(resolveInkRegion(below, rows)).toEqual(below.pdfRegion);
    });

    it("clips a marker-only estimate before a shared passage even if its questions start on the next page", () => {
        const next = {
            questionId: 21, questionNumber: 3, pdfLocation: { x: 0.12, y: 0.1, page: 3 },
            passagePdfRegions: [{ ...region, y: 0.36 }],
        };
        const crop = resolveInkRegion(marker, [marker, next])!;
        expect(crop.y + crop.height).toBeCloseTo(0.358, 6);
        const drawings = { 2: [
            stroke([[0.12, 0.24], [0.15, 0.28]]), stroke([[0.13, 0.41], [0.16, 0.45]]),
        ] };
        expect(extractInkEvidence(drawings, crop).steps.map(s => s.firstStroke)).toEqual([1]);
        expect(resolveInkRegion(marker, [marker, {
            ...next, passagePdfRegions: [{ ...region, y: 0.09 }],
        }])).toBeNull();
    });

    it("withholds overlapping, contradictory, oversized and missing crops", () => {
        expect(resolveInkRegion(first, [first, marker])).toBeNull();
        const overlapping = { ...first, questionId: 22, pdfRegion: { ...region, y: 0.4 } };
        expect(resolveInkRegion(first, [first, overlapping])).toBeNull();
        for (const unsafe of [
            { ...first, pdfPage: 1 }, { ...first, pdfRegion: { ...region, x: 0.600005 } },
            { ...first, pdfRegion: { ...region, width: 0.8, height: 0.7 } },
            { ...marker, pdfLocation: { ...marker.pdfLocation, x: Infinity } },
            { ...marker, pdfLocation: undefined, pdfPage: 2 },
        ]) expect(resolveInkRegion(unsafe, [unsafe])).toBeNull();
    });

    it("never infers from a retake subset where the neighboring question might be absent", () => {
        const retake = { ...marker, retakeSourceAttemptId: "original" };
        const boxed = { ...first, retakeSourceAttemptId: "original" };
        expect(resolveInkRegion(retake, [retake])).toBeNull();
        expect(resolveInkRegion(boxed, [boxed])).toEqual(region);
    });

    it("recovers legacy 12% automatic boxes only up to verified adjacent markers or the next passage", () => {
        const passage = { page: 8, x: 0.045, y: 0.727, width: 0.44, height: 0.228 };
        const q42 = {
            questionId: 42, questionNumber: 42, pdfLocation: { page: 8, x: 0.104394, y: 0.64359 },
            pdfRegion: { page: 8, x: 0.086394, y: 0.63959, width: 0.401606, height: 0.12 },
        };
        const right = [0.588054, 0.675963, 0.733494].map((y, index) => ({
            questionId: index + 43, questionNumber: index + 43, passagePdfRegions: [passage],
            pdfLocation: { page: 8, x: 0.51848, y: y + 0.004 },
            pdfRegion: { page: 8, x: 0.512, y, width: 0.453, height: 0.12 },
        }));
        const rows = [q42, ...right];
        const [a, b, c, d] = rows.map(row => resolveInkRegion(row, rows)!);
        expect(a.y + a.height).toBeLessThan(passage.y);
        expect(b.y + b.height).toBeCloseTo(c.y - 0.002, 6);
        expect(c.y + c.height).toBeCloseTo(d.y - 0.002, 6);
        expect(d).toEqual(right[2].pdfRegion);
        expect(right[1].pdfRegion.height).toBe(0.12);
        const drawings = { 8: [
            stroke([[0.12, 0.66], [0.16, 0.69]]), stroke([[0.12, 0.74], [0.16, 0.75]]),
            stroke([[0.62, 0.69], [0.63, 0.71]]), stroke([[0.62, 0.74], [0.65, 0.75]]),
        ] };
        expect(extractInkEvidence(drawings, a).steps.map(s => s.firstStroke)).toEqual([1]);
        expect(extractInkEvidence(drawings, c).steps.map(s => s.firstStroke)).toEqual([3]);

        const retakes = right.map(row => ({ ...row, retakeSourceAttemptId: "source" }));
        expect(resolveInkRegion(retakes[0], [retakes[0], retakes[2]])).toBeNull();
        expect(resolveInkRegion(retakes[0], retakes)).toEqual(b);
        const manual = { ...right[0], pdfLocation: undefined };
        expect(resolveInkRegion(manual, [manual])).toEqual(manual.pdfRegion);
        expect(resolveInkRegion(manual, [manual, right[1]])).toBeNull();
    });
});

describe("question handwriting evidence", () => {
    it("only keeps paths wholly inside the requested crop with their original page stroke numbers", () => {
        const inside = stroke([[0.15, 0.16], [0.17, 0.18]], {
            completedAt: 100, width: 2, text: "private", studentName: "example",
        });
        const drawings = {
            1: [inside],
            2: [
                stroke([[0.16, 0.16], [0.19, 0.2]], { mode: "highlighter" }),
                stroke([[0.7, 0.15], [0.8, 0.17]]),
                stroke([[0.15, 0.16], [0.65, 0.2]]),
                stroke([[0.4, 0.09], [0.4, 0.4], [0.4, 0.55]]),
                inside,
            ],
            3: [inside],
        };
        const evidence = extractInkEvidence(drawings, { ...region, ...{ label: "private" } });
        expect(evidence.region).toEqual(region);
        expect(evidence.steps).toHaveLength(1);
        expect(evidence.steps[0].fragments).toEqual([{
            points: [{ x: 0.15, y: 0.16 }, { x: 0.17, y: 0.18 }],
            strokeNumber: 5, completedAt: 100, width: 2,
        }]);
        expect(evidence.steps[0]).toMatchObject({ id: 1, firstStroke: 5, lastStroke: 5, startedAt: 100, endedAt: 100 });
        expect(extractInkEvidence(drawings, { ...region, page: 10 }).steps).toEqual([]);
    });

    it("recovers a fully visible curve when only its control points fall in the neighboring question", () => {
        const crop = { ...region, y: .2 };
        const above = { ...region, y: .02, height: .178 };
        const curves = [
            stroke([[.217, .214], [.223, .197], [.235, .218], [.236, .219]]),
            stroke([[.24, .214], [.25, .197], [.259, .218], [.26, .219]]),
        ];
        const ink = extractInkEvidence({ 2: curves }, crop);
        expect(hasSubstantiveInk(ink)).toBe(true);
        expect(ink.steps).toEqual(extract(curves).steps);
        expect(ink.steps[0].fragments.flatMap(f => f.points).every(p => p.y > crop.y)).toBe(true);
        expect(extractInkEvidence({ 2: curves }, above).steps).toEqual([]);
        const ordinary = stroke([[.29, .31], [.31, .32]]);
        expect(extractInkEvidence({ 2: [ordinary, ...curves] }, crop))
            .toEqual(extractInkEvidence({ 2: [ordinary] }, crop));
        const erase = stroke([[.21, .21], [.27, .21]], { mode: "eraser", width: 30 });
        expect(extractInkEvidence({ 2: [...curves, erase] }, crop).steps).toEqual([]);
        expect(extractInkEvidence({ 2: [erase, ...curves] }, crop).steps[0].firstStroke).toBe(2);
    });

    it("does not clip or expose a crossing curve, thick edge mark or outside endpoint", () => {
        expect(ids([
            stroke([[.217, .114], [.223, .087], [.235, .118], [.236, .119]]),
            stroke([[.217, .114], [.223, .097], [.235, .118], [.236, .119]], { width: 8 }),
            stroke([[.217, .114], [.223, .127], [.235, .118], [.236, .099]]),
            stroke([[.494, .214], [.511, .218], [.493, .221]]),
        ])).toEqual([]);
    });

    it("ignores invalid paths, legacy off-page marks and invalid crops without falling back to a whole-page extract", () => {
        const paths = [
            "", "broken", "M 0 0 C 10 10 20 20 30 30", "M -1 0 L 100 150",
            '{"points":[{"x":1e999,"y":0.3}]}', "M 100 100 L 120 120",
        ];
        const evidence = extract(paths);
        expect(evidence.steps).toHaveLength(1);
        expect(evidence.steps[0].fragments[0].points[0].x).toBeCloseTo(100 / 595.28);
        expect(evidence.steps[0].fragments[0].strokeNumber).toBe(6);
        expect(evidence.steps[0].startedAt).toBeUndefined();
        for (const invalid of [{ x: NaN }, { y: -1 }, { width: 2 }, { height: 0 }, { page: 1.5 }]) {
            expect(extractInkEvidence({ 2: paths }, { ...region, ...invalid }).steps).toHaveLength(0);
        }
        expect(extractInkEvidence({ 2: "broken" } as unknown as Record<number, string[]>, region).steps).toEqual([]);
    });

    it("groups thin equals bars, a raised exponent and a trailing dot with the right line after a later correction", () => {
        const paths = [
            stroke([[0.15, 0.21], [0.16, 0.23]], { completedAt: 100 }),
            stroke([[0.17, 0.201], [0.18, 0.212]], { completedAt: 240 }),
            stroke([[0.19, 0.218], [0.204, 0.218]], { completedAt: 270 }),
            stroke([[0.19, 0.222], [0.204, 0.222]], { completedAt: 300 }),
            stroke([[0.156, 0.24], [0.15, 0.26]], { completedAt: 800 }),
            stroke([[0.166, 0.26]], { completedAt: 890 }),
            stroke([[0.22, 0.21], [0.22, 0.23]], { completedAt: 3000 }),
        ];
        expect(ids(paths)).toEqual([[1, 2, 3, 4, 7], [5, 6]]);
        const evidence = extract(paths);
        expect(evidence.steps[0]).toMatchObject({ id: 1, firstStroke: 1, lastStroke: 7, startedAt: 100, endedAt: 3000 });
        expect(evidence.steps[1]).toMatchObject({ id: 2, firstStroke: 5, lastStroke: 6, startedAt: 800, endedAt: 890 });
        expect(extract(paths)).toEqual(evidence);
    });

    it("keeps independent columns and rows distinct, ordered by writing rather than top-left position", () => {
        const paths = [
            stroke([[0.4, 0.2], [0.41, 0.22]]), stroke([[0.42, 0.22], [0.43, 0.2]]),
            stroke([[0.15, 0.2], [0.16, 0.22]]), stroke([[0.17, 0.21]]),
            stroke([[0.16, 0.15], [0.18, 0.17]]),
        ];
        expect(ids(paths)).toEqual([[1, 2], [3, 4], [5]]);
    });

    it("separates two nearby workings at the same height including their decimal points", () => {
        const paths = [0.13, 0.30].flatMap(x => [
            stroke([[x, 0.15], [x + 0.01, 0.168]]),
            stroke([[x + 0.022, 0.169]]),
            stroke([[x + 0.035, 0.15], [x + 0.045, 0.168]]),
            stroke([[x + 0.07, 0.15], [x + 0.08, 0.168]]),
        ]);
        expect(ids(paths)).toEqual([[1, 2, 3, 4], [5, 6, 7, 8]]);
    });

    it("keeps compact Hangul final consonants with their syllables on differently tilted lines", () => {
        const rows = [0.20, 0.26].map((baseline, i) => Array.from({ length: 5 }, (_, j) => {
            const x = 0.135 + 0.042 * j;
            const y = baseline + (i ? -0.08 : 0.06) * (x - 0.135);
            return [
                stroke([[x, y], [x + 0.018, y], [x + 0.018, y + 0.009]]),
                stroke([[x + 0.022, y], [x + 0.022, y + 0.011]]),
                stroke([[x, y + 0.015], [x, y + 0.023]]),
                stroke([[x, y + 0.015], [x + 0.021, y + 0.015], [x + 0.021, y + 0.023]]),
                stroke([[x, y + 0.023], [x + 0.021, y + 0.023]]),
            ];
        }).flat());
        const evidence = extract(rows.flat());
        expect(evidence.steps.map(s => [s.firstStroke, s.lastStroke])).toEqual([[1, 25], [26, 50]]);
        expect(hasSubstantiveInk(evidence)).toBe(true);
    });

    it("retains visible reading marks in replay but abstains from treating them alone as written reasoning", () => {
        const underline = stroke([[0.12, 0.18], [0.29, 0.184], [0.46, 0.179]]);
        const circle = stroke([[0.13, 0.24], [0.11, 0.23], [0.13, 0.21], [0.15, 0.23], [0.13, 0.24]]);
        const check = stroke([[0.15, 0.27], [0.16, 0.29], [0.18, 0.26]]);
        const highlighter = stroke([[0.2, 0.2], [0.42, 0.22]], { mode: "highlighter" });
        const evidence = extract([underline, circle, check, highlighter]);
        expect(evidence.steps).toHaveLength(3);
        expect(hasSubstantiveInk(evidence)).toBe(false);
        const written = extract([
            stroke([[0.13, 0.22], [0.14, 0.21], [0.15, 0.22], [0.13, 0.23], [0.15, 0.23]]),
            stroke([[0.16, 0.22], [0.17, 0.21], [0.17, 0.23]]),
        ]);
        expect(hasSubstantiveInk(written)).toBe(true);
        expect(hasSubstantiveInk({ ...written, truncated: true })).toBe(false);
    });

    it.each([-0.13, 0.13])("follows a sloping baseline (%s) without straightening the visible ink", slope => {
        const lines = [0.19, 0.23, 0.27].map(y => Array.from({ length: 10 }, (_, i) => {
            const x = 0.15 + 0.026 * i;
            const top = y + slope * (x - 0.15);
            return stroke([[x, top], [x + 0.004, top + 0.018]]);
        }));
        const evidence = extract(lines.flat());
        expect(evidence.steps.map(s => [s.firstStroke, s.lastStroke])).toEqual([[1, 10], [11, 20], [21, 30]]);
        expect(evidence.steps[0].fragments[9].points[0].y).toBeCloseTo(0.19 + slope * 0.026 * 9);
    });

    it("preserves isolated dots and clamps all line bounds to the crop", () => {
        const { steps } = extract([stroke([[0.1, 0.1]]), stroke([[0.5, 0.5]])]);
        expect(steps).toHaveLength(2);
        for (const { bounds } of steps) {
            expect(bounds.page).toBe(region.page);
            expect(bounds.width).toBeGreaterThan(0);
            expect(bounds.height).toBeGreaterThan(0);
            expect(bounds.x).toBeGreaterThanOrEqual(region.x);
            expect(bounds.y).toBeGreaterThanOrEqual(region.y);
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(region.x + region.width);
            expect(bounds.y + bounds.height).toBeLessThanOrEqual(region.y + region.height);
        }
    });

    it.each([
        { times: [500, 200] }, { times: [500, 900, 700] }, { times: [500, undefined, 700] },
    ])("omits uncertain time ranges for stroke times $times", ({ times }) => {
        const { steps } = extract(times.map((completedAt, i) =>
            stroke([[0.13 + i * 0.02, 0.15], [0.14 + i * 0.02, 0.18]], { completedAt })));
        expect(steps).toHaveLength(1);
        expect(steps[0].startedAt).toBeUndefined();
        expect(steps[0].endedAt).toBeUndefined();
    });

    it.each([
        { width: 1024, height: 1448, y: .211, expected: [[1]], legacy: [] },
        { width: 390, height: 552, y: .216, expected: [], legacy: [[1]] },
    ])("replays pixel erasures on a $width CSS-pixel page and preserves historical sizing", ({ width, height, y, expected, legacy }) => {
        const pen = stroke([[.25, .2], [.35, .2]], { width: 2 });
        const points: [number, number][] = [[.25, y], [.35, y]];
        const eraser = { mode: "eraser", width: 22 };
        expect(ids([pen, stroke(points, eraser)])).toEqual(legacy);
        const stored = stroke(points, { ...eraser, eraserSize: normalizedEraserSize(22, { width, height }) });
        expect(ids([pen, stored])).toEqual(expected);
    });

    it("keeps a reversed pixel swipe erased up to its turning point without changing legacy erasers", () => {
        const ink = [
            stroke([[.322, .298], [.323, .295], [.329, .298], [.322, .305], [.329, .305]]),
            stroke([[.332, .295], [.34, .296], [.333, .3], [.34, .304], [.332, .305]]),
        ];
        const swipe: [number, number][] = [[.25, .3], [.34, .3], [.25, .3]];
        const tool = { mode: "eraser", width: 22 };
        const current = stroke(swipe, { ...tool, eraserSize: normalizedEraserSize(22, { width: 1000, height: 1400 }) });
        expect(ids([...ink, stroke(swipe, tool)])).toEqual([[1, 2]]);
        expect(ids([...ink, current])).toEqual([]);
        expect(ids([...ink, current, ...ink])).toEqual([[4, 5]]);
    });

    it("uses both dimensions on landscape paper and leaves later rewrites intact", () => {
        const erase = stroke([[.25, .2]], {
            mode: "eraser", width: 22, eraserSize: normalizedEraserSize(22, { width: 1000, height: 500 }),
        });
        const below = stroke([[.25, .218]]), right = stroke([[.268, .2]]);
        expect(ids([below, right, erase])).toEqual([[2]]);
        expect(ids([below, erase, below])).toEqual([[3]]);
    });

    it("removes fully erased work and keeps the replacement at the same coordinates", () => {
        const ink = stroke([[0.17, 0.15], [0.18, 0.18]]);
        const rub = stroke([[0.17, 0.15], [0.18, 0.18]], { mode: "eraser" });
        expect(ids([ink, rub])).toEqual([]);
        expect(ids([ink, rub, ink])).toEqual([[3]]);
        expect(ids([ink, rub, ink, rub])).toEqual([]);
        expect(ids([ink, rub, ink, rub, ink])).toEqual([[5]]);
    });

    it("splits a straight stroke without bridging over an erasure, even if the eraser starts outside the question", () => {
        const { steps } = extract([
            stroke([[0.14, 0.16], [0.38, 0.16]]),
            stroke([[0.25, 0.04], [0.25, 0.2]], { mode: "eraser", width: 12 }),
        ]);
        expect(steps).toHaveLength(1);
        const [left, right] = steps[0].fragments;
        expect(steps[0].fragments.map(part => part.strokeNumber)).toEqual([1, 1]);
        expect(left.points[0].x).toBe(0.14);
        expect(left.points.at(-1)!.x).toBeLessThan(0.24);
        expect(right.points[0].x).toBeGreaterThan(0.26);
        expect(right.points.at(-1)!.x).toBe(0.38);
    });

    it("uses the shape of an eraser instead of clearing its bounding rectangle", () => {
        const diagonal = stroke([[0.15, 0.15], [0.4, 0.4]], { mode: "eraser" });
        expect(ids([stroke([[0.23, 0.23]]), stroke([[0.2, 0.35]]), diagonal])).toEqual([[2]]);
        expect(ids([stroke([[0.2, 0.35]]), stroke([[0.2, 0.35]], { mode: "eraser" })])).toEqual([]);
    });

    it("keeps dense stylus work within the point budget without removing entire strokes", () => {
        const paths = Array.from({ length: 180 }, (_, i) => stroke(Array.from({ length: 128 }, (_, j) => [
            0.12 + i % 20 * 0.018 + Math.sin(j / 127 * 2 * Math.PI) * 0.006,
            0.12 + Math.floor(i / 20) * 0.035 + Math.cos(j / 127 * 2 * Math.PI) * 0.01,
        ])));
        const evidence = extract(paths);
        expect(evidence.truncated).toBe(false);
        expect(evidence.steps).toHaveLength(9);
        const fragments = evidence.steps.flatMap(s => s.fragments);
        expect(fragments).toHaveLength(180);
        expect(fragments[0].points.length).toBeGreaterThan(10);
        expect(fragments[0].points.length).toBeLessThan(64);
        expect(fragments[0].points[0].y).toBeCloseTo(0.13);
        expect(fragments.at(-1)!.strokeNumber).toBe(180);
    });

    it("fails closed on oversized input or too many fragments instead of silently dropping late erasures", () => {
        const dot = stroke([[0.2, 0.2]]);
        for (const paths of [[dot, " ".repeat(130 * 1024)], Array(4097).fill(dot), Array(513).fill(dot)]) {
            expect(extract(paths)).toEqual({ region, steps: [], truncated: true });
        }
        expect(extract([dot])).toMatchObject({ truncated: false });
    });
});
