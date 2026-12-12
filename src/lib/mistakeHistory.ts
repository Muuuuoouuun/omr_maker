import type { Attempt, QuestionResult } from "@/types/omr";

export function isMiss(row: QuestionResult) {
    return row.status === "wrong" || row.status === "unanswered";
}

type Entry = { attempt: Attempt; row: QuestionResult };

function owner(attempt: Attempt) {
    if (attempt.guestId) return "guest:" + attempt.guestId;
    const id = attempt.studentProfileId?.trim() || attempt.studentId?.trim();
    return id ? "student:" + id : null;
}

function sameOwner(a: Attempt, b: Attempt) {
    return !!owner(a) && owner(a) === owner(b) && a.organizationId === b.organizationId;
}

function validRows(attempt: Attempt) {
    if (attempt.status !== "completed" || attempt.questionResultsSource === "incomplete_or_invalid") return [];
    if (!Array.isArray(attempt.questionResults)) return [];
    const scope = attempt.retake ? new Set(attempt.retake.questionIds) : null;
    return attempt.questionResults.filter(row => row?.attemptId === attempt.id && row.examId === attempt.examId
        && (!row.studentId || !attempt.studentId || row.studentId === attempt.studentId)
        && (!row.organizationId || !attempt.organizationId || row.organizationId === attempt.organizationId)
        && (isMiss(row) || row.status === "correct") && (!scope || scope.has(row.questionId)));
}

// Only explicit source links can close a miss. A new sitting of the same exam
// gets its own history, even when it uses identical question numbers.
export function buildMistakeHistory(attempts: Attempt[], comparableRetakeIds?: ReadonlySet<string>) {
    const chains = new Map<string, Map<number, Entry[]>>();
    const notes: Entry[][] = [];
    const log: { attempt: Attempt; corrected: number; missed: number; compared: number }[] = [];
    const ordered = attempts.filter(a => a.status === "completed" && Number.isFinite(Date.parse(a.finishedAt)))
        .sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt));
    for (const attempt of ordered) {
        if (comparableRetakeIds && attempt.questionResultsSource) continue;
        const source = attempt.retake && (!comparableRetakeIds || comparableRetakeIds.has(attempt.id))
            ? chains.get(attempt.retake.sourceAttemptId) : undefined;
        const current = new Map<number, Entry[]>();
        let corrected = 0, missed = 0, compared = 0;
        for (const row of validRows(attempt)) {
            if (current.has(row.questionId)) continue;
            const prior = source?.get(row.questionId);
            const first = prior?.[0];
            const chain = first && sameOwner(first.attempt, attempt) && first.attempt.examId === attempt.examId
                && first.row.questionNumber === row.questionNumber && first.row.score === row.score
                && first.row.correctAnswer === row.correctAnswer
                && first.row.canonicalQuestionId === row.canonicalQuestionId ? prior! : [];
            const original = chain.find(item => item.attempt.id === attempt.retake?.sourceAttemptId);
            if (original && isMiss(original.row)) {
                compared++;
                if (row.status === "correct") corrected++;
            }
            if (isMiss(row)) {
                missed++;
                if (!chain.length || !isMiss(chain[0].row)) {
                    const note = [{ attempt, row }];
                    notes.push(note);
                    current.set(row.questionId, note);
                    continue;
                }
            }
            chain.push({ attempt, row });
            current.set(row.questionId, chain);
        }
        chains.set(attempt.id, current);
        if (attempt.retake) log.push({ attempt, corrected, missed, compared });
    }
    return { notes: notes.reverse(), log: log.reverse() };
}

function clean(value?: string) {
    return value?.normalize("NFKC").trim().toLowerCase();
}

function commonTags(a?: string[], b?: string[]) {
    const set = new Set(b?.map(clean));
    return [...new Set(a?.filter(value => clean(value) && set.has(clean(value))))];
}

export function relatedMistakes(attempt: Attempt, row: QuestionResult, history: Attempt[]) {
    const matches: (Entry & { reasons: string[]; weight: number })[] = [];
    let inspected = 0;
    const seen = new Set<string>();
    const current = reviewSignals(attempt, row);
    const patterns = [
        { label: "재방문", field: "revisitCount" as const, min: 1, active: (current.visits ?? 0) > 0 },
        { label: "답안 조작 2회 이상", field: "answerChangeCount" as const, min: 2, active: (current.touches ?? 0) > 1 },
    ].filter(pattern => pattern.active).map(pattern => ({ ...pattern, known: 0, repeated: 0 }));
    for (const past of history) {
        if (past.id === attempt.id || !sameOwner(attempt, past) || seen.has(past.id)
            || !(Date.parse(past.finishedAt) < Date.parse(attempt.finishedAt))) continue;
        seen.add(past.id);
        const timings = new Map(past.questionTimings?.map(item => [item.questionId, item]));
        for (const previous of validRows(past)) {
            if (!isMiss(previous)) continue;
            inspected++;
            if (clean(row.subject) && clean(previous.subject) && clean(row.subject) !== clean(previous.subject)) continue;
            // Behavior is descriptive. It never makes unrelated questions a content match.
            for (const pattern of patterns) {
                const count = timings.get(previous.questionId)?.[pattern.field] ?? previous[pattern.field];
                if (count === undefined || !Number.isFinite(count) || count < 0) continue;
                pattern.known++;
                if (count >= pattern.min) pattern.repeated++;
            }
            const reasons: string[] = [];
            let weight = 0;
            if (past.examId === attempt.examId && previous.questionId === row.questionId
                && previous.questionNumber === row.questionNumber) {
                reasons.push("같은 시험 문항");
                weight += 10;
            }
            if (clean(row.concept) && clean(row.concept) === clean(previous.concept)) {
                reasons.push("같은 개념 · " + row.concept);
                weight += 5;
            }
            if (previous.concept && commonTags(row.prerequisites, [previous.concept]).length) {
                reasons.push("선수 개념 · " + previous.concept);
                weight += 4;
            }
            if (clean(row.skill) && clean(row.skill) === clean(previous.skill)) {
                reasons.push("같은 기능 · " + row.skill);
                weight += 3;
            }
            const types = commonTags(row.mistakeTypes, previous.mistakeTypes);
            if (types.length) {
                reasons.push("공통 오답 태그 · " + types.join(", "));
                weight += 2;
            }
            if (clean(row.unit) && clean(row.unit) === clean(previous.unit)) {
                reasons.push("같은 단원 · " + row.unit);
                weight++;
            }
            if (weight) matches.push({ attempt: past, row: previous, reasons, weight });
        }
    }
    matches.sort((a, b) => b.weight - a.weight || Date.parse(b.attempt.finishedAt) - Date.parse(a.attempt.finishedAt));
    const frequencies = new Map<string, number>();
    for (const { reasons } of matches) {
        for (const reason of reasons) frequencies.set(reason, (frequencies.get(reason) ?? 0) + 1);
    }
    const repeated = [...frequencies].filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1]).slice(0, 3);
    return { inspected, matches, repeated, patterns: patterns.filter(pattern => pattern.known > 0) };
}

export function reviewSignals(attempt: Attempt, row: QuestionResult) {
    const timing = attempt.questionTimings?.find(item => item.questionId === row.questionId);
    const seconds = timing?.totalTimeSec ?? row.timeSec;
    const visits = timing?.revisitCount ?? row.revisitCount;
    // The solve UI counts the first selection as well as changes and clears.
    const touches = timing?.answerChangeCount ?? row.answerChangeCount;
    const hints: string[] = [];
    if (row.status === "unanswered") {
        hints.push(touches ? "선택 후 답이 비었습니다. 답을 지운 뒤 다시 입력했는지 확인하세요."
            : "미응답입니다. 문제에 접근했는지, 시간이 부족했는지 확인하세요.");
    }
    if (touches && touches > 1) hints.push("답을 여러 번 조작했습니다. 마지막 선택의 근거를 풀이와 대조하세요.");
    if (visits) hints.push("문항에 다시 왔습니다. 처음 풀이와 재검토 때 달라진 조건을 확인하세요.");
    if (row.expectedTimeSec && seconds !== undefined && seconds > row.expectedTimeSec) {
        hints.push("예상 시간을 넘겼습니다. 풀이 중 오래 걸린 단계를 짚어 보세요.");
    }
    return { timing, seconds, visits, touches, hints };
}
