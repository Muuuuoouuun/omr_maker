import { describe, expect, it } from "vitest";
import { canonicalStudentAttemptHandwritingCheckpoint } from "@/lib/studentAttemptHandwritingCheckpoint";
import { extractInkEvidence, hasSubstantiveInk } from "@/lib/inkDiagnosis/geometry";
import { parseStoredDrawingPath } from "@/lib/drawingPath";
import { buildLanguageFixtures } from "./languages.mjs";

const items = buildLanguageFixtures();

describe("Korean and English reading fixtures", () => {
    it.each(["korean", "english"])("covers five-choice reasoning and controls in %s", subject => {
        const subset = items.filter(item => item.subject === subject);
        expect(subset.length).toBeGreaterThanOrEqual(6);
        expect(new Set(subset.map(item => item.expected.kind))).toEqual(new Set(["reasoning", "transfer", "abstain"]));
        expect(new Set(subset.map(item => item.problemText)).size).toBe(subset.length);
        expect(subset.some(item => item.expected.lines[0] === "[underline]" && item.expected.kind === "abstain")).toBe(true);
        for (const { id, expected, problemText, selectedAnswer, correctAnswer, answerType } of subset) {
            expect(problemText.match(/[①-⑤]/g), id).toEqual(Array.from("①②③④⑤"));
            expect(problemText, id).toMatch(subject === "korean" ? /[가-힣]/ : /[a-zA-Z]+ [a-zA-Z]+/);
            expect(answerType, id).toBe("choice");
            expect(selectedAnswer, id).not.toBe(correctAnswer);
            for (const choice of [selectedAnswer, correctAnswer]) expect([1, 2, 3, 4, 5]).toContain(choice);
            if (expected.kind === "reasoning") {
                expect(expected.line, id).toBeGreaterThan(0);
                expect(expected.line, id).toBeLessThan(expected.lines.length);
                expect(expected.strokeNumbers, id).toEqual(expected.lineStrokeNumbers[(expected.line ?? 0) - 1]);
                expect(expected.lines.at(-1), id).toBe(`(${selectedAnswer})`);
            } else {
                expect(expected.line, id).toBeNull();
                expect(expected.strokeNumbers, id).toEqual([]);
                if (expected.kind === "transfer") expect(expected.lines.at(-1), id).toBe(`(${correctAnswer})`);
            }
        }
    });

    it("reproduces every gesture and varies the writer independently of the label", () => {
        const another = buildLanguageFixtures(13);
        expect(items).toEqual(buildLanguageFixtures());
        expect(new Set(items.map(item => item.id)).size).toBe(items.length);
        items.forEach((item, i) => {
            expect(another[i].drawings).not.toEqual(item.drawings);
            expect(another[i].expected.lines).toEqual(item.expected.lines);
            expect(another[i].expected.line).toBe(item.expected.line);
        });
    });

    it("keeps stacked Hangul components, Latin letters and answer marks in their annotated lines", () => {
        for (const { id, region, drawings, expected } of items) {
            const { steps } = extractInkEvidence(drawings, region);
            const lines = steps.map(step => [...new Set(step.fragments.map(fragment => fragment.strokeNumber))]);
            expect(lines, id).toEqual(expected.lineStrokeNumbers);
        }
    });

    it.each([741, 13, 90127])("respects checkpoint and crop bounds for seed %i", seed => {
        for (const { id, region, drawings, expected } of buildLanguageFixtures(seed)) {
            expect(region.width * region.height, id).toBeLessThan(0.5);
            const stored = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            if (!stored) throw new Error("Rejected handwriting archive " + id);
            const evidence = extractInkEvidence(stored.drawings, region);
            expect(evidence.truncated, id).toBe(false);
            // Incomplete notes still contain writing. Only the underline
            // controls can be ruled out before any interpretation.
            expect(hasSubstantiveInk(evidence), id).toBe(expected.lines[0] !== "[underline]");
            const paths = stored.drawings[region.page];
            expect(expected.lineStrokeNumbers.flat(), id).toEqual(paths.map((_, i) => i + 1));
            let previousTime = 0;
            let inBounds = true;
            for (const raw of paths) {
                const stroke = parseStoredDrawingPath(raw);
                if (!stroke?.completedAt || stroke.completedAt <= previousTime) throw new Error("Invalid replay time " + id);
                previousTime = stroke.completedAt;
                inBounds &&= stroke.points.every(({ x, y }) => x >= region.x && x <= region.x + region.width
                    && y >= region.y && y <= region.y + region.height);
            }
            expect(inBounds, id).toBe(true);
        }
    });
});
