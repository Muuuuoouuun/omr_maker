// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Attempt, AttemptFeedback, Exam } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { inkComment, linkInkComment } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import { subjectGuide } from "@/lib/inkDiagnosis/coaching";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import { formatKoreanDateTime } from "@/lib/pure";
import CompareInk, { type CompareInkProps } from "./CompareInk";

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

const exam: Exam = {
    id: "math", title: "수학", createdAt: "2026-01-01",
    questions: [{ id: 7, number: 19, answerType: "numeric", answer: 36, score: 4,
        pdfRegion: { page: 2, x: .1, y: .3, width: .36, height: .3 } }],
};

function sitting(day: number, answer: number, source?: string, options: Partial<Attempt> = {}, paper = exam) {
    const start = new Date(Date.UTC(2026, 0, day, 1, 15)).toISOString();
    const attempt: Attempt = {
        id: `record-${day}`, studentProfileId: "student", studentId: "student", studentName: "비공개",
        identityType: "registered", organizationId: "org", examTitle: paper.title, examId: paper.id,
        startedAt: start, finishedAt: new Date(Date.UTC(2026, 0, day, 1, 35)).toISOString(),
        totalScore: 4, score: answer === 36 ? 4 : 0, status: "completed", answers: { 7: answer },
        handwritingArchived: true,
        questionTimings: [{ questionId: 7, questionNumber: 19, totalTimeSec: day === 1 ? 90 : 61,
            visitCount: 1, revisitCount: 0, answerChangeCount: 1 }],
        ...(source && { retake: { sourceAttemptId: source, questionIds: [7], createdAt: start, mode: "wrong" as const } }),
        ...options,
    };
    const questionResults = buildQuestionResults(paper, attempt);
    return { ...attempt, questionResults, ...buildCanonicalQuestionResultEvidence(attempt, questionResults) };
}

const original = sitting(1, 63);
const correct = sitting(2, 36, original.id);
const repeated = sitting(3, 45, original.id);
const drawings = { 2: [.4, .52].map(y => JSON.stringify({ points: [{ x: .18, y }, { x: .36, y }] })) };
const rewritten = { 2: [drawings[2][0], JSON.stringify({ points: [{ x: .18, y: .52 }, { x: .34, y: .53 }] })] };
const props = (records = [original, correct], current = original): CompareInkProps => ({
    attempt: current, row: current.questionResults[0], peers: records,
    loadSitting: vi.fn(async (id: string) => ({ attempt: records.find(a => a.id === id)!, drawings })),
});
const open = () => fireEvent.click(screen.getByRole("button", { name: "필기 비교하기" }));

function feedback(attempt: typeof original, step: number, text: string, status: AttemptFeedback["status"] = "draft",
    ink = drawings): AttemptFeedback {
    const row = attempt.questionResults[0];
    const evidence = extractInkEvidence(ink, row.pdfRegion!);
    return {
        id: "feedback:" + attempt.id, examId: attempt.examId, attemptId: attempt.id, organizationId: attempt.organizationId,
        studentProfileId: attempt.studentProfileId, status,
        questionComments: [inkComment(row, evidence, step, text)!],
        createdAt: attempt.finishedAt, updatedAt: attempt.finishedAt,
        downloadPolicy: { allowAnnotatedPdfDownload: false, allowStudentDownload: false },
        delivery: { notificationStatus: "not_queued", notificationChannel: "in_app", openCount: 0 },
    };
}

function paired(attempt: typeof correct, priorStep: number, step: number, sourceId = original.id, ink = drawings) {
    const note = feedback(attempt, step, "두 줄의 부호를 대조하세요.", "draft", ink);
    const prior = extractInkEvidence(drawings, original.questionResults[0].pdfRegion!);
    const linked = linkInkComment(note.questionComments[0], sourceId, prior, priorStep);
    if (!linked) throw new Error("Expected a linked retake comment");
    return { ...note, questionComments: [linked] };
}

it("loads only after a click, shows independent lenses with time change and links only the missed report", async () => {
    const setup = props();
    render(<CompareInk {...setup} />);
    expect(setup.loadSitting).not.toHaveBeenCalled();
    expect(screen.queryByRole("img")).toBeNull();
    open();
    expect(await screen.findByText("풀이 시간 29초 감소")).toBeTruthy();
    expect(screen.getByText(subjectGuide("math").recovered)).toBeTruthy();
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("비공개")).toBeNull();
    const first = within(screen.getByRole("region", { name: "첫 응시" }));
    const retake = within(screen.getByRole("region", { name: "재시험 1회차" }));
    expect(first.getByRole("link").getAttribute("href")).toBe("/teacher/attempt/record-1?view=report&question=19");
    expect(retake.queryByRole("link")).toBeNull();
    expect(retake.getByText("제출 답 36")).toBeTruthy();
    fireEvent.click(retake.getByRole("radio", { name: "2단계" }));
    expect(retake.getByRole("img").getAttribute("aria-label")).toContain("2단계");
    expect(first.getByRole("img").getAttribute("aria-label")).toContain("1단계");
    fireEvent.click(screen.getByRole("button", { name: "비교 닫기" }));
    expect(screen.queryByRole("img")).toBeNull();
});

it("applies each teacher mark only to its own original or corrected sitting", async () => {
    render(<CompareInk {...props()} loadSitting={async id => id === original.id
        ? { attempt: original, drawings, feedback: feedback(original, 2, "양변에 더한 수를 확인하세요.", "returned") }
        : { attempt: correct, drawings, feedback: feedback(correct, 1, "조건을 정확히 옮겼어요.") }
    } />);
    open();
    expect(await screen.findByText("양변에 더한 수를 확인하세요.")).toBeTruthy();
    const first = within(screen.getByRole("region", { name: "첫 응시" }));
    const retake = within(screen.getByRole("region", { name: "재시험 1회차" }));
    expect(first.getByText("학생에게 반환됨")).toBeTruthy();
    expect(first.getByText("선생님 표시 · 2단계")).toBeTruthy();
    expect(first.getByRole("img").getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    expect(retake.getByText("초안")).toBeTruthy();
    expect(retake.getByText("조건을 정확히 옮겼어요.")).toBeTruthy();
    expect(retake.getByRole("img").getAttribute("aria-label")).toContain("1단계 · 1/1획 · 확인 지점");
    fireEvent.click(retake.getByRole("radio", { name: "2단계" }));
    fireEvent.click(retake.getByRole("button", { name: "확인 지점 1" }));
    expect(retake.getByRole("img").getAttribute("aria-label")).toContain("1단계 · 1/1획 · 확인 지점");
});

it("highlights the linked steps together and keeps the separate original note accessible", async () => {
    const load = vi.fn(async (id: string) => id === original.id
        ? { attempt: original, drawings, feedback: feedback(original, 1, "두 항을 나눠 쓰세요.", "returned") }
        : { attempt: correct, drawings, feedback: paired(correct, 2, 1) });
    render(<CompareInk {...props()} loadSitting={load} />);
    open();
    expect(await screen.findByText("재시험 메모와 연결된 표시 · 2단계")).toBeTruthy();
    const first = within(screen.getByRole("region", { name: "첫 응시" }));
    const retake = within(screen.getByRole("region", { name: "재시험 1회차" }));
    expect(first.getByRole("img").getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    expect(first.getByText("첫 응시에 남긴 메모")).toBeTruthy();
    expect(first.getByText("학생에게 반환됨")).toBeTruthy();
    expect(first.getByText("두 항을 나눠 쓰세요.")).toBeTruthy();
    expect(retake.getByRole("img").getAttribute("aria-label")).toContain("1단계 · 1/1획 · 확인 지점");
    expect(retake.getByText("재시험 연결 메모 · 1단계")).toBeTruthy();
    expect(retake.getByText("초안")).toBeTruthy();
    expect(screen.getAllByText("두 줄의 부호를 대조하세요.")).toHaveLength(1);
    fireEvent.click(first.getByRole("button", { name: "첫 응시 메모 1단계 보기" }));
    expect(first.getByRole("img").getAttribute("aria-label")).toContain("1단계 · 1/1획 · 확인 지점");
    fireEvent.click(first.getByRole("button", { name: "재시험 연결 표시 2단계 보기" }));
    expect(first.getByRole("img").getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    expect(load).toHaveBeenCalledTimes(2);
});

it("moves and removes both mobile highlights immediately as the retake draft changes", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const setup = props([original, correct], correct);
    setup.loadSitting = vi.fn(async (id: string) => id === original.id
        ? { attempt: original, drawings } : { attempt: correct, drawings: rewritten });
    const view = render(<CompareInk {...setup} />);
    open();
    expect(await screen.findAllByRole("img", { name: "문항 전체 필기" })).toHaveLength(2);
    for (const [prior, current] of [[2, 1], [1, 2]]) {
        view.rerender(<CompareInk {...setup} currentFeedback={paired(correct, prior, current, original.id, rewritten)} />);
        const labels = screen.getAllByRole("img").map(img => img.getAttribute("aria-label"));
        expect(labels).toEqual([prior, current].map(id => `문항 전체 필기 · ${id}단계 확인 지점`));
    }
    view.rerender(<CompareInk {...setup} currentFeedback={null} />);
    expect(screen.getAllByRole("img", { name: "문항 전체 필기" })).toHaveLength(2);
    expect(screen.queryByText(/연결 메모|연결된 표시|두 줄의 부호/)).toBeNull();
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
});

it.each(["prior", "current", "other source", "descendant", "unavailable"])(
    "withholds both ends of an unverifiable pair (%s)", async reason => {
        const retake = reason === "descendant" ? sitting(4, 52, repeated.id) : correct;
        const note = paired(retake, 2, 2, reason === "other source" ? repeated.id : original.id);
        const setup = props([original, repeated, retake], retake);
        const load = vi.fn(async (id: string) => id === original.id
            ? { attempt: original, drawings: reason === "unavailable" ? undefined : reason === "prior" ? rewritten : drawings }
            : { attempt: retake, drawings: reason === "current" ? rewritten : drawings });
        render(<CompareInk {...setup} currentFeedback={note} loadSitting={load} />);
        open();
        expect(await screen.findAllByRole("img")).toHaveLength(reason === "unavailable" ? 1 : 2);
        expect(screen.queryByText(/연결 메모|연결된 표시|두 줄의 부호/)).toBeNull();
        expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
        expect(load).toHaveBeenCalledTimes(2);
    },
);

it("reflects a moved, returned or deleted active note without another archive read", async () => {
    const setup = props([original, correct], correct);
    const view = render(<CompareInk {...setup} currentFeedback={feedback(correct, 1, "첫 번째 표시")} />);
    open();
    expect(await screen.findByText("첫 번째 표시")).toBeTruthy();
    view.rerender(<CompareInk {...setup} currentFeedback={feedback(correct, 2, "두 번째 표시", "returned")} />);
    const retake = within(screen.getByRole("region", { name: "재시험 1회차" }));
    expect(retake.getByText("학생에게 반환됨")).toBeTruthy();
    expect(retake.getByRole("img").getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    expect(screen.queryByText("첫 번째 표시")).toBeNull();
    view.rerender(<CompareInk {...setup} currentFeedback={null} />);
    expect(screen.queryByText(/선생님 표시|두 번째 표시/)).toBeNull();
    expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
});

it("keeps the mobile overview marked and the full teacher note readable", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const body = "풀이에서 처음 바뀐 부호를 표시하세요. ".repeat(5).trim();
    render(<CompareInk {...props()} currentFeedback={feedback(original, 2, body)} />);
    open();
    const first = await screen.findByRole("img", { name: "문항 전체 필기 · 2단계 확인 지점" });
    expect(first.querySelectorAll("path").length).toBeGreaterThan(2);
    expect(screen.getByRole("img", { name: "문항 전체 필기" }).querySelectorAll("path")).toHaveLength(2);
    expect(screen.queryByText(body)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "피드백 더 보기" }));
    expect(screen.getByText(body)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "단계별로 펼쳐 보기" }));
    expect(screen.getByRole("button", { name: "확인 지점 2" })).toBeTruthy();
});

it("withholds stale or ambiguous marks and text without obscuring verified work", async () => {
    const setup = props();
    const saved = feedback(original, 2, "공개 금지");
    const comment = saved.questionComments[0];
    const view = render(<CompareInk {...setup} />);
    open();
    expect(await screen.findAllByRole("img")).toHaveLength(2);
    const invalid: Partial<AttemptFeedback>[] = [
        { attemptId: correct.id }, { organizationId: "other" }, { organizationId: undefined },
        { examId: "other" }, { studentProfileId: "other" }, { status: "archived" },
        { questionComments: [{ ...comment, visibility: "teacher_only" }] },
        { questionComments: [{ ...comment, questionId: 42 }] },
        { questionComments: [{ ...comment, questionNumber: 42 }] },
        { questionComments: [{ ...comment, id: comment.id.slice(0, -8) + "abcdef12" }] },
        { questionComments: [comment, ...feedback(original, 1, "다른 표시").questionComments] },
    ];
    for (const changes of invalid) {
        view.rerender(<CompareInk {...setup} currentFeedback={{ ...saved, ...changes }} />);
        expect(screen.queryByText(/공개 금지|다른 표시|선생님 표시/)).toBeNull();
        expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
    }
    expect(screen.getAllByRole("img")).toHaveLength(2);
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
});

it("does not move a saved anchor to a rewritten stroke or an identical stroke in the other sitting", async () => {
    const saved = feedback(original, 2, "이전 필기에 남긴 표시");
    render(<CompareInk {...props()} loadSitting={async id => id === original.id
        ? { attempt: original, drawings: rewritten, feedback: saved }
        : { attempt: correct, drawings, feedback: saved }
    } />);
    open();
    expect(await screen.findAllByRole("img")).toHaveLength(2);
    expect(screen.queryByText(/이전 필기에 남긴 표시|선생님 표시/)).toBeNull();
    expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
});

it("keeps the report's retake numbers across questions with different retry scopes", async () => {
    const paper: Exam = {
        ...exam, questions: [exam.questions[0], {
            ...exam.questions[0], id: 8, number: 20, pdfRegion: { page: 2, x: .55, y: .3, width: .36, height: .3 },
        }],
    };
    const both = { totalScore: 8, answers: { 7: 63, 8: 45 } };
    const first = sitting(1, 63, undefined, both, paper);
    const only19 = sitting(2, 63, first.id, {}, paper);
    const only20 = sitting(3, 63, first.id, {
        answers: { 8: 63 }, retake: { ...only19.retake!, questionIds: [8] },
    }, paper);
    const current = sitting(4, 63, first.id, { ...both, retake: { ...only19.retake!, questionIds: [7, 8] } }, paper);
    const otherStudent = sitting(2, 63, first.id, { id: "other", studentId: "other", studentProfileId: "other" }, paper);
    const unrelated = sitting(5, 63, "unrelated", {}, paper);
    const records = [unrelated, current, otherStudent, only20, first, only19];
    const setup = props(records, current);
    const view = render(<CompareInk {...setup} />);
    const options = () => screen.getAllByRole("option").map(option => option.textContent?.split(" · ")[0]);
    expect(options()).toEqual(["1회차", "3회차"]);
    open();
    expect(await screen.findByRole("region", { name: "재시험 3회차" })).toBeTruthy();

    view.rerender(<CompareInk {...setup} row={current.questionResults[1]} />);
    expect(options()).toEqual(["2회차", "3회차"]);
    expect(screen.queryByRole("region", { name: "재시험 3회차" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: only20.id } });
    expect(screen.getByRole("status").textContent).toContain("현재 보고서는 재시험 3회차입니다. 비교에는 2회차를 사용합니다.");
    open();
    expect(await screen.findByRole("region", { name: "재시험 2회차" })).toBeTruthy();
    expect(vi.mocked(setup.loadSitting).mock.calls.flat()).toEqual([first.id, current.id, first.id, only20.id]);

    const earlier = props([first, only19, only20], only20);
    view.rerender(<CompareInk {...earlier} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    open();
    expect(await screen.findByRole("region", { name: "재시험 2회차" })).toBeTruthy();
});

it("identifies a verified retake by date if its report ordinal is ambiguous", async () => {
    const date = formatKoreanDateTime(correct.finishedAt);
    render(<CompareInk {...props([original, correct, { ...correct }, repeated], repeated)} />);
    const first = screen.getAllByRole("option")[0];
    expect(first.textContent).toContain(date);
    expect(first.textContent).not.toContain("회차");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: correct.id } });
    expect(screen.getByRole("status").textContent).toContain(`${date} 응시`);
    open();
    expect(await screen.findByRole("region", { name: `재시험 ${date} 응시` })).toBeTruthy();
});

it("starts at the selected descendant and retrieves only its original and the selected sitting", async () => {
    const descendant = sitting(4, 52, repeated.id);
    const setup = props([correct, repeated, original, descendant], descendant);
    render(<CompareInk {...setup} />);
    const picker = screen.getByRole("combobox", { name: "비교할 재시험" }) as HTMLSelectElement;
    expect(picker.value).toBe(descendant.id);
    open();
    expect(await screen.findByText("제출 답 52")).toBeTruthy();
    expect(setup.loadSitting).toHaveBeenCalledWith(original.id);
    expect(setup.loadSitting).toHaveBeenCalledWith(descendant.id);
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole("link")).toHaveLength(2);
    fireEvent.change(picker, { target: { value: correct.id } });
    expect(screen.queryByText("제출 답 52")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("현재 보고서는 재시험 3회차입니다. 비교에는 1회차를 사용합니다.");
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
    open();
    expect(await screen.findByText("제출 답 36")).toBeTruthy();
});

it("shows the two complete solutions together on a phone and expands locally for replay", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const setup = props();
    render(<CompareInk {...setup} />);
    open();
    expect(await screen.findAllByRole("img", { name: "문항 전체 필기" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "첫 응시 오답 분석 열기" })).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "단계별로 펼쳐 보기" }));
    expect(screen.getAllByRole("slider")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "두 풀이 한눈에 보기" }));
    expect(screen.getAllByRole("img", { name: "문항 전체 필기" })).toHaveLength(2);
    expect(setup.loadSitting).toHaveBeenCalledTimes(2);
});

it("drops previously visible crops when the archive is removed from the list", async () => {
    const view = render(<CompareInk {...props()} />);
    open();
    expect(await screen.findAllByRole("img")).toHaveLength(2);
    view.rerender(<CompareInk {...props([original, { ...correct, handwritingArchived: false }])} />);
    expect(screen.queryByRole("img")).toBeNull();
    open();
    expect(await screen.findByText("보관한 필기를 불러올 수 없습니다.")).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(1);
});

it("keeps keyboard focus and ignores duplicate activation while loading the two archives", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>(done => { resolve = done; });
    const setup = props();
    const load = vi.fn(async (id: string) => { await pending; return setup.loadSitting(id); });
    render(<CompareInk {...setup} loadSitting={load} />);
    const button = screen.getByRole("button", { name: "필기 비교하기" });
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.matches(":disabled")).toBe(false);
    fireEvent.click(button);
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => resolve());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "비교 닫기" }));
    expect(button.getAttribute("aria-busy")).toBe("false");
});

it("ignores a late comparison when another retake has been selected", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>(done => { resolve = done; });
    const setup = props([original, correct, repeated]);
    const load = setup.loadSitting;
    render(<CompareInk {...setup} loadSitting={async id => {
        if (id === correct.id) await pending;
        return load(id);
    }} />);
    open();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: repeated.id } });
    open();
    expect(await screen.findByText("제출 답 45")).toBeTruthy();
    await act(async () => resolve());
    expect(screen.queryByText("제출 답 36")).toBeNull();
    expect(screen.getAllByRole("img")).toHaveLength(2);
});

it.each<[string, Attempt]>([
    ["stale owner", { ...correct, studentId: "other" }],
    ["unlinked sitting", sitting(2, 36)],
    ["changed original", sitting(2, 36, "other")],
    ["damaged graded row", { ...correct, questionResults: [{ ...correct.questionResults[0], correctAnswer: 35 }] }],
    ["unexpected question", { ...correct, questionResults: [{ ...correct.questionResults[0], questionId: 9 }] }],
])("does not render either set of ink on a %s", async (_, stale) => {
    render(<CompareInk {...props()} loadSitting={async id => ({ attempt: id === original.id ? original : stale, drawings })} />);
    open();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
});

it("keeps a correct retake visible when only the original handwriting is unavailable", async () => {
    const first = sitting(1, 63, undefined, { handwritingArchived: false, questionTimings: undefined });
    render(<CompareInk {...props([first, correct], first)} />);
    open();
    expect(await screen.findByText("보관한 필기를 불러올 수 없습니다.")).toBeTruthy();
    expect(screen.getByText("풀이 시간 비교 불가")).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(1);
});

it("does not infer a new crop for a sparse marker-only retake", async () => {
    const marker = { ...exam, questions: [{ ...exam.questions[0], pdfRegion: undefined, pdfLocation: { page: 2, x: .1, y: .3 } }] };
    const other = sitting(2, 36, original.id, {}, marker);
    render(<CompareInk {...props([original, other])} />);
    open();
    expect(await screen.findByText(/문항 위치가 불분명/)).toBeTruthy();
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /재시험 1회차 원본 필기/ }).getAttribute("href"))
        .toBe("/teacher/attempt/record-2?view=handwriting&question=19");
});

it("does not offer comparison for unrelated attempts of the same exam", () => {
    render(<CompareInk {...props([original, sitting(2, 36)])} />);
    expect(screen.queryByRole("button")).toBeNull();
});

it("retries failed reads without disclosing raw server messages", async () => {
    const setup = props();
    const load = vi.fn(setup.loadSitting).mockRejectedValueOnce(new Error("private-details"));
    render(<CompareInk {...setup} loadSitting={load} />);
    open();
    expect((await screen.findByRole("alert")).textContent).not.toContain("private-details");
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("제출 답 36")).toBeTruthy();
});
