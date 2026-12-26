import { describe, expect, it } from "vitest";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import { canonicalStudentAttemptHandwritingCheckpoint } from "@/lib/studentAttemptHandwritingCheckpoint";
import { parseStoredDrawingPath } from "@/lib/drawingPath";
import { buildInkFixtures } from "./index.mjs";
import { buildHoldoutFixtures } from "./holdout.mjs";

describe("synthetic handwriting diagnosis benchmark", () => {
    it("replays the same seed and varies handwriting without changing the tasks", () => {
        const fixtures = buildInkFixtures();
        const second = buildInkFixtures(57);
        expect(fixtures).toEqual(buildInkFixtures());
        expect(new Set(fixtures.map(item => item.id)).size).toBe(fixtures.length);
        expect(new Set(fixtures.map(item => item.expected.line))).toEqual(new Set([null, 1, 2, 3, 4]));
        expect(new Set(fixtures.map(item => item.expected.kind))).toEqual(new Set(["reasoning", "transfer", "abstain"]));
        for (const [i, item] of fixtures.entries()) {
            const other = second[i];
            expect(other.drawings).not.toEqual(item.drawings);
            expect(other.expected.lines).toEqual(item.expected.lines);
            expect(other.expected.line).toBe(item.expected.line);
            expect(other.problemText).toBe(item.problemText);
            expect(item.correctAnswer).not.toBe(item.selectedAnswer);
            const max = item.answerType === "choice" ? 5 : 999;
            for (const answer of [item.correctAnswer, item.selectedAnswer]) {
                if (answer !== null) expect(Number.isInteger(answer) && answer >= 1 && answer <= max).toBe(true);
            }
        }
    });

    it("keeps blind problems separate and stores only supported stroke data", () => {
        const seen = new Set(buildInkFixtures().map(item => item.problemText));
        const blind = buildHoldoutFixtures();
        expect(blind).toHaveLength(10);
        expect(blind).toEqual(buildHoldoutFixtures());
        for (const { id, problemText, region, drawings, expected } of blind) {
            expect(id).toMatch(/^holdout-\d+$/);
            expect(seen.has(problemText)).toBe(false);
            seen.add(problemText);
            const checkpoint = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            expect(checkpoint, id).not.toBeNull();
            // Original labels are authored independently of any vision result.
            // Check the serialized input, not an assumed model prediction.
            const raw = drawings[region.page];
            const labels = expected.lineStrokeNumbers.flat();
            expect(new Set(labels).size, id).toBe(labels.length);
            for (const i of labels) expect(parseStoredDrawingPath(raw[i - 1])?.mode).toBe("pen");
            expect(raw.map(s => JSON.parse(s))).toEqual(checkpoint?.drawings[region.page].map(s => JSON.parse(s)));
        }
    });

    it.each([741, 13, 90127])("isolates every labeled line after checkpoint replay for seed %i", seed => {
        for (const { id, region, drawings, expected } of buildInkFixtures(seed)) {
            const stored = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            if (!stored) throw new Error("Fixture rejected by student checkpoint parser — " + id);
            const times = stored.drawings[region.page].map(raw => parseStoredDrawingPath(raw)?.completedAt ?? 0);
            expect(times.every((time, i) => time > (times[i - 1] ?? 0)), id).toBe(true);
            const evidence = extractInkEvidence(stored.drawings, region);
            const lines = evidence.steps.map(step => [...new Set(step.fragments.map(f => f.strokeNumber))].sort((a, b) => a - b));
            expect(evidence.truncated, id).toBe(false);
            // Excluded on purpose: adjacent-column ink, erasures and highlighter marks.
            expect(lines, id).toEqual(expected.lineStrokeNumbers);
            expect(lines, id).toHaveLength(expected.lines.length);
            if (expected.kind === "reasoning") {
                expect(expected.strokeNumbers.length, id).toBeGreaterThan(0);
                expect(lines[(expected.line ?? 0) - 1], id).toEqual(expected.strokeNumbers);
            } else {
                expect(expected.line, id).toBeNull();
                expect(expected.strokeNumbers, id).toEqual([]);
            }
        }
    });
});
