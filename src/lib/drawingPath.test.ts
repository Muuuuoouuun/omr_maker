import { describe, expect, it } from "vitest";
import { HIGHLIGHTER_COLORS, normalizedEraserSize, parseStoredDrawingPath, storedEraserFrame } from "./drawingPath";
import {
    buildStudentAttemptProgressPayload, canonicalStudentAttemptProgressPayload, handwritingCheckpointDrawings,
} from "./studentAttemptHandwritingCheckpoint";

describe("stored drawing path compatibility", () => {
    it("parses the current normalized JSON stroke format", () => {
        expect(parseStoredDrawingPath(JSON.stringify({
            mode: "highlighter",
            color: "#facc15",
            width: 12,
            points: [{ x: 0.2, y: 0.3 }, { x: 0.4, y: 0.5 }],
        }))).toEqual({
            mode: "highlighter",
            color: "#facc15",
            width: 12,
            points: [{ x: 0.2, y: 0.3 }, { x: 0.4, y: 0.5 }],
        });
    });

    it("converts legacy SVG M/L fixture strokes into normalized page points", () => {
        const parsed = parseStoredDrawingPath("M 120 180 L 210 180 L 210 260");

        expect(parsed).not.toBeNull();
        expect(parsed?.mode).toBe("pen");
        expect(parsed?.points).toHaveLength(3);
        expect(parsed?.points[0].x).toBeCloseTo(120 / 595.28, 4);
        expect(parsed?.points[0].y).toBeCloseTo(180 / 841.89, 4);
        expect(parsed?.points[2].x).toBeCloseTo(210 / 595.28, 4);
        expect(parsed?.points[2].y).toBeCloseTo(260 / 841.89, 4);
    });

    it("rejects malformed or unsupported path payloads without throwing", () => {
        expect(parseStoredDrawingPath("not a path")).toBeNull();
        expect(parseStoredDrawingPath('{"points":[{"x":"bad","y":1}]}')).toBeNull();
        expect(parseStoredDrawingPath("M 10 20 C 30 40 50 60 70 80")).toBeNull();
    });

    it("round-trips pixel-eraser dimensions through a saved checkpoint without leaking arbitrary fields", () => {
        const frame = { width: 1024, height: 1448 };
        const eraserSize = normalizedEraserSize(22, frame);
        const path = JSON.stringify({
            completedAt: 1788181200000, mode: "eraser", width: 22, points: [{ x: .25, y: .211 }],
            eraserSize: { ...eraserSize, extra: "discard" },
        });
        const built = buildStudentAttemptProgressPayload(7, { 2: [path] });
        expect(built.status).toBe("ready");
        const payload = canonicalStudentAttemptProgressPayload(JSON.parse(JSON.stringify(built.payload)))!;
        const restored = handwritingCheckpointDrawings(payload.handwritingCheckpoint)!;
        expect(restored[2][0]).not.toContain("discard");
        const parsed = parseStoredDrawingPath(restored[2][0])!;
        expect(parsed).toMatchObject({ mode: "eraser", width: 22, eraserSize, completedAt: 1788181200000 });
        expect(storedEraserFrame(parsed)).toEqual(frame);
    });

    it.each(HIGHLIGHTER_COLORS)("preserves %s in a mixed checkpoint without accepting arbitrary CSS", color => {
        const path = (mode: string, color: string) => JSON.stringify({ mode, color, width: 12, points: [{ x: .2, y: .3 }] });
        const paths = [path("pen", "#111827"), path("highlighter", color), path("eraser", "rgba(0,0,0,1)")];
        const built = buildStudentAttemptProgressPayload(3, { 1: paths });
        expect(built.status).toBe("ready");
        const payload = canonicalStudentAttemptProgressPayload(JSON.parse(JSON.stringify(built.payload)))!;
        const records = handwritingCheckpointDrawings(payload.handwritingCheckpoint)![1].map(parseStoredDrawingPath);
        expect(records.map(record => record?.mode)).toEqual(["pen", "highlighter", "eraser"]);
        expect(records[1]?.color).toBe(color);
        for (const invalid of [path("pen", color), path("highlighter", color + " garbage"), path("highlighter", "rgba(0,0,0,1)")]) {
            expect(buildStudentAttemptProgressPayload(3, { 1: [invalid] }).status).toBe("too_large");
        }
    });

    it("keeps old opaque erasers without weakening color checks on other paths", () => {
        const old = { width: 22, color: "rgba(0,0,0,1)", points: [{ x: .25, y: .211 }] };
        const build = (mode: string, color = old.color) =>
            buildStudentAttemptProgressPayload(7, { 2: [JSON.stringify({ ...old, mode, color })] });
        const checkpoint = build("eraser").payload.handwritingCheckpoint;
        const [raw] = handwritingCheckpointDrawings(checkpoint)![2];
        expect(JSON.parse(raw)).toEqual({ mode: "eraser", width: old.width, points: old.points });
        expect(storedEraserFrame(parseStoredDrawingPath(raw)!)).toBeUndefined();
        expect(build("eraser", "unsafe").status).toBe("too_large");
        expect(build("pen").status).toBe("too_large");
    });

    it("ignores malformed eraser dimensions and never applies them to pen or highlighter", () => {
        const parsed = (mode: string, eraserSize: unknown) => parseStoredDrawingPath(JSON.stringify({
            mode, width: 22, eraserSize, points: [{ x: .25, y: .211 }],
        }))!;
        for (const size of [null, { x: 0, y: .01 }, { x: 1.1, y: .2 }, { x: .01, y: .8 }, { x: .01, y: ".03" }]) {
            expect(parsed("eraser", size).eraserSize).toBeUndefined();
        }
        for (const mode of ["pen", "highlighter"]) expect(parsed(mode, { x: .02, y: .04 }).eraserSize).toBeUndefined();
        expect(normalizedEraserSize(22, { width: 0, height: 800 })).toBeUndefined();
        expect(normalizedEraserSize(22, null)).toBeUndefined();
    });
});
