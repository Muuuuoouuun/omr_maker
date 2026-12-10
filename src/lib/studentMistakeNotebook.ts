import type { StudentTrustedOfficialReview } from "./studentAttemptHistoryContract";

export function notebookQuestions(review: StudentTrustedOfficialReview) {
    const questions = new Map(review.questions.map(question => [question.id, question]));
    return review.questionResults.flatMap(result => {
        if (result.status !== "wrong" && result.status !== "unanswered") return [];
        const question = questions.get(result.questionId);
        return [{
            id: result.questionId,
            number: result.questionNumber,
            label: question?.label ?? "",
            selected: result.selectedAnswer ?? null,
            correct: result.correctAnswer ?? null,
            explanation: question?.explanation ?? "",
        }];
    }).sort((a, b) => a.number - b.number);
}

export type NotebookQuestion = ReturnType<typeof notebookQuestions>[number] & { body: string; revision: number };
export type NotebookChange = { questionId: number; body: string; revision: number };
export type NotebookResult =
    | { status: "loaded"; title: string; questions: NotebookQuestion[] }
    | { status: "saved"; revision: number }
    | { status: "conflict"; body: string; revision: number }
    | { status: "error"; message: string };
