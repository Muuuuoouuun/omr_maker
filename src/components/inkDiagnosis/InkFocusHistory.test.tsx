// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { loadPriorInkFocus } from "@/app/actions/inkFocusHistory";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { inkComment, linkInkComment } from "@/lib/inkDiagnosis/feedback";
import { focusOptions, type InkFocusHistory as Result } from "@/lib/inkDiagnosis/focus";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import { buildQuestionResults, summarizeQuestionResults } from "@/lib/premiumAnalytics";
import type { Attempt, Exam, Question } from "@/types/omr";
import InkFocusHistory from "./InkFocusHistory";

vi.mock("@/app/actions/inkFocusHistory", () => ({ loadPriorInkFocus: vi.fn() }));
const load = vi.mocked(loadPriorInkFocus);
afterEach(() => { cleanup(); load.mockReset(); });

const region = { page: 1, x: .05, y: .1, width: .4, height: .4 };
function sitting(day: number, extra: Partial<Attempt> = {}, changes: Partial<Question> = {}) {
    const date = new Date(Date.UTC(2026, 0, day)).toISOString().slice(0, 10);
    const attempt: Attempt = {
        id: "attempt-" + day, organizationId: "org", studentProfileId: "member", studentId: "member",
        studentName: "학생 이름", identityType: "registered", examId: "exam-" + day, examTitle: "수학 연습 " + day,
        startedAt: date + "T00:00:00Z", finishedAt: date + "T00:40:00Z", handwritingArchived: true,
        answers: { 7: 1 }, status: "completed", score: 0, totalScore: 0, ...extra,
    };
    const exam: Exam = {
        id: attempt.examId, title: attempt.examTitle, createdAt: "2025-12-01",
        questions: [{ id: 7, number: 15, answer: 3, score: 4, pdfRegion: region, ...changes }],
    };
    const questionResults = buildQuestionResults(exam, attempt);
    const totals = summarizeQuestionResults(questionResults);
    const record = { ...attempt, questionResults, score: totals.earnedScore, totalScore: totals.totalScore };
    return { ...record, ...buildCanonicalQuestionResultEvidence(record, questionResults) };
}

const first = sitting(1);
const corrected = sitting(2, {
    examId: first.examId, examTitle: first.examTitle, answers: { 7: 3 },
    retake: { mode: "wrong", sourceAttemptId: first.id, questionIds: [7], createdAt: "2026-01-02T00:00:00Z" },
});
const current = sitting(20, {}, { number: 4 });
const setup = (attempt = current, history: readonly Attempt[] = [first, corrected]) => ({
    attempt, history, row: attempt.questionResults[0], disabled: false, onChange: vi.fn(),
});
const evidence = extractInkEvidence({ 1: [JSON.stringify({ points: [{ x: .12, y: .25 }, { x: .33, y: .28 }] })] }, region);
const note = inkComment(current.questionResults[0], evidence, 1, "선생님의 메모 본문")!;
const ref = (a: typeof first) => ({
    attemptId: a.id, examId: a.examId, questionId: 7, questionNumber: a.questionResults[0].questionNumber,
});
const open = () => fireEvent.click(screen.getByText("다른 시험의 풀이와 연결"));
const select = (value = "math.sign") =>
    fireEvent.change(screen.getByRole("combobox", { name: "다음 시험에서 확인할 기준" }), { target: { value } });
const search = () => fireEvent.click(screen.getByRole("button", { name: "이 기준의 이전 풀이 찾기" }));

it("offers only subject criteria and keeps the complete paired comment until explicit apply or delete", () => {
    const props = setup(corrected);
    const linked = linkInkComment(inkComment(props.row, evidence, 1, note.body)!, first.id, evidence, 1)!;
    const view = render(<InkFocusHistory {...props} comment={linked} />);
    open();
    const choices = within(screen.getByRole("combobox")).getAllByRole("option") as HTMLOptionElement[];
    expect(choices.map(item => item.value)).toEqual(["", ...focusOptions("math").map(o => o.value)]);
    select();
    expect(screen.getByText(focusOptions("math")[0].prompt)).toBeTruthy();
    expect(props.onChange).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "기준 반영" }));
    const applied = { ...linked, inkFocus: "math.sign" as const };
    expect(props.onChange).toHaveBeenCalledWith(applied);
    view.rerender(<InkFocusHistory {...props} comment={applied} />);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("math.sign");
    select("");
    expect(props.onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "기준 삭제" }));
    expect(props.onChange).toHaveBeenLastCalledWith(linked);
    expect(load).not.toHaveBeenCalled();
});

it("searches without a note and shows only the approved rows, including a recovered retake", async () => {
    const blank = sitting(3, { answers: {} });
    const props = setup(current, [first, corrected, blank]);
    load.mockResolvedValue({ status: "ok", limited: true, matches: [ref(corrected), ref(blank), ref(blank)] });
    render(<InkFocusHistory {...props} />);
    open();
    select();
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByText("기준 반영")).toBeNull();
    search();
    expect(await screen.findAllByRole("link")).toHaveLength(2);
    expect(load).toHaveBeenCalledExactlyOnceWith({ attemptId: current.id, questionId: 7, focus: "math.sign" });
    const recovered = screen.getByRole("link", { name: /수학 연습 1.*15번.*정답.*재시험/ });
    expect(recovered.getAttribute("href")).toBe("/teacher/attempt/attempt-2?view=report&question=15");
    expect(recovered.getAttribute("target")).toBe("_blank");
    expect(screen.getByRole("link", { name: /미응답/ })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("일부 기록");
    expect(screen.queryByText(/학생 이름|선생님의 메모 본문/)).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
});

it("shows the returned criterion as text, never applies an edit, and drops links removed from live history", async () => {
    const props = { ...setup(), readOnly: true, comment: { ...note, inkFocus: "math.sign" as const } };
    load.mockResolvedValue({ status: "ok", matches: [ref(first)], limited: false });
    const view = render(<InkFocusHistory {...props} />);
    open();
    expect(screen.getByText("반환한 기준 · 이항과 부호")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/기준 삭제|기준 반영/)).toBeNull();
    search();
    expect(await screen.findByRole("link", { name: /오답/ })).toBeTruthy();
    view.rerender(<InkFocusHistory {...props} history={[]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/수학 연습 1/)).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
});

it("can compare a different criterion after return without changing the recorded one", async () => {
    const props = setup();
    render(<InkFocusHistory {...props} readOnly comment={{ ...note, inkFocus: "math.sign" }} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "다른 기준으로 찾기" }));
    fireEvent.change(screen.getByRole("combobox", { name: "이전 풀이 조회 기준" }), { target: { value: "math.cases" } });
    load.mockResolvedValue({ status: "ok", matches: [], limited: false });
    search();
    expect(await screen.findByText("이 기준으로 확인된 이전 풀이가 없습니다.")).toBeTruthy();
    expect(load).toHaveBeenCalledExactlyOnceWith({ attemptId: current.id, questionId: 7, focus: "math.cases" });
    expect(screen.getByText("반환한 기준 · 이항과 부호")).toBeTruthy();
    expect(screen.queryByText(/기준 삭제|기준 반영/)).toBeNull();
    expect(props.onChange).not.toHaveBeenCalled();
});

it.each([["국어", "korean.scope"], ["영어", "english.scope"]])(
    "chooses the %s option list from a transported untagged KICE result", (course, value) => {
        const props = setup(sitting(18, { examTitle: "2027학년도 대학수학능력시험 " + course + " 영역" }));
        render(<InkFocusHistory {...props} row={structuredClone(props.row)} />);
        open();
        select(value);
        expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(value);
        expect(screen.queryByRole("option", { name: "이항과 부호" })).toBeNull();
        expect(load).not.toHaveBeenCalled();
    },
);

it("rejects an ambiguous retake source or a changed location for the same printed number", async () => {
    const shifted = sitting(1, {}, { pdfRegion: { ...region, x: .53 } });
    const props = setup(current, [first, first, corrected]);
    const view = render(<InkFocusHistory {...props} />);
    open();
    select();
    load.mockResolvedValue({ status: "ok", matches: [ref(corrected)], limited: false });
    search();
    expect(await screen.findByText(/이 기준으로 확인된 이전 풀이가 없습니다/)).toBeTruthy();
    view.rerender(<InkFocusHistory {...props} history={[first, corrected]} />);
    expect(screen.getByRole("link")).toBeTruthy();
    view.rerender(<InkFocusHistory {...props} history={[shifted, corrected]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
});

it("rejects wrong-subject, out-of-scope, stale, ambiguous or unproven local records, even when cited", async () => {
    const issued = sitting(10);
    const tampered = structuredClone(sitting(11));
    tampered.questionResults[0].correctAnswer = 4;
    const wrong = [
        sitting(3, { studentProfileId: "else", studentId: "else" }),
        sitting(4, { identityType: "temporary" }), sitting(5, { organizationId: "else" }),
        sitting(6, { examId: current.examId }), sitting(7, { examTitle: "영어" }),
        sitting(8, { answers: { 7: 3 } }), sitting(9, { guestId: "guest" }), issued, tampered,
        sitting(12, { studentProfileId: undefined }), sitting(13, { examTitle: "국어" }),
        sitting(14, { finishedAt: current.startedAt }), sitting(21), corrected,
    ];
    const props = setup(current, [...wrong, issued, sitting(15)]);
    load.mockResolvedValue({
        status: "ok", limited: false, matches: [
            ...wrong.map(ref), { ...ref(sitting(15)), questionNumber: 1 }, { ...ref(sitting(15)), questionId: 9 },
            { ...ref(sitting(15)), examId: "other" }, ref(first),
        ],
    });
    render(<InkFocusHistory {...props} />);
    open();
    select();
    search();
    expect(await screen.findByText(/이 기준으로 확인된 이전 풀이가 없습니다/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/수학 연습|국어|영어/)).toBeNull();
});

it("keeps disabled controls inert, prevents double requests and isolates delayed results by criterion and sitting", async () => {
    const props = setup();
    const view = render(<InkFocusHistory {...props} comment={{ ...note, inkFocus: "math.sign" }} disabled />);
    open();
    search();
    fireEvent.click(screen.getByRole("button", { name: "기준 삭제" }));
    expect(load).not.toHaveBeenCalled();
    expect(props.onChange).not.toHaveBeenCalled();
    let finish!: (r: Result) => void;
    load.mockImplementation(() => new Promise<Result>(resolve => { finish = resolve; }));
    view.rerender(<InkFocusHistory {...props} comment={{ ...note, inkFocus: "math.sign" }} />);
    search();
    search();
    expect(load).toHaveBeenCalledTimes(1);
    select("math.condition");
    await act(async () => finish({ status: "ok", limited: false, matches: [ref(first)] }));
    expect(screen.queryByRole("link")).toBeNull();
    search();
    view.rerender(<InkFocusHistory {...setup(sitting(22))} />);
    await act(async () => finish({ status: "ok", limited: false, matches: [ref(first)] }));
    open();
    expect(screen.queryByRole("link")).toBeNull();
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("");
});

it("allows lookup for a corrected current retake, reports service errors privately and permits retry", async () => {
    const props = setup(corrected);
    load.mockRejectedValueOnce(new Error("비공개 서버 정보")).mockResolvedValueOnce({ status: "ok", matches: [], limited: false });
    render(<InkFocusHistory {...props} />);
    open();
    select();
    search();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/비공개 서버 정보/)).toBeNull();
    search();
    expect(await screen.findByText("이 기준으로 확인된 이전 풀이가 없습니다.")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
});

it("does not expose controls on a stale question, a guest, an unsupported subject, or an ordinary correct answer", () => {
    const props = setup();
    const view = render(<InkFocusHistory {...props} row={{ ...props.row, score: 99 }} />);
    expect(view.container.childElementCount).toBe(0);
    for (const extra of [{ guestId: "guest" }, { examTitle: "한국사" }, { answers: { 7: 3 } }]) {
        view.rerender(<InkFocusHistory {...setup(sitting(12, extra))} />);
        expect(view.container.childElementCount).toBe(0);
    }
    expect(load).not.toHaveBeenCalled();
});
