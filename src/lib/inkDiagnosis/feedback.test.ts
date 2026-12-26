import { describe, expect, it } from "vitest";
import type { QuestionResult, SolutionEvent } from "@/types/omr";
import { buildInkFixtures } from "../../../scripts/ink-diagnosis-fixtures/index.mjs";
import { extractInkEvidence } from "./geometry";
import { inkEvidenceId } from "./evidenceId";
import {
    anchorStep, answerChangeObservation, hasPriorAnchor, inkComment, isInkComment, linkInkComment,
    MAX_INK_COMMENT, priorAnchorStep, unlinkInkComment, updateInkComments,
} from "./feedback";

const row = { questionId: 17, questionNumber: 9, status: "wrong", selectedAnswer: 3, correctAnswer: 4 } as QuestionResult;
const fixture = buildInkFixtures()[0];
const sheet = extractInkEvidence(fixture.drawings, fixture.region);
const note = inkComment(row, sheet, 2, "  두 번째 줄의 부호를 확인해 보세요. ")!;

describe("returned ink anchors", () => {
    it("matches only the teacher's question, visible step and page", () => {
        expect(note.body).toBe("두 번째 줄의 부호를 확인해 보세요.");
        expect(anchorStep(note, sheet)).toBe(2);
        expect(anchorStep({ ...note, questionId: 8 }, sheet)).toBeNull();
        expect(anchorStep(note, { ...sheet, region: { ...sheet.region, page: sheet.region.page + 1 } })).toBeNull();
        expect(anchorStep(note, { ...sheet, truncated: true })).toBeNull();
        expect(anchorStep(note, { ...sheet, steps: sheet.steps.slice(2) })).toBeNull();
        const edited = structuredClone(sheet);
        edited.steps[1].fragments[0].points[0].x += .01;
        expect(anchorStep(note, edited)).toBeNull();
        expect(inkEvidenceId(sheet)).not.toBe(inkEvidenceId(edited));
        expect(note.body).toContain("부호");
    });

    it("keeps a visible anchor despite a clock discrepancy but never transfers it across a moved line", () => {
        const edited = structuredClone(sheet);
        edited.steps[1].fragments[0].completedAt = 1;
        edited.steps[1].fragments[0].points[0].y += Number.EPSILON;
        expect(inkEvidenceId(sheet)).toBe(inkEvidenceId(edited));
        expect(anchorStep(note, edited)).toBe(2);
        edited.steps[1].id = 12;
        expect(anchorStep(note, edited)).toBeNull();
    });

    it("preserves other comments, rejecting unknown locations and accidental collisions", () => {
        const next = inkComment(row, sheet, 1, "다시 확인해 볼까요?")!;
        const other = inkComment({ ...row, questionId: 22 }, sheet, 2, "별도 메모")!;
        const hidden = { ...note, visibility: "teacher_only" as const };
        const plain = { ...note, id: "ink:v1:unrelated" };
        const original = [plain, hidden, other, note];
        expect(isInkComment(hidden)).toBe(false);
        expect(isInkComment(plain)).toBe(false);
        expect(updateInkComments(original, row.questionId, next)).toEqual([plain, hidden, other, next]);
        expect(updateInkComments(original, row.questionId, null)).toEqual([plain, hidden, other]);
        expect(updateInkComments(original, row.questionId, other)).toBe(original);
        expect(updateInkComments(original, row.questionId, hidden)).toBe(original);
        expect(inkComment(row, sheet, 900, "메모")).toBeNull();
        expect(inkComment(row, sheet, 2, "  ")).toBeNull();
        expect(inkComment(row, sheet, 2, "가".repeat(MAX_INK_COMMENT + 1))).toBeNull();
        expect(inkComment(row, { ...sheet, truncated: true }, 2, "메모")).toBeNull();
    });
});

describe("teacher-selected prior anchors", () => {
    const source = "prior_" + "a".repeat(250);
    const prior = structuredClone(sheet);
    prior.steps[0].fragments[0].points[0].x += .01;
    const pair = linkInkComment(note, source, prior, 1)!;

    it("still reads v1 locators outside today's pairing limits without rewriting them", () => {
        const legacy = { ...sheet, steps: [{ ...sheet.steps[0], id: 25 }] };
        const existing = inkComment(row, legacy, 25, note.body)!;
        expect(isInkComment(existing)).toBe(true);
        expect(anchorStep(existing, legacy)).toBe(25);
        expect(linkInkComment(existing, source, prior, 1)).toBeNull();
        expect(unlinkInkComment(existing)).toBe(existing);
    });

    it("adds one opaque prior locator and removes it without touching the original note", () => {
        expect(note.id).toMatch(/^ink:v1:/);
        expect(hasPriorAnchor(note)).toBe(false);
        expect(priorAnchorStep(note, source, prior)).toBeNull();
        expect(unlinkInkComment(note)).toBe(note);
        expect(isInkComment(pair)).toBe(true);
        expect(hasPriorAnchor(pair)).toBe(true);
        expect(pair.id).toMatch(/^ink:v2:\d+:2:\d+:\d+:[a-f0-9]{64}:1:[a-f0-9]{64}$/);
        expect(pair.id).not.toContain("prior_");
        expect(pair).toEqual({ ...note, id: pair.id });
        const extra = { ...note, sourceAttemptId: source, analysis: "suggestion" };
        expect(linkInkComment(extra, source, prior, 1)).toEqual(pair);
        expect(anchorStep(pair, sheet)).toBe(2);
        expect(priorAnchorStep(pair, source, prior)).toBe(1);
        const edited = { ...pair, body: "가".repeat(MAX_INK_COMMENT) };
        expect(linkInkComment(edited, source, prior, 1)).toEqual(edited);
        const replaced = linkInkComment(edited, source, prior, 2)!;
        expect(priorAnchorStep(replaced, source, prior)).toBe(2);
        expect(unlinkInkComment(replaced)).toEqual({ ...note, body: edited.body });
        const hidden = { ...pair, visibility: "teacher_only" as const };
        expect(updateInkComments([hidden, pair], row.questionId, replaced)).toEqual([hidden, replaced]);
        expect(updateInkComments([hidden, pair], row.questionId, null)).toEqual([hidden]);
    });

    it("binds the earlier submission, question, current locator, chosen line and full visible crop", () => {
        expect(priorAnchorStep(pair, "different", prior)).toBeNull();
        expect(priorAnchorStep(pair, source, sheet)).toBeNull();
        const other = inkComment(row, sheet, 1, note.body)!;
        for (const moved of [
            { ...pair, questionId: 23 }, { ...pair, questionNumber: 5 },
            { ...pair, id: pair.id.replace(note.id.slice(7), other.id.slice(7)) },
            { ...pair, id: pair.id.replace(/:1:([0-9a-f]{64})$/, ":2:$1") },
        ]) expect(priorAnchorStep(moved, source, prior)).toBeNull();
        const edited = structuredClone(prior);
        edited.steps[0].fragments[0].completedAt = 2;
        expect(priorAnchorStep(pair, source, edited)).toBe(1);
        edited.steps[1].fragments[0].points[0].y += .002;
        for (const stale of [
            edited, { ...prior, steps: prior.steps.slice(0, 1) },
            { ...prior, region: { ...prior.region, x: prior.region.x + .001 } },
        ]) expect(priorAnchorStep(pair, source, stale)).toBeNull();
        expect(anchorStep(pair, edited)).toBeNull();
        expect(anchorStep(pair, sheet)).toBe(2);
    });

    it("fails closed on partial IDs, absent geometry, invalid selections and private notes", () => {
        for (const id of [
            "plain", pair.id.slice(0, -1), pair.id + ":1", pair.id.replace("v2", "v3"),
            pair.id.replace(/^ink:v2:\d+:/, "ink:v2:0:"), pair.id.replace(/:1:([0-9a-f]{64})$/, ":25:$1"),
        ]) {
            const broken = { ...pair, id };
            expect(isInkComment(broken)).toBe(false);
            expect(hasPriorAnchor(broken)).toBe(false);
            expect(anchorStep(broken, sheet)).toBeNull();
            expect(priorAnchorStep(broken, source, prior)).toBeNull();
            expect(linkInkComment(broken, source, prior, 1)).toBeNull();
            expect(unlinkInkComment(broken)).toBe(broken);
        }
        for (const invalid of [
            { ...note, visibility: "teacher_only" as const }, { ...note, questionId: 0 },
            { ...note, body: " " }, { ...note, body: "가".repeat(MAX_INK_COMMENT + 1) },
        ]) expect(linkInkComment(invalid, source, prior, 1)).toBeNull();
        for (const id of ["", " prior", "../source", "source\n", source + "_"]) expect(linkInkComment(note, id, prior, 1)).toBeNull();
        for (const step of [0, 1.5, 25, NaN, undefined as unknown as number]) expect(linkInkComment(note, source, prior, step)).toBeNull();
        const damaged = structuredClone(prior);
        damaged.steps[1].fragments[0].points[0].x = NaN;
        for (const broken of [
            undefined as unknown as typeof prior, damaged, { ...prior, truncated: true }, { ...prior, steps: [] },
            { ...prior, region: { ...prior.region, page: prior.region.page + 1 } },
            { ...prior, steps: [prior.steps[0], prior.steps[0]] }, { ...prior, steps: [{ ...prior.steps[0], fragments: [] }] },
        ]) {
            expect(linkInkComment(note, source, broken, 1)).toBeNull();
            expect(priorAnchorStep(pair, source, broken)).toBeNull();
        }
    });
});

describe("device observations", () => {
    const step = { ...sheet.steps[0], startedAt: 200, endedAt: 300 };
    const before: SolutionEvent = { order: 1, kind: "answer", value: 4, at: 100 };
    const after: SolutionEvent = { order: 2, kind: "answer", value: 3, at: 400 };
    it("requires valid chronological events on both sides of the step for a change", () => {
        expect(answerChangeObservation([before, after], row, step)).toContain("전에는 정답");
        expect(answerChangeObservation([{ ...before, value: 1 }, after], row, step)).toContain("1번");
        for (const events of [
            [], [before], [after], [after, before], [{ ...before, at: 420 }, after],
            [{ ...before, value: 8 }, after], [before, { ...after, at: 300 }], [before, { ...after, value: 1 }],
        ]) expect(answerChangeObservation(events, row, step)).toBeUndefined();
        expect(answerChangeObservation([before, after], row, { ...step, startedAt: -1 })).toBeUndefined();
        expect(answerChangeObservation([before, after], row, { ...step, endedAt: 50 })).toBeUndefined();
    });

    it("does not mislabel a numeric prefix or a cleared answer as a wrong selection", () => {
        const numeric = { ...row, answerType: "numeric" as const, selectedAnswer: 345 };
        const observed = answerChangeObservation([before, after, { ...after, value: 345, at: 410, order: 3 }], numeric, step);
        expect(observed).toContain("단답형");
        expect(observed).not.toContain("정답");
        const cleared = answerChangeObservation([before, { at: 400, order: 2, kind: "clear" }],
            { ...numeric, status: "unanswered", selectedAnswer: undefined }, step);
        expect(cleared).toContain("미응답");
        expect(cleared).not.toContain("입력");
    });
});
