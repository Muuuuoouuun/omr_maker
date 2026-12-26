import { describe, expect, it } from "vitest";
import { canonicalStudentAttemptHandwritingCheckpoint } from "@/lib/studentAttemptHandwritingCheckpoint";
import { buildLanguageFixtures } from "./languages.mjs";
import { buildReadingHoldoutFixtures } from "./reading-holdout.mjs";

// Validate provenance, archive compatibility and author annotations only.
// Don't tune the segmentation algorithm or the model to this evaluation set.
describe("independent reading evaluation", () => {
    it("contains new passages with a spread of reasoning and refusal controls", () => {
        const seen = new Set(buildLanguageFixtures().map(row => row.problemText));
        const items = buildReadingHoldoutFixtures();
        expect(items).toEqual(buildReadingHoldoutFixtures(741));
        for (const subject of ["korean", "english"]) {
            const rows = items.filter(row => row.subject === subject);
            expect(rows).toHaveLength(6);
            expect(rows.filter(row => row.expected.kind === "transfer")).toHaveLength(1);
            expect(rows.filter(row => row.expected.kind === "abstain")).toHaveLength(2);
            expect(rows.some(row => row.expected.lines[0] === "[underline]")).toBe(true);
            expect(rows.filter(row => row.expected.kind === "reasoning").map(row => row.expected.line).sort())
                .toEqual([1, 2, 3]);
        }
        for (const { id, expected, selectedAnswer, correctAnswer, problemText } of items) {
            expect(seen.has(problemText)).toBe(false);
            seen.add(problemText);
            expect(problemText.match(/[①-⑤]/g), id).toEqual(Array.from("①②③④⑤"));
            expect(selectedAnswer).not.toBe(correctAnswer);
            if (expected.kind === "reasoning") {
                expect(expected.strokeNumbers, id).toEqual(expected.lineStrokeNumbers[(expected.line ?? 0) - 1]);
                expect(expected.lines.at(-1), id).toBe(`(${selectedAnswer})`);
            } else {
                expect(expected.line, id).toBeNull();
                expect(expected.strokeNumbers, id).toEqual([]);
                if (expected.kind === "transfer") expect(expected.lines.at(-1), id).toBe(`(${correctAnswer})`);
            }
        }
    });

    it.each([13, 741, 90127])("retains pen-only evidence and page order for seed %i", seed => {
        for (const { id, expected, region, drawings } of buildReadingHoldoutFixtures(seed)) {
            const checkpoint = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            if (!checkpoint) throw new Error("Checkpoint rejected " + id);
            const original = drawings[region.page].map(raw => JSON.parse(raw));
            const normalized = checkpoint.drawings[region.page].map(raw => JSON.parse(raw));
            expect(normalized, id).toEqual(original);
            expect(expected.lineStrokeNumbers.flat(), id).toEqual(normalized.map((_, i) => i + 1));
            expect(region.width * region.height).toBeLessThan(0.5);
            expect(normalized.every((path, i) =>
                path.mode === "pen" && path.completedAt > (normalized[i - 1]?.completedAt ?? 0)
                && path.points.every(({ x, y }: { x: number; y: number }) =>
                    x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height
                )
            ), id).toBe(true);
        }
    });
});
