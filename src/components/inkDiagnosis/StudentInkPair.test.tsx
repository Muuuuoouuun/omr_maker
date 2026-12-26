// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadStudentCanonicalAttempt } from "@/app/actions/studentAttempts";
import { loadMyAttemptHandwriting } from "@/app/actions/studentExam";
import { downloadRemoteStudentHandwriting } from "@/lib/studentRemoteHandwritingClient";
import {
    attemptFromStudentAttemptRecord, type StudentAttemptDetail, type StudentAttemptQuestionResult,
    type StudentTrustedOfficialReview,
} from "@/lib/studentAttemptHistoryContract";
import { inkComment, linkInkComment, MAX_INK_COMMENT } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import { getSession, getStudentSharedIdentityEpoch, STUDENT_SESSION_CHANGED_EVENT } from "@/utils/storage";
import StudentInkPair from "./StudentInkPair";

vi.mock("@/app/actions/studentAttempts", () => ({ loadStudentCanonicalAttempt: vi.fn() }));
vi.mock("@/app/actions/studentExam", () => ({ loadMyAttemptHandwriting: vi.fn() }));
vi.mock("@/lib/studentRemoteHandwritingClient", () => ({ downloadRemoteStudentHandwriting: vi.fn() }));
vi.mock("@/utils/storage", () => ({
    getSession: vi.fn(), getStudentSessionGeneration: () => "session", getStudentSharedIdentityEpoch: vi.fn(),
    STUDENT_SESSION_CHANGED_EVENT: "omr:student-session-changed",
}));

type Props = ComponentProps<typeof StudentInkPair>;
const student = { studentId: "s", isGuest: false, identityType: "registered" as const, name: "학생" };
const region = { page: 2, x: .1, y: .2, width: .32, height: .2 };
const lines = (...ys: number[]) => ({ 2: ys.map(y => JSON.stringify({ points: [{ x: .18, y }, { x: .36, y }] })) });
const current = lines(.24, .34);
const earlier = lines(.23, .31, .37);

function detail(first: boolean, answer = first ? 6 : 10): StudentAttemptDetail {
    const correct = answer === 10;
    const row: StudentAttemptQuestionResult = {
        questionId: 7, questionNumber: 19, score: 4, earnedScore: correct ? 4 : 0, canonicalQuestionId: "exam:7",
        selectedAnswer: answer, correctAnswer: 10, answerType: "numeric", status: correct ? "correct" : "wrong", pdfRegion: region,
    };
    const review: StudentTrustedOfficialReview = {
        gradingSource: "canonical_submission", questionResults: [row],
        questions: [{ id: 7, number: 19, score: 4, answer: 10, answerType: "numeric", pdfRegion: region }],
        scoreSummary: { earnedScore: row.earnedScore, totalScore: 4, scorePercent: correct ? 100 : 0, gradedQuestionCount: 1, ungradedQuestionCount: 0 },
        weaknessGroups: [], recommendations: [],
        behavior: { elapsedTimeSec: 60, averageTimeSec: 60, totalTrackedTimeSec: 60, focusLossCount: 0,
            answerChangedQuestionNumbers: [], focusLossQuestionNumbers: [], revisitedQuestionNumbers: [], rushedQuestionNumbers: [], slowQuestionNumbers: [] },
    };
    const id = first ? "original" : "redo";
    const startedAt = first ? "2026-01-01T12:00:00Z" : "2026-01-02T12:00:00Z";
    return {
        exam: { id: "exam", title: "수학", createdAt: "2025-12-20", questions: review.questions },
        attempt: {
            id, examId: "exam", examTitle: "수학", studentId: "s", studentName: "학생", identityType: "registered",
            startedAt, finishedAt: first ? "2026-01-01T12:01:00Z" : "2026-01-02T12:01:00Z", status: "completed",
            score: row.earnedScore, totalScore: 4, questionResults: [{ ...row }],
            ...(!first && { retake: { mode: "wrong" as const, sourceAttemptId: "original", createdAt: startedAt, questionIds: [7] } }),
        },
        trustedReview: review,
        handwritingRef: { store: "remote", organizationId: "org", kind: "attempt_handwriting", key: "signed-" + id, attemptId: id },
        recovery: first ? { source: { recoveredQuestionIds: [7], unrecoveredQuestionIds: [] } }
            : { retake: { targetCount: 1, recoveredCount: correct ? 1 : 0, regressedCount: 0 } },
    };
}

function props(answer = 10): Props {
    const data = detail(false, answer);
    const results = data.trustedReview!.questionResults;
    return {
        attempt: attemptFromStudentAttemptRecord(data.attempt), currentRemote: "org",
        serverRecovery: data.recovery, trustedReview: data.trustedReview,
        comment: inkComment(results[0], extractInkEvidence(current, region), 2, "부호를 대조해 보세요.")!,
        results, drawings: current,
    };
}

function paired(sourceId = "original"): Props {
    const data = props();
    const comment = linkInkComment(data.comment, sourceId, extractInkEvidence(earlier, region), 3);
    if (!comment) throw new Error("Expected a paired teacher comment");
    return { ...data, comment };
}

const original = vi.mocked(loadStudentCanonicalAttempt);
const sign = vi.mocked(loadMyAttemptHandwriting);
const download = vi.mocked(downloadRemoteStudentHandwriting);
const toggle = () => screen.getByRole("button", { name: "본시험 필기와 비교" });
const open = () => fireEvent.click(toggle());
const unavailable = () => screen.findByText(/본시험 필기를 확인할 수 없어/);
beforeEach(() => {
    vi.mocked(getSession).mockReturnValue(student);
    vi.mocked(getStudentSharedIdentityEpoch).mockReturnValue("account");
    original.mockResolvedValue({ status: "loaded", detail: detail(true) });
    sign.mockResolvedValue({ status: "ok", signedUrl: "https://signed.invalid/prior" });
    download.mockResolvedValue(earlier);
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("fetches only on demand and marks only the exact teacher step in the current retake", async () => {
    render(<StudentInkPair {...props()} />);
    expect(original).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    open();
    const first = within(await screen.findByRole("region", { name: "본시험" }));
    const now = within(screen.getByRole("region", { name: "이번 재시험" }));
    expect(original.mock.calls).toEqual([["original"]]);
    expect(sign.mock.calls).toEqual([["original"]]);
    expect(download.mock.calls).toEqual([["https://signed.invalid/prior"]]);
    expect(first.getByText("제출 6")).toBeTruthy();
    expect(first.getByText("오답")).toBeTruthy();
    expect(first.queryByText(/확인 지점/)).toBeNull();
    expect(now.getByText("제출 10")).toBeTruthy();
    expect(now.getByText("정답")).toBeTruthy();
    expect(now.getByRole("button", { name: "확인 지점 2" })).toBeTruthy();
    fireEvent.click(first.getByRole("radio", { name: "3단계" }));
    expect(now.getByRole("img").getAttribute("aria-label")).toContain("2단계");
    fireEvent.click(screen.getByRole("button", { name: "비교 닫기" }));
    expect(screen.queryByRole("region", { name: "본시험" })).toBeNull();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("확인 지점");
});

it("shows this retake's actual result even when another sibling recovered the same question", async () => {
    render(<StudentInkPair {...props(7)} />);
    open();
    await screen.findByRole("region", { name: "본시험" });
    expect(screen.getAllByText("오답")).toHaveLength(2);
    expect(screen.getByText("제출 7")).toBeTruthy();
});

it("compares the original and retry using the signed grade despite independent row rounding", async () => {
    function equalShares(first: boolean) {
        const d = detail(first);
        const review = d.trustedReview!;
        const rows = (first ? [7, 8, 9] : [7, 8]).map(id => {
            const correct = id === (first ? 9 : 7);
            return {
                ...review.questionResults[0], questionId: id, questionNumber: id + 12, canonicalQuestionId: "exam:" + id,
                score: 33.33, earnedScore: correct ? 33.33 : 0, selectedAnswer: correct ? 10 : 6,
                status: correct ? "correct" as const : "wrong" as const, pdfRegion: { ...region, page: id - 5 },
            };
        });
        review.questions = rows.map(r => ({
            ...review.questions[0], id: r.questionId, number: r.questionNumber, score: r.score, pdfRegion: r.pdfRegion,
        }));
        review.questionResults = rows;
        review.scoreSummary = {
            earnedScore: 33.33, totalScore: first ? 100 : 66.67, scorePercent: first ? 33 : 50,
            gradedQuestionCount: rows.length, ungradedQuestionCount: 0,
        };
        d.attempt.questionResults = structuredClone(rows);
        d.attempt.score = 33.33;
        d.attempt.totalScore = review.scoreSummary.totalScore;
        if (d.attempt.retake) d.attempt.retake.questionIds = [7, 8];
        d.recovery = first ? { source: { recoveredQuestionIds: [7], unrecoveredQuestionIds: [8] } }
            : { retake: { targetCount: 2, recoveredCount: 1, regressedCount: 0 } };
        return d;
    }
    const retry = equalShares(false);
    original.mockResolvedValueOnce({ status: "loaded", detail: equalShares(true) });
    render(<StudentInkPair {...paired()} attempt={attemptFromStudentAttemptRecord(retry.attempt)}
        results={retry.attempt.questionResults} serverRecovery={retry.recovery} trustedReview={retry.trustedReview} />);
    open();
    const prior = within(await screen.findByRole("region", { name: "본시험" }));
    expect(prior.getByRole("button", { name: "확인 지점 3" })).toBeTruthy();
    expect(sign).toHaveBeenCalledOnce();
});

it("shows both complete crops in a narrow sidebar and restores full step controls without another fetch", async () => {
    render(<StudentInkPair {...props()} />);
    Object.defineProperty(toggle().parentElement!, "clientWidth", { value: 224 });
    open();
    const first = within(await screen.findByRole("region", { name: "본시험" }));
    const now = within(screen.getByRole("region", { name: "이번 재시험" }));
    expect(first.getByRole("img").getAttribute("aria-label")).toBe("문항 전체 필기");
    expect(now.getByRole("img").getAttribute("aria-label")).toBe("문항 전체 필기 · 2단계 확인 지점");
    fireEvent.click(screen.getByRole("button", { name: "단계별로 펼쳐 보기" }));
    expect(first.getByRole("radio", { name: "3단계" })).toBeTruthy();
    expect(now.getByRole("button", { name: "확인 지점 2" })).toBeTruthy();
    expect(download).toHaveBeenCalledOnce();
});

it("shows both teacher marks only after opening the signed source and keeps the two selections independent", async () => {
    render(<StudentInkPair {...paired()} />);
    expect(original).not.toHaveBeenCalled();
    expect(screen.queryByText(/선생님이 짚은 본시험/)).toBeNull();
    expect(screen.getByRole("radio", { name: "2단계 · 확인 지점" }).getAttribute("aria-checked")).toBe("true");
    open();
    const first = within(await screen.findByRole("region", { name: "본시험" }));
    const now = within(screen.getByRole("region", { name: "이번 재시험" }));
    expect(screen.getByText("선생님이 짚은 본시험 3단계와 이번 재시험 2단계를 비교해 보세요.")).toBeTruthy();
    const oldMark = first.getByRole("radio", { name: "3단계 · 확인 지점" });
    const newMark = now.getByRole("radio", { name: "2단계 · 확인 지점" });
    expect(oldMark.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(first.getByRole("radio", { name: "1단계" }));
    expect(oldMark.getAttribute("aria-checked")).toBe("false");
    expect(newMark.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(first.getByRole("button", { name: "확인 지점 3" }));
    expect(oldMark.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "비교 닫기" }));
    expect(screen.queryByRole("region", { name: "본시험" })).toBeNull();
    expect(screen.queryByText(/선생님이 짚은 본시험/)).toBeNull();
    expect(newMark.getAttribute("aria-checked")).toBe("true");
    expect(original.mock.calls).toEqual([["original"]]);
    expect(sign.mock.calls).toEqual([["original"]]);
    expect(download).toHaveBeenCalledOnce();
});

it("preserves both anchors on a narrow card with a maximum-length teacher note and source ID", async () => {
    const data = props();
    const id = "a".repeat(256);
    data.attempt.retake!.sourceAttemptId = id;
    const source = detail(true);
    source.attempt.id = source.handwritingRef!.attemptId = id;
    original.mockResolvedValueOnce({ status: "loaded", detail: source });
    const text = "가".repeat(MAX_INK_COMMENT);
    const currentMark = inkComment(data.results[0], extractInkEvidence(current, region), 2, text)!;
    const comment = linkInkComment(currentMark, id, extractInkEvidence(earlier, region), 3)!;
    expect(comment.body).toBe(text);
    render(<StudentInkPair {...data} comment={comment} />);
    Object.defineProperty(toggle().parentElement!, "clientWidth", { value: 224 });
    open();
    const first = within(await screen.findByRole("region", { name: "본시험" }));
    const now = within(screen.getByRole("region", { name: "이번 재시험" }));
    expect(first.getByRole("img", { name: "문항 전체 필기 · 3단계 확인 지점" })).toBeTruthy();
    expect(now.getByRole("img", { name: "문항 전체 필기 · 2단계 확인 지점" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "단계별로 펼쳐 보기" }));
    expect(first.getByRole("radio", { name: "3단계 · 확인 지점" }).getAttribute("aria-checked")).toBe("true");
    expect(now.getByRole("radio", { name: "2단계 · 확인 지점" }).getAttribute("aria-checked")).toBe("true");
    expect(original.mock.calls).toEqual([[id]]);
    expect(sign.mock.calls).toEqual([[id]]);
    expect(download).toHaveBeenCalledOnce();
});

it.each(["other source", "edited prior step", "missing prior step"])(
    "keeps the current mark and explains the missing prior mark for %s", async reason => {
        const data = paired(reason === "other source" ? "unrelated" : "original");
        if (reason === "edited prior step") download.mockResolvedValueOnce(lines(.23, .31, .38));
        if (reason === "missing prior step") download.mockResolvedValueOnce(lines(.23, .31));
        render(<StudentInkPair {...data} />);
        open();
        const first = within(await screen.findByRole("region", { name: "본시험" }));
        const now = within(screen.getByRole("region", { name: "이번 재시험" }));
        expect(screen.getByText("본시험에서 선생님이 짚은 줄을 확인할 수 없어 이번 재시험 2단계만 표시했어요.")).toBeTruthy();
        expect(first.queryByRole("radio", { name: /확인 지점/ })).toBeNull();
        expect(first.queryByRole("button", { name: /확인 지점/ })).toBeNull();
        expect(now.getByRole("radio", { name: "2단계 · 확인 지점" }).getAttribute("aria-checked")).toBe("true");
        expect(original.mock.calls).toEqual([["original"]]);
        expect(sign.mock.calls).toEqual([["original"]]);
    },
);

it("never uses a prior mark to unlock a stale or private current step", () => {
    const data = paired();
    const view = render(<StudentInkPair {...data} drawings={lines(.24, .35)} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("본시험 필기와 비교")).toBeNull();
    view.rerender(<StudentInkPair {...data} comment={{ ...data.comment, visibility: "teacher_only" }} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("본시험 필기와 비교")).toBeNull();
    expect(original).not.toHaveBeenCalled();
});

it("accepts an exact submitted question on both sides without optional profile or question-bank fields", async () => {
    const p = props();
    const first = detail(true);
    for (const row of [p.results[0], p.attempt.questionResults![0], first.attempt.questionResults[0], first.trustedReview!.questionResults[0]]) {
        delete row.canonicalQuestionId;
    }
    original.mockResolvedValue({ status: "loaded", detail: first });
    render(<StudentInkPair {...p} />);
    open();
    expect(await screen.findByRole("region", { name: "본시험" })).toBeTruthy();
});

it("keeps current-only access without a verified remote retake and never unlocks a stale step", () => {
    const p = props();
    const view = render(<StudentInkPair {...p} currentRemote={undefined} />);
    for (const patch of [
        { serverRecovery: null }, { trustedReview: null }, { currentRemote: undefined },
        { attempt: { ...p.attempt, answers: { 7: 9 } } },
        { attempt: { ...p.attempt, totalScore: 4.01 } },
        { attempt: { ...p.attempt, retake: undefined } },
        { attempt: { ...p.attempt, retake: { ...p.attempt.retake!, sourceAttemptId: "redo" } } },
    ]) {
        view.rerender(<StudentInkPair {...p} {...patch} />);
        expect(screen.queryByText("본시험 필기와 비교")).toBeNull();
        expect(screen.getByRole("img")).toBeTruthy();
    }
    view.rerender(<StudentInkPair {...p} drawings={lines(.24, .36)} />);
    expect(screen.queryByRole("img")).toBeNull();
    view.rerender(<StudentInkPair {...p} comment={{ ...p.comment, visibility: "teacher_only" }} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(original).not.toHaveBeenCalled();
});

it.each<[string, (data: StudentAttemptDetail) => void]>([
    ["different student", d => { d.attempt.studentId = "another"; }],
    ["different signed archive organization", d => { d.handwritingRef!.organizationId = "elsewhere"; }],
    ["different archive owner", d => { d.handwritingRef!.attemptId = "redo"; }],
    ["a device cache reference", d => { d.handwritingRef!.store = "indexeddb"; }],
    ["another exam", d => { d.attempt.examId = "other"; }],
    ["another source", d => { d.attempt.id = "other"; }],
    ["newer source", d => { d.attempt.finishedAt = "2026-01-04T12:00:00Z"; }],
    ["missing recovery link", d => { delete d.recovery; }],
    ["unrelated recovery", d => { d.recovery!.source!.recoveredQuestionIds = [9]; }],
    ["missing canonical evidence", d => { delete d.trustedReview; }],
    ["different submitted total", d => { d.attempt.totalScore = 4.01; }],
    ["mismatched submitted answer", d => { d.attempt.questionResults[0].selectedAnswer = 3; }],
    ["different crop", d => {
        const changed = { ...region, page: 1 };
        d.trustedReview!.questionResults[0].pdfRegion = d.attempt.questionResults[0].pdfRegion = changed;
    }],
])("does not request any handwriting for %s", async (_, mutate) => {
    const data = detail(true);
    mutate(data);
    original.mockResolvedValue({ status: "loaded", detail: data });
    render(<StudentInkPair {...props()} />);
    open();
    await unavailable();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("확인 지점");
    expect(sign).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
});

it("stops after a denied archive request, retries explicitly and never displays missing ink", async () => {
    sign.mockResolvedValueOnce({ status: "denied" });
    download.mockResolvedValueOnce({});
    render(<StudentInkPair {...props()} />);
    open();
    await unavailable();
    expect(download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await unavailable();
    expect(screen.queryByRole("region", { name: "본시험" })).toBeNull();
    expect(screen.getByRole("img")).toBeTruthy();
    expect(download).toHaveBeenCalledOnce();
});

it("stops an in-flight comparison after sign-in changes and drops the old student's visible ink", async () => {
    let finish!: (value: Awaited<ReturnType<typeof loadMyAttemptHandwriting>>) => void;
    sign.mockReturnValueOnce(new Promise(done => { finish = done; }));
    render(<StudentInkPair {...props()} />);
    open();
    await screen.findByText("본시험 필기 확인 중…");
    await act(async () => {
        vi.mocked(getSession).mockReturnValue({ ...student, studentId: "another" });
        window.dispatchEvent(new Event(STUDENT_SESSION_CHANGED_EVENT));
        finish({ status: "ok", signedUrl: "https://signed.invalid/late" });
    });
    expect(download).not.toHaveBeenCalled();
    expect(screen.queryByRole("img")).toBeNull();
});

it("drops the earlier crop when a fresh shared session replaces the previous one", async () => {
    render(<StudentInkPair {...props()} />);
    open();
    await screen.findByRole("region", { name: "본시험" });
    act(() => {
        vi.mocked(getStudentSharedIdentityEpoch).mockReturnValue("changed");
        window.dispatchEvent(new Event("storage"));
    });
    expect(screen.queryByRole("region", { name: "본시험" })).toBeNull();
    expect(original).toHaveBeenCalledOnce();
});
