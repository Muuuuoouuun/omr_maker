import { questionAnswerMax, type Attempt, type Exam, type QuestionTiming } from "@/types/omr";
import { validSolutionEvents } from "@/lib/solutionEvents";

export function sanitizeQuestionTimings(
    values: QuestionTiming[] | undefined,
    questions: Exam["questions"],
): QuestionTiming[] | undefined {
    if (!Array.isArray(values)) return undefined;
    const allowed = new Map(questions.map(question => [question.id, question]));
    const sanitized = values.filter(value =>
        value && allowed.has(value.questionId)
        && Number.isFinite(value.totalTimeSec)
        && value.totalTimeSec >= 0
        && Number.isInteger(value.visitCount)
        && value.visitCount >= 0
        && Number.isInteger(value.revisitCount)
        && value.revisitCount >= 0
        && Number.isInteger(value.answerChangeCount)
        && value.answerChangeCount >= 0
    ).map(value => {
        const question = allowed.get(value.questionId)!;
        const result: QuestionTiming = {
            questionId: question.id, questionNumber: question.number,
            totalTimeSec: value.totalTimeSec, visitCount: value.visitCount,
            revisitCount: value.revisitCount, answerChangeCount: value.answerChangeCount,
        };
        for (const key of ["firstVisitedAt", "lastVisitedAt", "lastAnsweredAt"] as const) {
            const time = value[key];
            if (typeof time === "string" && time.length <= 32 && Number.isFinite(Date.parse(time))) result[key] = time;
        }
        if (validSolutionEvents(value.events, questionAnswerMax(question))) result.events = value.events;
        return result;
    });
    return sanitized.length > 0 ? sanitized : undefined;
}

export function validateGradingAnswers(questions: Exam["questions"], answers: Attempt["answers"]) {
    const byId = new Map(questions.map(question => [question.id, question]));
    if (!byId.size || byId.size !== questions.length) return { error: "no_allowed_questions" } as const;
    const normalized: Record<number, number> = {};
    for (const [key, answer] of Object.entries(answers || {})) {
        const id = Number(key);
        const question = byId.get(id);
        if (!Number.isSafeInteger(id) || !question) return { error: "unexpected_question" } as const;
        if (!Number.isInteger(answer) || answer < 1 || answer > questionAnswerMax(question)
            || (Object.prototype.hasOwnProperty.call(normalized, id) && normalized[id] !== answer)) return { error: "invalid_answer" } as const;
        normalized[id] = answer;
    }
    return { answers: normalized } as const;
}
