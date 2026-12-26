// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { Attempt, Exam, Question } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { buildQuestionResults, summarizeQuestionResults } from "@/lib/premiumAnalytics";
import { inkEvidenceId } from "@/lib/inkDiagnosis/evidenceId";
import { anchorStep, inkComment, linkInkComment, priorAnchorStep } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import PriorStepPicker from "./PriorStepPicker";

afterEach(cleanup);
type Props = ComponentProps<typeof PriorStepPicker>;
const region = { page: 2, x: .1, y: .3, width: .36, height: .3 };
const ticket = {
    mode: "wrong" as const, sourceAttemptId: "original", questionIds: [7], createdAt: "2026-01-02T00:00:00Z",
};

function sitting(retake: boolean, options: Partial<Attempt> = {}, question: Partial<Question> = {}) {
    const exam: Exam = {
        id: "paper", title: "수학", createdAt: "2025-12-01",
        questions: [
            { id: 7, number: 19, answer: 3, score: 4, pdfRegion: region, ...question },
            { id: 8, number: 20, answer: 2, score: 3, pdfRegion: { ...region, x: .55 } },
        ],
    };
    const day = retake ? "2026-01-02" : "2026-01-01";
    const attempt: Attempt = {
        id: retake ? "retry" : "original", studentProfileId: "student", studentId: "student", studentName: "비공개",
        identityType: "registered", organizationId: "org", examTitle: exam.title, examId: exam.id,
        startedAt: day + "T00:00:00Z", finishedAt: day + "T00:30:00Z", score: 0, totalScore: 0,
        status: "completed", answers: { 7: retake ? 3 : 5 }, handwritingArchived: true,
        retake: retake ? ticket : undefined, ...options,
    };
    const questionResults = buildQuestionResults(exam, attempt);
    const totals = summarizeQuestionResults(questionResults);
    const record = { ...attempt, score: totals.earnedScore, totalScore: totals.totalScore, questionResults };
    return { ...record, ...buildCanonicalQuestionResultEvidence(record, questionResults) };
}

const first = sitting(false);
const retry = sitting(true);
const marks = (x: number) => ({ 2: [.34, .43, .52].map(y => JSON.stringify({
    points: [{ x: .14, y }, { x, y: y + .015 }, { x: .26, y }],
})) });
const drawings = marks(.2);
const prior = extractInkEvidence(drawings, region);
const current = extractInkEvidence(marks(.23), region);
const comment = inkComment(retry.questionResults[0], current, 1, "조건을 한 번 더 확인하세요.")!;
const linked = linkInkComment(comment, first.id, prior, 2)!;
const setup = (overrides: Partial<Props> = {}): Props => ({
    attempt: retry, row: retry.questionResults[0], comment, disabled: false,
    loadSitting: vi.fn(async () => ({ attempt: first, drawings })), onChange: vi.fn(), ...overrides,
});
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("opens just the direct source on demand and pairs a manually selected line without touching the retake", async () => {
    const props = setup();
    const view = render(<PriorStepPicker {...props} />);
    expect(screen.getByRole("region", { name: "본시험 필기 연결" })).toBeTruthy();
    expect(props.loadSitting).not.toHaveBeenCalled();
    click("본시험에도 표시");
    fireEvent.click(await screen.findByRole("radio", { name: "3단계" }));
    expect(props.loadSitting).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(screen.queryByText("비공개")).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
    click("본시험 3단계 연결");
    const next = vi.mocked(props.onChange).mock.calls[0][0];
    expect(next).toEqual({ ...comment, id: expect.any(String) });
    expect(anchorStep(next, current)).toBe(1);
    expect(priorAnchorStep(next, first.id, prior)).toBe(3);
    expect(screen.queryByRole("img")).toBeNull();

    view.rerender(<PriorStepPicker {...props} comment={next} suggestedEvidenceId={inkEvidenceId(prior)} suggestedStepId={2} />);
    click("본시험 표시 확인");
    expect((await screen.findByRole("radio", { name: "3단계 · 확인 지점" })).getAttribute("aria-checked")).toBe("true");
    click("본시험 표시 삭제");
    expect(props.onChange).toHaveBeenLastCalledWith(comment);
    expect(props.loadSitting).toHaveBeenCalledTimes(2);
});

it("accepts an approved preview hint only for unchanged ink and never overwrites a manual selection", async () => {
    const props = setup({ suggestedEvidenceId: inkEvidenceId(current), suggestedStepId: 2 });
    const view = render(<PriorStepPicker {...props} />);
    click("본시험에도 표시");
    await screen.findByRole("button", { name: "본시험 1단계 연결" });
    expect(screen.queryByText(/AI가/)).toBeNull();
    view.rerender(<PriorStepPicker {...props} suggestedEvidenceId={inkEvidenceId(prior)} />);
    expect(screen.getByText(/AI가 제안한 본시험 2단계/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "본시험 2단계 연결" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "3단계" }));
    view.rerender(<PriorStepPicker {...props} suggestedEvidenceId={inkEvidenceId(prior)} suggestedStepId={1} />);
    expect(screen.getByRole("button", { name: "본시험 3단계 연결" })).toBeTruthy();
    click("본시험 필기 닫기");
    expect(props.onChange).not.toHaveBeenCalled();
});

it("accepts a previously unanswered question, even when other misses were not retried", async () => {
    const props = setup({ loadSitting: async () => ({ attempt: sitting(false, { answers: {} }), drawings }) });
    render(<PriorStepPicker {...props} />);
    click("본시험에도 표시");
    fireEvent.click(await screen.findByRole("button", { name: "본시험 1단계 연결" }));
    expect(props.onChange).toHaveBeenCalledWith(linkInkComment(comment, first.id, prior, 1));
});

it("matches a serialized report row regardless of property order and recovers from a failed read", async () => {
    const row = { pdfRegion: region, ...retry.questionResults[0] };
    const read = vi.fn<Props["loadSitting"]>().mockResolvedValueOnce(null).mockResolvedValueOnce({ attempt: first, drawings });
    render(<PriorStepPicker {...setup({ row, loadSitting: read })} />);
    click("본시험에도 표시");
    await screen.findByRole("alert");
    click("본시험에도 표시");
    await screen.findByRole("img");
    expect(read.mock.calls).toEqual([[first.id], [first.id]]);
});

it("removes just the earlier mark even after an archive failure", async () => {
    const props = setup({ comment: linked, loadSitting: vi.fn().mockRejectedValue(new Error("private failure")) });
    render(<PriorStepPicker {...props} />);
    click("본시험 표시 확인");
    await screen.findByRole("alert");
    expect(screen.queryByText(/private/)).toBeNull();
    click("본시험 표시 삭제");
    expect(props.onChange).toHaveBeenCalledExactlyOnceWith(comment);
});

it("does not mark a different line after the archive changes", async () => {
    const props = setup({ comment: linked, loadSitting: async () => ({ attempt: first, drawings: marks(.22) }) });
    render(<PriorStepPicker {...props} />);
    click("본시험 표시 확인");
    await screen.findByText(/이전 표시와 필기가 일치하지 않습니다/);
    expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
});

it("blocks edits while the teacher is saving and never opens a disabled picker", async () => {
    const props = setup({ comment: linked, disabled: true });
    const view = render(<PriorStepPicker {...props} />);
    click("본시험 표시 확인");
    click("본시험 표시 삭제");
    expect(props.loadSitting).not.toHaveBeenCalled();
    view.rerender(<PriorStepPicker {...props} disabled={false} />);
    click("본시험 표시 확인");
    fireEvent.click(await screen.findByRole("radio", { name: "3단계" }));
    view.rerender(<PriorStepPicker {...props} />);
    click("본시험 3단계 연결");
    expect(props.onChange).not.toHaveBeenCalled();
});

it("never requests a source for a noncanonical, unrelated, guest or custom retake", () => {
    const props = setup();
    const view = render(<PriorStepPicker {...props} />);
    for (const attempt of [
        first, { ...retry, questionResultsFullEvidenceHash: undefined },
        sitting(true, { identityType: "guest", guestId: "g" }),
        sitting(true, { studentProfileId: "other" }), sitting(true, { organizationId: undefined }),
        sitting(true, { retake: { ...ticket, mode: "custom" } }),
        sitting(true, { retake: { ...ticket, sourceAttemptId: "../original" } }),
        sitting(true, {}, { pdfRegion: undefined }),
    ]) {
        view.rerender(<PriorStepPicker {...props} attempt={attempt} row={attempt.questionResults[0]} />);
        expect(screen.queryByRole("button")).toBeNull();
    }
    view.rerender(<PriorStepPicker {...props} row={{ ...props.row, subject: "영어" }} />);
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<PriorStepPicker {...props} comment={{ ...comment, questionNumber: 20 }} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(props.loadSitting).not.toHaveBeenCalled();
});

it.each([
    ["unrelated sitting", { ...first, id: "another" }],
    ["another student", sitting(false, { studentId: "other", studentProfileId: "other" })],
    ["another school", sitting(false, { organizationId: "other" })],
    ["a retake chain", sitting(false, { retake: { ...ticket, sourceAttemptId: "root" } })],
    ["previously correct", sitting(false, { answers: { 7: 3 } })],
    ["subject mismatch", sitting(false, {}, { tags: { subject: "영어" } })],
    ["changed crop", sitting(false, {}, { pdfRegion: { ...region, x: .11 } })],
    ["only an inferred crop", sitting(false, {}, { pdfRegion: undefined, pdfLocation: { page: 2, x: .1, y: .31 } })],
    ["changed answer key", sitting(false, {}, { answer: 1 })],
    ["invalid grade", { ...first, questionResultsFullEvidenceHash: "sha256:" + "a".repeat(64) }],
    ["mismatched remote handwriting", { ...first, drawingsRef: {
        store: "remote", key: "stroke-key", kind: "attempt_handwriting", attemptId: "other", organizationId: "org",
    } }],
    ["unarchived work", { ...first, handwritingArchived: false }],
] as const)("does not show or link %s", async (_, attempt) => {
    const props = setup({ loadSitting: async () => ({ attempt, drawings }) });
    render(<PriorStepPicker {...props} />);
    click("본시험에도 표시");
    await screen.findByRole("alert");
    expect(screen.queryByRole("img")).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
});

it.each([0, 4097])("rejects empty or truncated archives (%i strokes)", async count => {
    const paths: string[] = Array(count).fill(drawings[2][0]);
    const props = setup({ loadSitting: async () => ({ attempt: first, drawings: { 2: paths } }) });
    render(<PriorStepPicker {...props} />);
    click("본시험에도 표시");
    await screen.findByRole("alert");
    expect(screen.queryByRole("img")).toBeNull();
});

it("ignores a pending result when the active retake note moves", async () => {
    const read = Promise.withResolvers<{ attempt: Attempt; drawings: typeof drawings }>();
    const props = setup({ loadSitting: () => read.promise });
    const view = render(<PriorStepPicker {...props} />);
    click("본시험에도 표시");
    expect(screen.getByRole("status")).toBeTruthy();
    view.rerender(<PriorStepPicker {...props} comment={inkComment(props.row, current, 2, "확인하세요.")!} />);
    await act(async () => { read.resolve({ attempt: first, drawings }); await read.promise; });
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("button", { name: "본시험에도 표시" }).getAttribute("aria-expanded")).toBe("false");
    expect(props.onChange).not.toHaveBeenCalled();
});
