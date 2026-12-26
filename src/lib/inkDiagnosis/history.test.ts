import { describe, expect, it } from "vitest";
import type { Attempt, QuestionResult } from "@/types/omr";
import { buildQuestionResults } from "../questionResultBuilder";
import { relatedMistakes } from "../mistakeHistory";
import { historyCoach } from "./history";

function sitting(day: number, examId = "math", concept = "함수", answer = 3): Attempt {
    const finishedAt = new Date(Date.UTC(2026, 0, day)).toISOString();
    const attempt: Attempt = {
        id: "attempt" + day, examId, examTitle: examId + " 시험", studentId: "private-id", studentName: "private-name",
        organizationId: "private-org", score: 0, totalScore: 100, answers: answer ? { 1: answer } : {},
        startedAt: finishedAt, finishedAt, status: "completed",
    };
    attempt.questionResults = buildQuestionResults({
        id: examId, title: examId, createdAt: finishedAt,
        questions: [{ number: 5, id: 1, answer: 1, tags: { subject: "수학", unit: "대수", concept } }],
    }, attempt);
    return attempt;
}

function coach(attempt: Attempt, history: Attempt[], extra: Partial<QuestionResult> = {}) {
    const row = { ...attempt.questionResults![0], ...extra };
    return historyCoach(row, relatedMistakes(attempt, row, history));
}

describe("practice prompts from previous misses", () => {
    it("does not count prior tests from another identifiable subject toward a coaching claim", () => {
        const now = sitting(10, "국어", "문장 성분");
        const earlier = [sitting(1, "영어 중간고사", "문장 성분"), sitting(2, "영어 기말고사", "문장 성분")];
        for (const prior of earlier) Object.assign(prior.questionResults![0], { subject: undefined, unit: undefined });
        expect(coach(now, earlier, { subject: "국어", unit: undefined })).toBeNull();
    });

    it("distinguishes repeated answers, different values and incompatible grading definitions", () => {
        const now = sitting(10);
        const previous = sitting(2);
        const hint = coach(now, [sitting(1, "math", "함수", 2), previous, previous, sitting(5, "other")]);
        expect(hint?.observation).toContain("같은 오답(선택지 3번)을 제출한 기록이 1건");
        expect(hint?.prompt).toContain("조건");
        expect(hint?.references).toEqual([{ attemptId: "attempt2", examTitle: "math 시험", questionNumber: 5 }]);
        expect(JSON.stringify(hint)).not.toContain("private-");
        expect(coach(now, [previous], { answerType: "numeric" })).toBeNull();
        expect(coach(now, [previous], { correctAnswer: 2 })).toBeNull();
        previous.questionResults![0].answerType = "numeric";
        const numeric = coach(now, [previous], { answerType: "numeric" });
        expect(numeric?.observation).toContain("입력값 3");
        expect(numeric?.prompt).toContain("계산");
    });

    it("links only repeated omissions and neither assumes a timeout nor exposes an answer", () => {
        const hint = coach(sitting(10, "math", "함수", 0), [sitting(1), sitting(2, "math", "함수", 0)]);
        expect(hint?.observation).toContain("답을 비워 둔 기록이 1건");
        expect(hint?.prompt).toContain("첫 단계");
        expect(hint?.references.map(item => item.attemptId)).toEqual(["attempt2"]);
    });

    it("uses the strongest prerequisite from distinct exams with at most two references", () => {
        const history = [
            sitting(1, "exam1", "방정식"), sitting(2, "exam1", "방정식"), sitting(3, "exam2", "방정식"),
            sitting(4, "exam3", " 방정식 "), sitting(5, "exam4", "방정식", 0),
            sitting(6, "exam5"), sitting(7, "exam6"), sitting(11, "future", "방정식"),
        ];
        const hint = coach(sitting(10), history, { prerequisites: ["부등식", "방정식"] });
        expect(hint?.observation).toContain("시험 3개");
        expect(hint?.observation).toContain("선수 개념 ‘방정식’");
        expect(hint?.prompt).toContain("어느 줄");
        expect(hint?.references.map(item => item.attemptId)).toEqual(["attempt4", "attempt3"]);
        expect(coach(sitting(10), history)?.observation).toContain("시험 2개");
    });

    it("abstains for a single exam, mere unit overlap, different owners, and missing concepts", () => {
        const now = sitting(10);
        expect(coach(now, [sitting(1, "other"), sitting(2, "other")])).toBeNull();
        expect(coach(now, [sitting(1, "e1", "방정식"), sitting(2, "e2", "순열")])).toBeNull();
        expect(coach(now, [sitting(1, "e1"), { ...sitting(2, "e2"), studentId: "other" }])).toBeNull();
        expect(coach(now, [sitting(1, "e1"), sitting(2, "e2")], { concept: undefined })).toBeNull();
    });
});
