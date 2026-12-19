import { describe, expect, it } from "vitest";
import { parseStoredDrawingPath } from "@/lib/drawingPath";
import { extractInkEvidence, hasSubstantiveInk } from "@/lib/inkDiagnosis/geometry";
import { canonicalStudentAttemptHandwritingCheckpoint } from "@/lib/studentAttemptHandwritingCheckpoint";
import { buildInkFixtures } from "./index.mjs";
import { buildLanguageFixtures } from "./languages.mjs";
import { buildPairedFixtures } from "./paired.mjs";

const originals = new Map([...buildInkFixtures(), ...buildLanguageFixtures()].map(item => [item.id, item]));
const pairs = buildPairedFixtures();
const selection = /^\([1-5]\)$/;

describe("changed handwriting on the same synthetic question", () => {
    it("preserves the original paper and starts a later sitting with its own answer and strokes", () => {
        expect(new Set(pairs.map(pair => pair.id)).size).toBe(pairs.length);
        const initial = pairs.filter(pair => pair.expected.link?.change !== "repeated");
        expect(new Set(initial.map(pair => pair.originalId)).size).toBe(18);
        for (const pair of pairs) {
            const { id, originalId, questionNumber, answerType, problemText, region, correctAnswer, selectedAnswer } = pair;
            const original = originals.get(originalId);
            if (!original) throw new Error("Unlinked retake " + id);
            expect(originals.has(id), id).toBe(false);
            expect(original, id).toMatchObject({ questionNumber, answerType, problemText, region, correctAnswer });
            expect(pair.subject, id).toBe("subject" in original ? original.subject : "math");
            if (pair.expected.link?.change !== "repeated") expect(selectedAnswer, id).not.toBe(original.selectedAnswer);
            expect(selectedAnswer, id).toBeGreaterThan(0);
            expect(selectedAnswer, id).toBeLessThanOrEqual(answerType === "choice" ? 5 : 999);
            expect(pair.expected.lines, id).not.toEqual(original.expected.lines);
            const previous = original.drawings[region.page];
            const first = parseStoredDrawingPath(pair.drawings[region.page][0])!;
            const last = parseStoredDrawingPath(previous[previous.length - 1])!;
            expect(first.completedAt, id).toBeGreaterThan(last.completedAt!);
            expect(first.points, id).not.toEqual(parseStoredDrawingPath(previous[0])?.points);
        }
    });

    it.each(["math", "korean", "english"])("separates answer accuracy from visible reasoning in %s", subject => {
        const group = pairs.filter(pair => pair.subject === subject);
        const changes = group.map(pair => pair.expected.link?.change ?? "none");
        for (const change of ["repaired", "repeated", "different", "none"]) {
            expect(changes.filter(entry => entry === change)).toHaveLength(2);
        }
        const controls = group.filter(pair => pair.expected.kind === "abstain");
        expect(group.some(pair => pair.expected.kind === "supported")).toBe(true);
        expect(group.some(pair => pair.expected.kind === "reasoning" && pair.selectedAnswer === pair.correctAnswer)).toBe(true);
        expect(group.some(pair => pair.selectedAnswer !== pair.correctAnswer)).toBe(true);
        expect(controls.some(({ expected }) => expected.lines[0] === "[underline]" || selection.test(expected.lines[0]))).toBe(true);
        expect(controls.some(({ expected }) => expected.lines[0] !== "[underline]" && !selection.test(expected.lines[0]))).toBe(true);
        for (const { originalId, id, selectedAnswer, correctAnswer, expected, answerType } of group) {
            if (selectedAnswer !== correctAnswer) {
                expect(expected.kind, id).toBe("reasoning");
                const previous = originals.get(originalId)!.expected;
                expect(previous.kind, id).toBe("reasoning");
                if (expected.link?.change === "different") expect(expected.line, id).not.toBe(previous.line);
            }
            if (expected.kind === "abstain") {
                expect(expected.line, id).toBeNull();
                expect(expected.strokeNumbers, id).toEqual([]);
                expect(expected.link, id).toBeNull();
            } else {
                const previous = originals.get(originalId)!.expected;
                expect(previous.kind, id).toBe("reasoning");
                expect(expected.link?.priorLine, id).toBe(previous.line);
                expect(expected.kind, id).toBe(expected.link?.change === "repaired" ? "supported" : "reasoning");
                expect(expected.line, id).toBeGreaterThan(0);
                expect(expected.line, id).toBeLessThan(expected.lines.length);
                expect(expected.strokeNumbers.length, id).toBeGreaterThan(0);
                const terminal = expected.lines.at(-1);
                if (answerType === "choice") expect(terminal, id).toBe("(" + selectedAnswer + ")");
                else expect(terminal?.split("=").at(-1), id).toBe(String(selectedAnswer));
            }
        }
    });

    it.each([
        ["erased-correction-repeat", "6x=48+12", "6x=48+12"],
        ["power-rule-repeat", "(2x)'=2x", "(2x)'=2x"],
        ["korean-03-repeat", "나 → 누나가 씀", "나 → 누나가 모자 씀"],
        ["korean-04-repeat", "전시장 → 다리", "전시장 → 다리 건설"],
        ["english-01-repeat", "no waiting", "waiting gone"],
        ["english-05-repeat", "주어 = prizes", "head = prizes"],
    ])("links matching false statements in %s, independently of either answer", (id, before, after) => {
        const { originalId, expected } = pairs.find(item => item.id === id)!;
        const previous = originals.get(originalId)!.expected;
        expect(expected.link?.change).toBe("repeated");
        expect(previous.lines[expected.link!.priorLine - 1]).toBe(before);
        expect(expected.lines[expected.line! - 1]).toBe(after);
    });

    it("includes repeats with an unchanged miss, another miss, and a correct submission", () => {
        const outcomes = pairs.filter(pair => pair.expected.link?.change === "repeated").map(pair => {
            if (pair.selectedAnswer === pair.correctAnswer) return "correct";
            return pair.selectedAnswer === originals.get(pair.originalId)!.selectedAnswer ? "same" : "changed";
        });
        expect(new Set(outcomes)).toEqual(new Set(["correct", "same", "changed"]));
    });

    it("distinguishes two directly contradicted readings of the museum passage", () => {
        const before = originals.get("english-02")!;
        const after = pairs.find(pair => pair.id === "english-02-retake")!;
        const [passage, options] = before.problemText.split("①");
        expect(passage).toContain("spent the most time at exhibits without labels");
        expect(passage).toContain("At those exhibits, a guide asked them to guess");
        expect(options).toContain("② A guide invited visitors to think. ③ There was no guide. ④ Each exhibit had a short label.");
        expect(before).toMatchObject({ correctAnswer: 2, selectedAnswer: 4, expected: { line: 3 } });
        expect(before.expected.lines[2]).toBe("longest → labels");
        expect(after).toMatchObject({
            correctAnswer: 2, selectedAnswer: 2,
            expected: { kind: "reasoning", line: 1, link: { priorLine: 3, change: "different" } },
        });
        expect(after.expected.lines[0]).toBe("longest → no guide");
    });

    it.each([
        ["linear-sign", "3x=24+6"],
        ["korean-01", "바람 타고 멀리 이동"],
        ["english-01", "longest wait ↓"],
    ])("anchors %s to the new work before the answer", (originalId, repair) => {
        const pair = pairs.find(item => item.originalId === originalId)!;
        expect(pair.expected).toMatchObject({ kind: "supported", line: 2 });
        expect(pair.expected.lines[1]).toBe(repair);
        expect(pair.expected.strokeNumbers).toEqual(pair.expected.lineStrokeNumbers[1]);
        expect(pair.selectedAnswer).toBe(pair.correctAnswer);
    });

    it("replays a seed exactly and changes the writer independently of each diagnosis", () => {
        expect(buildPairedFixtures(741)).toEqual(pairs);
        const another = buildPairedFixtures(13);
        pairs.forEach(({ drawings, expected, id }, i) => {
            expect(another[i].drawings, id).not.toEqual(drawings);
            expect(another[i].expected, id).toMatchObject({
                kind: expected.kind, lines: expected.lines, line: expected.line, link: expected.link,
            });
        });
    });

    it.each([741, 13, 90127])("locates the annotated strokes after checkpoint replay for seed %i", seed => {
        const prior = new Map([...buildInkFixtures(seed), ...buildLanguageFixtures(seed)].map(item => [item.id, item]));
        for (const { drawings, region, id, originalId, expected } of buildPairedFixtures(seed)) {
            const checkpoint = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings });
            if (!checkpoint) throw new Error("Rejected synthetic handwriting " + id);
            const paths = checkpoint.drawings[region.page];
            const evidence = extractInkEvidence(checkpoint.drawings, region);
            const lines = evidence.steps.map(step => [...new Set(step.fragments.map(fragment => fragment.strokeNumber))]);
            expect(evidence.truncated, id).toBe(false);
            expect(expected.lineStrokeNumbers.flat(), id).toEqual(paths.map((_, index) => index + 1));
            expect(lines, id).toEqual(expected.lineStrokeNumbers);
            if (expected.line) expect(lines[expected.line - 1], id).toEqual(expected.strokeNumbers);
            if (expected.link) {
                const original = prior.get(originalId)!;
                const stored = canonicalStudentAttemptHandwritingCheckpoint({ schemaVersion: 1, drawings: original.drawings });
                if (!stored) throw new Error("Rejected original handwriting " + originalId);
                const previous = extractInkEvidence(stored.drawings, original.region);
                const step = previous.steps[expected.link.priorLine - 1];
                expect(previous.truncated, originalId).toBe(false);
                expect([...new Set(step.fragments.map(f => f.strokeNumber))], originalId).toEqual(original.expected.strokeNumbers);
            }
            // A written choice is legible ink but still not evidence of a reasoning step.
            expect(hasSubstantiveInk(evidence), id).toBe(expected.lines[0] !== "[underline]");
            let time = 0;
            for (const raw of paths) {
                const path = parseStoredDrawingPath(raw);
                if (!path?.completedAt || path.completedAt <= time) throw new Error("Invalid stroke order " + id);
                time = path.completedAt;
                expect(path.points.every(({ x, y }) => x >= region.x && x <= region.x + region.width
                    && y >= region.y && y <= region.y + region.height), id).toBe(true);
            }
        }
    });
});
