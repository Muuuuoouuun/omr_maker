// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagnosisProps } from "@/components/inkDiagnosis/DiagnosisPanel";
import type { Attempt, Exam } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { isMiss } from "@/lib/mistakeHistory";
import { buildQuestionResults, summarizeQuestionResults } from "@/lib/premiumAnalytics";
import SolutionTracking from "./SolutionTracking";
import TeacherAttemptPage from "@/app/teacher/attempt/[attemptId]/page";

// Keep the real report route, plan entitlement, grading, picker, links and history.
// Replace only the archive consumer and the surrounding page's I/O.
vi.mock("@/components/inkDiagnosis/DiagnosisPanel", () => ({
    default: ({ row }: DiagnosisProps) => <section aria-label="필기 분석 대상">{row.questionId} · {row.status}</section>,
}));
vi.mock("next/navigation", () => ({
    useParams: () => ({ attemptId: "current" }),
    useRouter: () => ({}),
    useSearchParams: () => new URLSearchParams("view=report&question=16"),
}));
vi.mock("@/lib/teacherSession", () => ({ hasTeacherSession: () => true, readTeacherSession: () => ({}) }));
vi.mock("@/lib/workspaceContext", () => ({ readActiveWorkspaceContext: () => ({ organizationId: "school" }) }));
vi.mock("@/lib/useServerPlan", () => ({ useServerPlan: () => ({ plan }) }));
vi.mock("@/lib/demoData", () => ({
    resolveDemoAttemptDetail: () => ({ attempt: current, peerAttempts: [original], exam: paper, rosterStudent: null }),
    buildDemoDashboardData: () => ({ attempts: [original, current], exams: [paper], rosterStudents: [], rosterGroups: [] }),
}));
vi.mock("@/app/actions/remoteAssets", () => ({}));
vi.mock("@/lib/teacherAttemptClient", () => ({}));
vi.mock("@/lib/teacherExamClient", () => ({}));
vi.mock("@/lib/teacherRosterClient", () => ({}));
vi.mock("@/lib/teacherFeedbackClient", () => ({}));
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("./HandwritingPanel", () => ({ default: () => null }));
vi.mock("./ReportPanel", () => ({
    default: ({ analytics }: { analytics: unknown }) => analytics && <p>보고서 채점 완료</p>,
}));

let plan = "free";
afterEach(() => { cleanup(); plan = "free"; });

const paper: Exam = {
    id: "algebra", title: "수학 본시험", createdAt: "2026-03-01T00:00:00Z",
    questions: [
        { id: 41, number: 2, answer: 1, score: 3, tags: { subject: "수학", concept: "다항식", prerequisites: ["분배법칙"] } },
        { id: 42, number: 9, answer: 2, score: 4, tags: { subject: "수학", concept: "인수분해" } },
        { id: 43, number: 16, answer: 15, answerType: "numeric", score: 3, tags: { subject: "수학", concept: "수열" } },
        { id: 44, number: 18, answer: 4, score: 3 },
    ],
};

function sitting(day: number, extra: Partial<Attempt> = {}, exam = paper): Attempt {
    const record: Attempt = {
        id: "past-" + day, examId: exam.id, examTitle: exam.title, organizationId: "school",
        studentName: "학생", studentId: "student", identityType: "registered", status: "completed",
        startedAt: new Date(Date.UTC(2026, 2, day)).toISOString(),
        finishedAt: new Date(Date.UTC(2026, 2, day, 1)).toISOString(),
        score: 0, totalScore: 0, answers: { 41: 3, 43: 15, 44: 4 }, handwritingArchived: true, ...extra,
    };
    const questionResults = buildQuestionResults(exam, record);
    const totals = summarizeQuestionResults(questionResults);
    const attempt = { ...record, questionResults, score: totals.earnedScore, totalScore: totals.totalScore };
    return { ...attempt, ...buildCanonicalQuestionResultEvidence(attempt, questionResults) };
}

const original = sitting(8, { id: "original", answers: { 41: 3, 43: 51, 44: 4 } });
const current = sitting(10, {
    id: "current", answers: { 41: 3, 43: 15 },
    retake: { sourceAttemptId: original.id, mode: "custom", questionIds: [41, 42, 43], createdAt: original.finishedAt },
});
const props = (attempt: Attempt, history: Attempt[] = []) => ({
    attempt, history, misses: attempt.questionResults!.filter(isMiss), historyStatus: "ready",
    peers: [original], loadSitting: vi.fn(async () => null),
});
const lens = () => screen.queryByRole("region", { name: "필기 분석 대상" });
const coach = () => screen.queryByRole("article", { name: "이전 기록으로 준비한 확인 질문" });

describe("teacher solution tracking", () => {
    it("distinguishes answer edits from a concept match on untagged previous papers", () => {
        const result = (day: number) => {
            const start = Date.UTC(2026, 2, day);
            return sitting(day, {
                answers: { 41: 3 }, studentProfileId: "student", questionTimings: [{
                    questionId: 41, questionNumber: 2, visitCount: 1, revisitCount: 0,
                    totalTimeSec: 10, answerChangeCount: 2, lastAnsweredAt: new Date(start + 7000).toISOString(),
                    events: [{ order: 1, at: start + 1000, kind: "answer", value: 1 },
                        { order: 2, at: start + 7000, kind: "answer", value: 3 }],
                }],
            }, { ...paper, id: "english-" + day, title: "영어 " + day + "회",
                questions: [{ id: 41, number: 2, answer: 1, score: 3, tags: { subject: "영어" } }] });
        };
        render(<SolutionTracking {...props(result(10), [result(1), result(2)])} />);
        const summary = screen.getByRole("article", { name: "이전 시험과 같은 답안 변경 순서" });
        expect(summary).toHaveTextContent("이전 영어 시험 2개");
        expect(summary).toHaveTextContent("영어 2회 · 2번");
        expect(summary).toHaveTextContent("영어 표현");
        expect(coach()).toBeNull();
        expect(screen.getByText(/이전 오답·미응답 2건 중 0개 시험/)).toBeInTheDocument();
    });

    it("opens a corrected retake directly, then changes the diagnosis, coaching and links with the picker", async () => {
        render(<SolutionTracking {...props(current, [original, original])} requested={16} />);
        const picker = screen.getByRole("combobox", { name: "비교할 재시험 문항" });
        expect(picker).toHaveValue("16");
        expect(within(picker).getAllByRole("option").map(option => option.textContent?.trim())).toEqual([
            "2번 · 오답 다항식", "9번 · 미응답 인수분해", "16번 · 정답 수열",
        ]);
        expect(await screen.findByRole("region", { name: "필기 분석 대상" })).toHaveTextContent("43 · correct");
        expect(screen.getByText("15 · 정답 15")).toBeInTheDocument();
        expect(coach()).toBeNull();
        expect(screen.queryByText("이 학생의 이전 오답과 연결")).toBeNull();
        expect(screen.getByRole("link", { name: /필기 순서 확인/ })).toHaveAttribute("href", "/teacher/attempt/current?view=handwriting&question=16");

        fireEvent.change(picker, { target: { value: "2" } });
        expect(lens()).toHaveTextContent("41 · wrong");
        expect(coach()).toHaveTextContent("같은 오답(선택지 3번)을 제출한 기록이 1건");
        expect(coach()).toHaveTextContent("선택지의 근거가 되는 조건");
        expect(within(coach()!).getByRole("link")).toHaveAttribute("href", "/teacher/attempt/original?view=report&question=2");
        expect(screen.getByRole("link", { name: "수학 본시험 · 2번 ↗" })).toHaveAttribute("href", "/teacher/attempt/original?view=answers&question=2");

        fireEvent.change(picker, { target: { value: "9" } });
        expect(lens()).toHaveTextContent("42 · unanswered");
        expect(coach()).toHaveTextContent("이전에도 답을 비워 둔 기록이 1건");
        expect(coach()).toHaveTextContent("첫 단계만 적어 보세요");
        expect(within(coach()!).getByRole("link")).toHaveAttribute("href", "/teacher/attempt/original?view=report&question=9");
        expect(screen.getByRole("link", { name: /답안 확인/ })).toHaveAttribute("href", "/teacher/attempt/current?view=answers&question=9");
        fireEvent.change(picker, { target: { value: "16" } });
        expect(coach()).toBeNull();
        expect(screen.queryByRole("link", { name: /본시험/ })).toBeNull();
    });

    it("keeps an all-correct retake accessible but skips an all-correct original", () => {
        const answers = { 41: 1, 42: 2, 43: 15, 44: 4 };
        const view = render(<SolutionTracking {...props(sitting(9, { answers }))} />);
        expect(view.container).toBeEmptyDOMElement();
        const corrected = sitting(10, { answers, retake: current.retake });
        view.rerender(<SolutionTracking {...props(corrected)} />);
        expect(screen.getByRole("combobox")).toHaveValue("2");
        expect(screen.getAllByRole("option")).toHaveLength(3);
        expect(screen.queryByRole("option", { name: /18번/ })).toBeNull();
    });

    it.each([16, 77])("does not silently diagnose another question for an unavailable request %i", async requested => {
        const input = props(sitting(10), [original]);
        render(<SolutionTracking {...input} requested={requested} />);
        const picker = screen.getByRole("combobox", { name: "분석할 오답" });
        expect(picker).toHaveValue("");
        expect(screen.getByRole("status")).toHaveTextContent(requested + "번 문항");
        expect(lens()).toBeNull();
        expect(coach()).toBeNull();
        expect(screen.queryByRole("link")).toBeNull();
        expect(input.loadSitting).not.toHaveBeenCalled();
        fireEvent.change(picker, { target: { value: "2" } });
        expect(await screen.findByRole("region", { name: "필기 분석 대상" })).toHaveTextContent("41 · wrong");
        expect(coach()).toBeInTheDocument();
    });

    it("excludes a duplicate printed number even if the second occurrence was correct", () => {
        const exam = { ...paper, questions: paper.questions.map(q => q.id === 44 ? { ...q, number: 2 } : q) };
        render(<SolutionTracking {...props(sitting(10, {}, exam))} requested={2} />);
        expect(screen.getByRole("status")).toHaveTextContent("2번 문항");
        expect(screen.queryByRole("option", { name: /2번/ })).toBeNull();
        expect(screen.getByRole("option", { name: /9번/ })).toBeInTheDocument();
        expect(screen.queryByRole("link")).toBeNull();
    });

    it("keeps stale misses and correct answers outside the retake scope out of the picker", async () => {
        const narrowed = { ...current, retake: { ...current.retake!, questionIds: [42] } };
        render(<SolutionTracking {...props(narrowed, [original])} requested={2} />);
        const picker = screen.getByRole("combobox");
        expect(picker).toHaveValue("");
        expect(screen.queryByRole("option", { name: /2번|16번/ })).toBeNull();
        expect(lens()).toBeNull();
        expect(coach()).toBeNull();
        fireEvent.change(picker, { target: { value: "9" } });
        expect(await screen.findByRole("region", { name: "필기 분석 대상" })).toHaveTextContent("42 · unanswered");
    });

    it("explains an invalid link without a dead picker when there are no reviewable questions", () => {
        const complete = sitting(10, { answers: { 41: 1, 42: 2, 43: 15, 44: 4 } });
        render(<SolutionTracking {...props(complete)} requested={16} />);
        expect(screen.getByRole("status")).toHaveTextContent("16번 문항");
        expect(screen.queryByRole("combobox")).toBeNull();
        expect(screen.queryByRole("link")).toBeNull();
        expect(lens()).toBeNull();
    });

    it("never links another learner, organization, subject, newer submission or a legacy reconstruction", () => {
        const records = [
            sitting(1, { studentId: "other" }), sitting(2, { organizationId: "other" }),
            sitting(3, {}, { ...paper, questions: [{ ...paper.questions[0], tags: { subject: "영어", concept: "다항식" } }] }),
            sitting(4, { questionResultsSource: "legacy_derived_current_exam" }), sitting(10), sitting(11),
        ];
        render(<SolutionTracking {...props(current, records)} loadSitting={undefined} />);
        expect(coach()).toBeNull();
        expect(screen.queryByRole("link", { name: /본시험/ })).toBeNull();
        expect(screen.getByText(/0개 시험의 0건과 공통점/)).toBeInTheDocument();
        expect(lens()).toBeNull();
    });

    it("links distinct prior exams by prerequisite, caps coaching at two and resets expanded results on change", () => {
        const records = [1, 2, 3, 4, 5].map(day => sitting(day, {}, {
            ...paper, id: "exam-" + day, title: "진단 " + day,
            questions: [{ ...paper.questions[0], number: day + 20, tags: { subject: "수학", concept: "분배법칙" } }],
        }));
        render(<SolutionTracking {...props(current, records)} loadSitting={undefined} />);
        expect(coach()).toHaveTextContent("선수 개념 ‘분배법칙’ 관련 오답을 이전 시험 5개");
        expect(coach()).toHaveTextContent("어느 줄에 필요한가요?");
        expect(within(coach()!).getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
            "/teacher/attempt/past-5?view=report&question=25", "/teacher/attempt/past-4?view=report&question=24",
        ]);
        const more = () => screen.getByRole("button", { name: "관련 오답 더 보기" });
        fireEvent.click(more());
        expect(screen.getByRole("link", { name: /진단 1 · 21번/ })).toBeInTheDocument();
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "9" } });
        expect(coach()).toBeNull();
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "2" } });
        expect(more()).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /진단 1 · 21번/ })).toBeNull();
    });

    it("mounts the tracker only with Academy access on the real teacher report route", async () => {
        const page = render(<TeacherAttemptPage />);
        await screen.findByText("보고서 채점 완료");
        const tracker = () => screen.queryByRole("region", { name: "풀이 추적" });
        expect(tracker()).toBeNull();
        expect(lens()).toBeNull();
        plan = "academy";
        page.rerender(<TeacherAttemptPage />);
        expect(await screen.findByRole("region", { name: "필기 분석 대상" })).toHaveTextContent("43 · correct");
        expect(tracker()).toBeInTheDocument();
        plan = "pro";
        page.rerender(<TeacherAttemptPage />);
        expect(tracker()).toBeNull();
        expect(lens()).toBeNull();
    });
});
