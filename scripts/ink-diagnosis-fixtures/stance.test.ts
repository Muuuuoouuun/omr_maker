import { describe, expect, it } from "vitest";
import { canonicalStudentAttemptHandwritingCheckpoint } from "@/lib/studentAttemptHandwritingCheckpoint";
import { extractInkEvidence, hasSubstantiveInk } from "@/lib/inkDiagnosis/geometry";
import { renderInkSheet } from "@/lib/inkDiagnosis/render.server";
import { validateInkVisionInput } from "@/lib/inkDiagnosis/vision.server";
import { buildLanguageFixtures } from "./languages.mjs";
import { buildReadingHoldoutFixtures } from "./reading-holdout.mjs";
import { buildStanceFixtures } from "./stance.mjs";

// Fixed author labels, independent of any provider or OCR response.
// Family, key, copied option, first line with an explicit interpretation.
const labels = [
    ["ko-script", 3, 1, 3], ["ko-rain", 4, 4, 2], ["ko-lamps", 5, 2, 3],
    ["en-choir", 1, 1, 3], ["en-camera", 4, 2, 2], ["en-radio", 2, 2, 3],
] as const;
const items = buildStanceFixtures(24203);

describe("copied option, endorsement and rejection", () => {
    it("keeps six new passages independent from earlier exercises", () => {
        const old = [...buildLanguageFixtures(), ...buildReadingHoldoutFixtures()];
        const passages = new Set(items.map(item => item.problemText.split("\n")[0]));
        expect(passages.size).toBe(6);
        expect(items).toHaveLength(18);
        expect(new Set(items.map(item => item.id)).size).toBe(18);
        for (const passage of passages) expect(old.some(item => item.problemText.includes(passage))).toBe(false);
        for (const subject of ["korean", "english"]) {
            expect(items.filter(item => item.subject === subject)).toHaveLength(9);
        }
    });

    it.each(labels)("%s fixes the question, grade and copied ink across the triplet", (family, key, claim, line) => {
        const rows = items.filter(item => item.expected.family === family);
        expect(rows.map(({ expected }) => [expected.variant, expected.kind, expected.line])).toEqual([
            ["copy", "abstain", null], ["endorse", "reasoning", line], ["reject", "supported", line],
        ]);
        const [copied] = rows;
        const [passage, prompt, ...choices] = copied.problemText.split("\n");
        expect(choices.map((choice: string) => choice[0])).toEqual(Array.from("①②③④⑤"));
        expect(prompt.includes("일치하지 않는")).toBe(key === claim);
        expect(copied.expected.lines[0]).toBe(choices[claim - 1].slice(2).replace(/\.$/, "").toLowerCase());
        expect(copied.expected.strokeNumbers).toEqual([]);
        for (const { id, expected, problemText, correctAnswer, selectedAnswer, sitting, drawings } of rows) {
            expect(problemText, id).toBe(copied.problemText);
            expect([sitting, selectedAnswer, correctAnswer, expected.quotedChoice], id).toEqual(["retake", key, key, claim]);
            expect(passage, id).toContain(expected.evidence);
            expect(expected.skill, id).toBeTruthy();
            expect(expected.reason, id).toBeTruthy();
            const prefix = copied.drawings[1];
            expect(drawings[1].slice(0, prefix.length), id).toEqual(prefix);
            if (expected.line !== null) {
                expect(expected.strokeNumbers, id).toEqual(expected.lineStrokeNumbers[line - 1]);
                expect(expected.lines[line - 1].length, id).toBeGreaterThan(5);
            }
        }
        expect(rows[1].expected.lines[line - 1]).not.toBe(rows[2].expected.lines[line - 1]);
    });

    it("matches every handwritten line at the fixed evaluation seed", () => {
        for (const { id, expected, drawings, region } of items) {
            const { steps } = extractInkEvidence(drawings, region);
            expect(steps.map(step => [...new Set(step.fragments.map(f => f.strokeNumber))]), id)
                .toEqual(expected.lineStrokeNumbers);
        }
    });

    it.each([741, 24203, 90127])("preserves the page strokes and marked inference for seed %i", seed => {
        for (const { id, expected, drawings, region } of buildStanceFixtures(seed)) {
            const stored = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            if (!stored) throw new Error("Invalid synthetic pen archive " + id);
            const evidence = extractInkEvidence(stored.drawings, region);
            expect(evidence.truncated, id).toBe(false);
            expect(hasSubstantiveInk(evidence), id).toBe(true);
            const groups = evidence.steps.map(step => [...new Set(step.fragments.map(f => f.strokeNumber))]);
            expect(groups.flat(), id).toEqual(stored.drawings[region.page].map((_, i) => i + 1));
            // The evaluator matches the original stroke numbers even if a
            // change in pen angle splits a copied sentence into two steps.
            if (expected.line) expect(groups, id).toContainEqual(expected.strokeNumbers);
        }
    });

    it("renders every note and validates the exact input shape without making provider calls", async () => {
        for (const { id, subject, problemText, drawings, region, correctAnswer, selectedAnswer } of items) {
            const evidence = extractInkEvidence(drawings, region);
            const inkPng = await renderInkSheet(evidence);
            if (!inkPng || (subject !== "korean" && subject !== "english")) throw new Error("Invalid note " + id);
            expect(validateInkVisionInput({
                inkPng, subject, problemText, selectedAnswer, correctAnswer, answerType: "choice",
                sitting: "retake", stepIds: evidence.steps.map(step => step.id),
            }), id).toBe(true);
        }
    });
});
