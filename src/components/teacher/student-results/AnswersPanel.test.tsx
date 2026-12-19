// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ComponentProps } from "react";
import type { QuestionResult } from "@/types/omr";
import AnswersPanel from "./AnswersPanel";

afterEach(cleanup);
const results: QuestionResult[] = [1, 2].map(number => ({
    schemaVersion: 1, attemptId: "attempt", examId: "exam", examTitle: "시험", studentName: "학생",
    finishedAt: "2026-09-22", questionId: number + 10, questionNumber: number,
    score: 1, earnedScore: number === 1 ? 1 : 0, selectedAnswer: number, correctAnswer: 1,
    status: number === 1 ? "correct" : "wrong", isCorrect: number === 1, isWrong: number === 2, isUnanswered: false,
}));
const baseProps: ComponentProps<typeof AnswersPanel> = {
    attempt: { id: "attempt", examId: "exam", examTitle: "시험", studentName: "학생", startedAt: "2026-09-22", finishedAt: "2026-09-22", score: 1, totalScore: 2, answers: {}, status: "completed" },
    questionResults: results, counts: { correctCount: 1, incorrectCount: 1, unansweredCount: 0, ungradedCount: 0 },
    subQuestionFilter: "all", onSubQuestionFilterChange: () => {}, onReviewSubQuestion: async () => {}, savingSubQuestionKey: null,
    answerDrafts: {}, onAnswerDraftChange: () => {}, onAnswerStudentQuestion: async () => {}, savingQuestionId: null,
};

describe("AnswersPanel question deep links", () => {
    it("focuses the actual numbered result and follows query changes", () => {
        const { rerender } = render(<AnswersPanel {...baseProps} requestedQuestionNumber={2} />);
        expect(screen.getByRole("article", { name: "2번 문항 · 선택한 분석 근거" })).toHaveFocus();
        rerender(<AnswersPanel {...baseProps} requestedQuestionNumber={1} />);
        expect(screen.getByRole("article", { name: "1번 문항 · 선택한 분석 근거" })).toHaveFocus();
        expect(screen.getByRole("article", { name: "2번 문항" })).not.toHaveAttribute("tabindex");
    });

    it("keeps a selected correct answer reachable when the wrong-answer filter is active", () => {
        render(<AnswersPanel {...baseProps} requestedQuestionNumber={1} />);
        fireEvent.click(screen.getByRole("button", { name: "오답/미응답 1" }));
        expect(screen.getByRole("article", { name: "1번 문항 · 선택한 분석 근거" })).toBeInTheDocument();
        expect(screen.getByRole("status")).toHaveTextContent("선택한 문항은 필터와 함께 표시합니다.");
    });

    it("waits for asynchronously loaded results before focusing", () => {
        const { rerender } = render(<AnswersPanel {...baseProps} questionResults={[]} questionResultsLoading requestedQuestionNumber={2} />);
        expect(screen.getByRole("status")).toHaveTextContent("불러오는 중");
        rerender(<AnswersPanel {...baseProps} requestedQuestionNumber={2} />);
        expect(screen.getByRole("article", { name: "2번 문항 · 선택한 분석 근거" })).toHaveFocus();
    });

    it("explains missing or ambiguous question records without targeting another answer", () => {
        const { rerender } = render(<AnswersPanel {...baseProps} requestedQuestionNumber={11} />);
        expect(screen.getByRole("status")).toHaveTextContent("11번 문항 기록을 확인할 수 없습니다.");
        expect(screen.queryByRole("article", { name: /선택한 분석 근거/ })).not.toBeInTheDocument();
        rerender(<AnswersPanel {...baseProps} questionResults={[...results, { ...results[0], questionId: 99 }]} requestedQuestionNumber={1} />);
        expect(screen.getByRole("status")).toHaveTextContent("1번 문항 기록을 확인할 수 없습니다.");
        expect(screen.queryByRole("article", { name: /선택한 분석 근거/ })).not.toBeInTheDocument();
    });
});

describe("AnswersPanel report shortcuts", () => {
    const numeric: QuestionResult = {
        ...results[0], questionNumber: 16, answerType: "numeric", selectedAnswer: 243, correctAnswer: 243,
        retakeSourceAttemptId: "first", retakeMode: "wrong",
        organizationId: "org", studentId: "student", studentProfileId: "profile",
    };
    const retake: ComponentProps<typeof AnswersPanel> = {
        ...baseProps, trackingEnabled: true, questionResults: [numeric],
        counts: { correctCount: 1, incorrectCount: 0, unansweredCount: 0, ungradedCount: 0 },
        attempt: {
            ...baseProps.attempt, totalScore: 1, answers: { 11: 243 }, questionResults: [numeric],
            organizationId: "org", studentId: "student", studentProfileId: "profile",
            retake: { sourceAttemptId: "first", mode: "wrong", questionIds: [11], createdAt: "2026-09-22" },
        },
    };
    const shortcut = () => screen.queryByRole("link", { name: /풀이 추적/ });

    it("links a fully correct numeric retake by printed number and shows its actual input", () => {
        render(<AnswersPanel {...retake} requestedQuestionNumber={16} />);
        expect(shortcut()).toHaveAccessibleName("16번 풀이 추적");
        expect(shortcut()).toHaveAttribute("href", "/teacher/attempt/attempt?view=report&question=16");
        expect(screen.getByText("입력 243 · 정답 243")).toBeInTheDocument();
        expect(screen.queryByText(/243번/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "오답/미응답 0" }));
        expect(shortcut()).toHaveAttribute("href", "/teacher/attempt/attempt?view=report&question=16");
    });

    it("keeps ordinary answer choices and offers tracking for missed and unanswered questions only", () => {
        const unanswered: QuestionResult = {
            ...results[1], questionId: 13, questionNumber: 3, selectedAnswer: undefined,
            status: "unanswered", isWrong: false, isUnanswered: true,
        };
        render(<AnswersPanel {...baseProps} trackingEnabled questionResults={[...results, unanswered]} />);
        expect(screen.getByText("선택 1번 · 정답 1번")).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "1번 풀이 추적" })).toBeNull();
        expect(screen.getByRole("link", { name: "2번 풀이 추적" })).toHaveAttribute("href", "/teacher/attempt/attempt?view=report&question=2");
        expect(screen.getByRole("link", { name: "3번 풀이 추적" })).toHaveAttribute("href", "/teacher/attempt/attempt?view=report&question=3");
    });

    it("requires the entitlement, completed results and a unique printed number", () => {
        const view = render(<AnswersPanel {...retake} trackingEnabled={false} />);
        expect(shortcut()).toBeNull();
        view.rerender(<AnswersPanel {...retake} questionResultsLoading />);
        expect(shortcut()).toBeNull();
        view.rerender(<AnswersPanel {...retake} attempt={{ ...retake.attempt, status: "in_progress" }} />);
        expect(shortcut()).toBeNull();
        view.rerender(<AnswersPanel {...retake} attempt={{ ...retake.attempt, questionResults: undefined }} />);
        expect(shortcut()).toBeNull();
        view.rerender(<AnswersPanel {...retake} questionResults={[numeric, { ...numeric, questionId: 12 }]} />);
        expect(shortcut()).toBeNull();
        view.rerender(<AnswersPanel {...retake} attempt={{ ...retake.attempt, retake: { ...retake.attempt.retake!, sourceAttemptId: retake.attempt.id } }} />);
        expect(shortcut()).toBeNull();
    });

    it("never points a stale or out-of-scope answer into another report", () => {
        const view = render(<AnswersPanel {...retake} />);
        const invalid: Partial<QuestionResult>[] = [
            { attemptId: "other" }, { examId: "other" }, { organizationId: "other" }, { studentId: "other" },
            { studentProfileId: "other" }, { retakeSourceAttemptId: "other" }, { retakeMode: "custom" },
            { questionId: 12 }, { questionNumber: 0 }, { questionNumber: 17 }, { status: "ungraded", isCorrect: false },
        ];
        for (const change of invalid) {
            view.rerender(<AnswersPanel {...retake} questionResults={[{ ...numeric, ...change }]} />);
            expect(shortcut()).toBeNull();
        }
    });
});
