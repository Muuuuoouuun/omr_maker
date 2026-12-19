import { questionAnswerMax, type Attempt, type QuestionResult } from "@/types/omr";
import { canonicalQuestionIdFor } from "../questionBank";
import { resolveAttemptGrading } from "../premiumAnalytics";
import { sameQuestionDefinition } from "../mistakeHistory";

export interface InkSitting {
    attempt: Attempt;
    row: QuestionResult;
    kind: "original" | "retake";
    isSelected: boolean;
    /** Change relative to the explicit source, not a chronological sibling. */
    change: "original" | "recovered" | "regressed" | "still_correct" | "still_missed";
}

export interface InkSittingComparison {
    items: InkSitting[];
    selectedIndex: number;
    comparisonIndex: number;
    observation: string;
    prompt: string;
}

function changeBetween(from: QuestionResult, to: QuestionResult) {
    if (from.isCorrect) return to.isCorrect ? "still_correct" : "regressed";
    return to.isCorrect ? "recovered" : "still_missed";
}

function answerLabel(row: QuestionResult) {
    if (row.status === "unanswered") return "미응답";
    const answer = row.answerType === "numeric" ? `입력값 ${row.selectedAnswer}` : `선택지 ${row.selectedAnswer}번`;
    return answer + (row.isCorrect ? " (정답)" : " (오답)");
}

/** Summarize any verified ancestor and descendant from the same comparison. */
export function compareInkPair(from: InkSitting, to: InkSitting) {
    const change = changeBetween(from.row, to.row);
    const observation = `${from.kind === "original" ? "첫 시험" : "이전 재시험"} ${answerLabel(from.row)} → 재시험 ${answerLabel(to.row)}`;
    let prompt: string;
    if (change === "recovered") {
        prompt = "재시험에서 정답의 근거가 된 부분을 짚고, 다음에도 어떻게 확인할지 설명해 보세요.";
    } else if (change === "regressed") {
        prompt = "앞선 풀이에서 정답을 찾은 근거는 무엇인가요? 이번 풀이와 한 줄씩 대조해 보세요.";
    } else if (change === "still_correct") {
        prompt = "두 풀이에서 모두 사용한 조건을 찾아 표시해 보세요.";
    } else if (to.row.status === "unanswered") {
        prompt = "재시험에서 마지막으로 확인한 조건을 짚고, 그다음 한 단계를 이어 써 보세요.";
    } else if (from.row.selectedAnswer === to.row.selectedAnswer) {
        prompt = "두 번 모두 같은 답을 냈어요. 답을 가리고 문제에서 요구한 조건을 하나씩 대조해 보세요.";
    } else {
        prompt = "재시험에서 제출한 답의 근거를 표시한 뒤, 문제의 조건과 하나씩 대조해 보세요.";
    }
    return { change, observation, prompt };
}

function sameScope(a: Attempt, b: Attempt) {
    const id = a.studentProfileId || a.studentId;
    return !!a.organizationId?.trim() && a.organizationId === b.organizationId
        && a.examId === b.examId && !!id?.trim() && id === (b.studentProfileId || b.studentId)
        && (!a.studentId || !b.studentId || a.studentId === b.studentId)
        && (a.identityType === "guest") === (b.identityType === "guest")
        && a.guestId === b.guestId;
}

/** Only stored, integrity-checked grading rows are eligible. No current exam reconstruction. */
function verifiedQuestion(attempt: Attempt, target: QuestionResult, parent?: InkSitting) {
    if (!attempt.questionResults?.length || attempt.questionResultsSource) return null;
    const grading = resolveAttemptGrading({
        id: attempt.examId, title: attempt.examTitle, createdAt: attempt.startedAt, questions: [],
    }, attempt);
    if (grading.source !== "canonical_submission") return null;
    const selected = grading.questionResults.find(row => row.questionId === target.questionId);
    if (!selected || selected.status === "ungraded" || !sameQuestionDefinition(selected, target)
        || grading.questionResults.some(other => other !== selected && other.questionNumber === selected.questionNumber)
        || !selected.correctAnswer || selected.correctAnswer > questionAnswerMax(selected)
        || (selected.selectedAnswer ?? 0) > questionAnswerMax(selected)
        || (attempt.answers?.[selected.questionId] ?? 0) !== (selected.selectedAnswer ?? 0)
        || selected.canonicalQuestionId !== canonicalQuestionIdFor(attempt.examId, selected.questionId)
        || selected.retakeSourceAttemptId !== attempt.retake?.sourceAttemptId
        || selected.retakeMode !== attempt.retake?.mode) return null;
    if (parent) {
        // A scoped retake has a different whole-exam manifest. Check each
        // submitted definition against that exact parent, not a current PDF.
        const source = new Map(parent.attempt.questionResults?.map(row => [row.questionId, row]));
        for (const row of grading.questionResults) {
            const previous = source.get(row.questionId);
            if (!previous || !sameQuestionDefinition(previous, row)
                || (previous.pdfPage && row.pdfPage && previous.pdfPage !== row.pdfPage)
                || (previous.subject && row.subject && previous.subject !== row.subject)
                || (previous.source && row.source && previous.source !== row.source)) return null;
        }
    }
    return selected;
}

/**
 * Only follow explicit source IDs to the submitted original. Independent
 * sittings of the same exam are separate even if every answer is identical.
 * Incomplete siblings can be skipped. A missing selected ancestor cannot.
 */
export function compareInkSittings(
    attempt: Attempt, row: QuestionResult, peers: readonly Attempt[],
): InkSittingComparison | null {
    if (attempt.status !== "completed" || row.attemptId !== attempt.id || row.examId !== attempt.examId
        || row.studentId !== attempt.studentId || row.studentProfileId !== attempt.studentProfileId
        || row.organizationId !== attempt.organizationId) return null;
    if (!attempt.retake && !peers.some(peer => peer.retake?.sourceAttemptId === attempt.id)) return null;
    const records = new Map<string, { attempt: Attempt; time: number }>();
    const conflicts = new Set<string>();
    for (const peer of [attempt, ...peers]) {
        if (peer.status !== "completed" || !peer.id?.trim() || !sameScope(attempt, peer)) continue;
        const time = Date.parse(peer.finishedAt);
        if (!Number.isFinite(time)) continue;
        const existing = records.get(peer.id)?.attempt;
        if (!existing) records.set(peer.id, { attempt: peer, time });
        else if (existing.questionResultsFullEvidenceHash !== peer.questionResultsFullEvidenceHash
            || existing.retake?.sourceAttemptId !== peer.retake?.sourceAttemptId) conflicts.add(peer.id);
    }
    for (const id of conflicts) records.delete(id);
    let root = records.get(attempt.id);
    if (root?.attempt !== attempt) return null;
    while (root.attempt.retake) {
        const parent = records.get(root.attempt.retake.sourceAttemptId);
        // Strictly earlier completion also rules out cycles and self-links.
        if (!parent || parent.time >= root.time) return null;
        root = parent;
    }

    const items: InkSitting[] = [];
    const byId = new Map<string, InkSitting>();
    const ordered = [...records.values()].sort((a, b) => a.time - b.time || a.attempt.id.localeCompare(b.attempt.id));
    for (const { attempt: peer, time } of ordered) {
        const parent = peer.retake && byId.get(peer.retake.sourceAttemptId);
        if (peer !== root.attempt && (!parent || records.get(parent.attempt.id)!.time >= time
            || !Array.isArray(peer.retake?.questionIds) || !peer.retake.questionIds.includes(row.questionId))) continue;
        const result = verifiedQuestion(peer, row, parent);
        if (!result) continue;
        const item: InkSitting = {
            attempt: peer, row: result, kind: parent ? "retake" : "original",
            isSelected: peer.id === attempt.id, change: parent ? changeBetween(parent.row, result) : "original",
        };
        items.push(item);
        byId.set(peer.id, item);
    }
    const selectedIndex = items.findIndex(item => item.isSelected);
    const selected = items[selectedIndex];
    if (items.length < 2 || !selected || selected.row.status !== row.status
        || selected.row.selectedAnswer !== row.selectedAnswer) return null;

    const child = items.findIndex(item => item.attempt.retake?.sourceAttemptId === attempt.id);
    const comparisonIndex = child >= 0 ? child : items.findIndex(item => item.attempt.id === attempt.retake?.sourceAttemptId);
    if (comparisonIndex < 0) return null;
    const { observation, prompt } = compareInkPair(
        items[Math.min(selectedIndex, comparisonIndex)], items[Math.max(selectedIndex, comparisonIndex)],
    );
    return { items, selectedIndex, comparisonIndex, observation, prompt };
}
