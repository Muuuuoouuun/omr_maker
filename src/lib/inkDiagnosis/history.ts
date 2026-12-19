import type { QuestionResult } from "@/types/omr";
import { isMiss, normalizeMistakeTag, sameQuestionDefinition, type relatedMistakes } from "../mistakeHistory";

type History = ReturnType<typeof relatedMistakes>;
type Match = History["matches"][number];

function reference({ attempt, row }: Match) {
    return { attemptId: attempt.id, examTitle: attempt.examTitle, questionNumber: row.questionNumber };
}

/**
 * Pair with the scoped query for the same row. Past answers support a concrete
 * check the learner can perform, never an inference about the cause of a miss.
 */
export function historyCoach(row: QuestionResult, related: History) {
    if (!isMiss(row) || !related.matches.length) return null;
    const same = related.matches.filter(({ row: previous }) =>
        sameQuestionDefinition(previous, row) && previous.status === row.status
        && previous.selectedAnswer === row.selectedAnswer);
    if (same.length) {
        const references = same.slice(0, 2).map(reference);
        if (row.status === "unanswered") {
            return {
                observation: `이 문항에서 이전에도 답을 비워 둔 기록이 ${same.length}건 있어요.`,
                prompt: "조건을 한 줄로 요약하고, 답안을 쓰기 전에 할 수 있는 첫 단계만 적어 보세요.",
                references,
            };
        }
        if (row.selectedAnswer && row.selectedAnswer !== row.correctAnswer) {
            const numeric = row.answerType === "numeric";
            const selection = numeric ? `입력값 ${row.selectedAnswer}` : `선택지 ${row.selectedAnswer}번`;
            return {
                observation: `이 문항에서 같은 오답(${selection})을 제출한 기록이 ${same.length}건 더 있어요.`,
                prompt: numeric ? "제출값을 가리고 문제에서 구하라는 양을 적어 보세요. 계산의 마지막 값과 같은가요?"
                    : "선택지의 근거가 되는 조건을 찾아 표시하고, 조건과 맞지 않는 부분이 있는지 확인하세요.",
                references,
            };
        }
    }

    // Count distinct earlier exams, not repeated attempts or unanswered items.
    // A broad unit or a teacher-assigned mistake tag alone is not a concept.
    const topics = new Map<string, { label: string; exams: Map<string, Match> }>();
    const terms = [row.concept, ...(Array.isArray(row.prerequisites) ? row.prerequisites : [])];
    for (const term of terms) {
        const key = normalizeMistakeTag(term);
        if (key && !topics.has(key)) topics.set(key, { label: term!.trim(), exams: new Map() });
    }
    if (!topics.size) return null;
    for (const match of related.matches) {
        if (match.row.status !== "wrong" || match.row.examId === row.examId) continue;
        const topic = topics.get(normalizeMistakeTag(match.row.concept));
        if (topic && !topic.exams.has(match.row.examId)) topic.exams.set(match.row.examId, match);
    }
    const strongest = [...topics.values()].sort((a, b) => b.exams.size - a.exams.size)[0];
    if (strongest.exams.size < 2) return null;
    const prerequisite = normalizeMistakeTag(strongest.label) !== normalizeMistakeTag(row.concept);
    return {
        observation: `이번 문항의 ${prerequisite ? "선수 개념" : "개념"} ‘${strongest.label}’ 관련 오답을 이전 시험 ${strongest.exams.size}개에서도 찾았어요.`,
        prompt: prerequisite ? "이전 문항에서 이 개념을 먼저 적용해 보세요. 이번 풀이에서는 어느 줄에 필요한가요?"
            : "두 문항에 공통으로 주어진 조건을 표시하고, 풀이가 달라지는 지점을 한 줄로 설명해 보세요.",
        references: [...strongest.exams.values()].slice(0, 2).map(reference),
    };
}
