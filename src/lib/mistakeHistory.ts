import type { Attempt, QuestionResult, QuestionTiming } from "@/types/omr";
import { resolveInkSubject } from "./inkDiagnosis/resolveSubject";

export function isMiss(row: QuestionResult) {
    return row.status === "wrong" || row.status === "unanswered";
}

type Entry = { attempt: Attempt; row: QuestionResult };

function owner(attempt: Attempt) {
    if (attempt.guestId || attempt.identityType === "guest") {
        if (attempt.identityType && attempt.identityType !== "guest") return null;
        const id = attempt.guestId?.trim();
        return id ? "guest:" + id : null;
    }
    const id = attempt.studentProfileId?.trim() || attempt.studentId?.trim();
    return id ? "student:" + id : null;
}

function sameOwner(a: Attempt, b: Attempt) {
    const id = owner(a);
    return !!id && id === owner(b) && a.organizationId === b.organizationId;
}

function belongsTo(attempt: Attempt, row: QuestionResult) {
    return row?.attemptId === attempt.id && row.examId === attempt.examId
        && Number.isSafeInteger(row.questionId) && row.questionId > 0
        && Number.isSafeInteger(row.questionNumber) && row.questionNumber > 0
        && (!row.studentProfileId || row.studentProfileId === (attempt.studentProfileId || attempt.studentId))
        && (!row.studentId || row.studentId === (attempt.studentId || attempt.studentProfileId))
        && (!row.organizationId || row.organizationId === attempt.organizationId)
        && (!row.identityType || !attempt.identityType || row.identityType === attempt.identityType)
        && (!row.retakeSourceAttemptId || row.retakeSourceAttemptId === attempt.retake?.sourceAttemptId)
        && (!row.retakeMode || row.retakeMode === attempt.retake?.mode);
}

function validRows(attempt: Attempt) {
    if (attempt.status !== "completed" || attempt.questionResultsSource === "incomplete_or_invalid") return [];
    if (!Array.isArray(attempt.questionResults)) return [];
    if (attempt.retake && !Array.isArray(attempt.retake.questionIds)) return [];
    const scope = attempt.retake ? new Set(attempt.retake.questionIds) : null;
    return attempt.questionResults.filter(row => belongsTo(attempt, row)
        && (isMiss(row) || row.status === "correct") && (!scope || scope.has(row.questionId)));
}

// Canonical IDs currently derive from the exam and question ID alone. A changed
// answer type, key, score or numbering must not imply an identical exercise.
export function sameQuestionDefinition(a: QuestionResult, b: QuestionResult) {
    return a.examId === b.examId && a.questionId === b.questionId
        && a.questionNumber === b.questionNumber && a.score === b.score
        && a.answerType === b.answerType && a.correctAnswer === b.correctAnswer
        && a.canonicalQuestionId === b.canonicalQuestionId;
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
            const chain = first && sameOwner(first.attempt, attempt)
                && sameQuestionDefinition(first.row, row) ? prior! : [];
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

export function normalizeMistakeTag(value?: string) {
    return typeof value === "string" ? value.normalize("NFKC").trim().toLowerCase() : "";
}

// One label per normalized tag, retaining the teacher's original spelling.
function labels(tags?: string[]) {
    const result = new Map<string, string>();
    if (!Array.isArray(tags)) return result;
    for (const tag of tags) {
        const key = normalizeMistakeTag(tag);
        if (key && !result.has(key)) result.set(key, tag.trim());
    }
    return result;
}

const observations = [
    { label: "재방문", field: "revisitCount", min: 1 },
    { label: "답안 조작 2회 이상", field: "answerChangeCount", min: 2 },
] as const;

type IndexedMiss = Entry & {
    subject: Subject;
    concept: string;
    unit: string;
    skill: string;
    types: string[];
};

type Match = Entry & { reasons: string[]; weight: number };

function counters() {
    return { known: 0, repeated: 0 };
}

type Subject = { tag: string; course: string };

function compatible(a: Subject, b: Subject) {
    if (a.tag && b.tag) return a.tag === b.tag;
    return !a.course || !b.course || a.course === b.course;
}

type Counts = ReturnType<typeof counters>;

function bucket(index: Map<string, Counts>, key: string) {
    let value = index.get(key);
    if (!value) {
        value = counters();
        index.set(key, value);
    }
    return value;
}

/**
 * Build once for a single selected attempt + immutable history snapshot.
 * The caller owns the lifetime (e.g. useMemo). No cross-user cache or storage.
 * A lookup touches matching postings only; timing observations cannot create
 * a content match. Ambiguous subjects retain the legacy report's behavior.
 */
export function buildRelatedMistakeIndex(attempt: Attempt, history: readonly Attempt[]) {
    const before = Date.parse(attempt.finishedAt);
    const available = attempt.status === "completed" && !attempt.questionResultsSource
        && !!owner(attempt) && Number.isFinite(before);
    const byQuestion = new Map<number, IndexedMiss[]>();
    const byConcept = new Map<string, IndexedMiss[]>();
    const bySkill = new Map<string, IndexedMiss[]>();
    const byMistakeType = new Map<string, IndexedMiss[]>();
    const byUnit = new Map<string, IndexedMiss[]>();
    // A single course usually reuses a small vocabulary across many exams.
    const normalized = new Map<string, string>();
    function term(text?: string) {
        if (!text) return "";
        const known = normalized.get(text);
        if (known !== undefined) return known;
        const key = normalizeMistakeTag(text);
        normalized.set(text, key);
        return key;
    }
    // Preserve an explicit course (e.g. 수학 I vs 수학 II) when both sides
    // have tags. Use the subject family only for a missing tag.
    const tagged = new Map<string, Subject>();
    const inferred = new Map<string, Subject>();
    function subjectOf(row: QuestionResult, title: string): Subject {
        const tag = term(row.subject);
        const index = tag ? tagged : inferred;
        const key = tag || JSON.stringify([row.label, row.unit, row.examTitle || title]);
        const cached = index.get(key);
        if (cached) return cached;
        const resolved = resolveInkSubject(row, title);
        const subject = { tag, course: resolved === "other" ? tag : resolved };
        index.set(key, subject);
        return subject;
    }
    const finished = new Map<string, number>();
    const patterns = observations.map(rule => ({
        rule, total: counters(), byTag: new Map<string, Counts>(), byCourse: new Map<string, Counts>(),
        inferredOnly: new Map<string, Counts>(),
    }));
    let inspected = 0;

    function add<K>(index: Map<K, IndexedMiss[]>, key: K, miss: IndexedMiss) {
        if (!key) return;
        const bucket = index.get(key);
        if (bucket) bucket.push(miss);
        else index.set(key, [miss]);
    }

    for (const past of available ? history : []) {
        if (!past.questionResults?.length || past.id === attempt.id || finished.has(past.id) || past.status !== "completed"
            || past.questionResultsSource || !sameOwner(attempt, past)) continue;
        const time = Date.parse(past.finishedAt);
        if (!(time < before)) continue;
        finished.set(past.id, time);
        const timings = new Map<number, QuestionTiming>();
        if (Array.isArray(past.questionTimings)) {
            for (const timing of past.questionTimings) if (timing) timings.set(timing.questionId, timing);
        }
        const seen = new Set<number>();
        for (const row of validRows(past)) {
            if (seen.has(row.questionId)) continue;
            seen.add(row.questionId);
            if (!isMiss(row)) continue;
            inspected++;
            const types: string[] = [];
            if (Array.isArray(row.mistakeTypes)) {
                for (const tag of row.mistakeTypes) {
                    const key = term(tag);
                    if (key && !types.includes(key)) types.push(key);
                }
            }
            const miss: IndexedMiss = {
                attempt: past, row, subject: subjectOf(row, past.examTitle), concept: term(row.concept),
                unit: term(row.unit), skill: term(row.skill), types,
            };
            if (past.examId === attempt.examId) add(byQuestion, row.questionId, miss);
            add(byConcept, miss.concept, miss);
            add(byUnit, miss.unit, miss);
            add(bySkill, miss.skill, miss);
            for (const type of miss.types) add(byMistakeType, type, miss);

            const timing = timings.get(row.questionId);
            for (const { rule, total, byCourse, byTag, inferredOnly } of patterns) {
                const value = (timing?.questionNumber === row.questionNumber ? timing[rule.field] : undefined)
                    ?? row[rule.field];
                if (value === undefined || !Number.isSafeInteger(value) || value < 0) continue;
                const { tag, course } = miss.subject;
                for (const count of [total, bucket(byCourse, course), tag ? bucket(byTag, tag) : bucket(inferredOnly, course)]) {
                    count.known++;
                    if (value >= rule.min) count.repeated++;
                }
            }
        }
    }

    function query(row: QuestionResult) {
        const matches: Match[] = [];
        const repeated: [string, number][] = [];
        if (!available || !belongsTo(attempt, row) || !isMiss(row)
            || (attempt.retake && (!Array.isArray(attempt.retake.questionIds)
                || !attempt.retake.questionIds.includes(row.questionId)))) {
            return { inspected: 0, matches, repeated, patterns: [] };
        }
        const subject = subjectOf(row, attempt.examTitle);
        const current = reviewSignals(attempt, row);
        const observed = patterns.flatMap(({ rule, total, byCourse, byTag, inferredOnly }) => {
            const count = rule.field === "revisitCount" ? current.visits : current.touches;
            if (count === undefined || !Number.isSafeInteger(count) || count < rule.min) return [];
            const { tag, course } = subject;
            const same = tag ? byTag.get(tag) : byCourse.get(course);
            const inferred = tag ? inferredOnly.get(course) : undefined;
            const unknown = byCourse.get("");
            const known = course ? (same?.known ?? 0) + (inferred?.known ?? 0) + (unknown?.known ?? 0) : total.known;
            const repeated = course ? (same?.repeated ?? 0) + (inferred?.repeated ?? 0) + (unknown?.repeated ?? 0) : total.repeated;
            return known ? [{ ...rule, active: true, known, repeated }] : [];
        });

        const concept = normalizeMistakeTag(row.concept);
        const unit = normalizeMistakeTag(row.unit);
        const skill = normalizeMistakeTag(row.skill);
        const prerequisites = labels(row.prerequisites);
        const types = labels(row.mistakeTypes);
        const candidates = new Set<IndexedMiss>();
        function include(bucket?: IndexedMiss[]) {
            if (!bucket) return;
            for (const miss of bucket) {
                if (compatible(subject, miss.subject)) candidates.add(miss);
            }
        }
        include(byQuestion.get(row.questionId));
        include(byConcept.get(concept));
        include(byUnit.get(unit));
        include(bySkill.get(skill));
        for (const key of prerequisites.keys()) include(byConcept.get(key));
        for (const key of types.keys()) include(byMistakeType.get(key));

        const conceptLabel = concept && "같은 개념 · " + row.concept?.trim();
        const skillLabel = skill && "같은 기능 · " + row.skill?.trim();
        const unitLabel = unit && "같은 단원 · " + row.unit?.trim();

        for (const miss of candidates) {
            const prior = miss.row;
            const reasons: string[] = [];
            let weight = 0;
            if (sameQuestionDefinition(prior, row)) {
                reasons.push("같은 시험 문항");
                weight += 10;
            }
            if (concept && concept === miss.concept) {
                reasons.push(conceptLabel);
                weight += 5;
            } else if (prerequisites.has(miss.concept)) {
                reasons.push("선수 개념 · " + prerequisites.get(miss.concept));
                weight += 4;
            }
            if (skill && skill === miss.skill) {
                reasons.push(skillLabel);
                weight += 3;
            }
            if (types.size && miss.types.length) {
                const shared = [];
                for (const [key, tag] of types) if (miss.types.includes(key)) shared.push(tag);
                if (shared.length) {
                    reasons.push("공통 오답 태그 · " + shared.join(", "));
                    weight += 2;
                }
            }
            if (unit && unit === miss.unit) {
                reasons.push(unitLabel);
                weight++;
            }
            if (weight) matches.push({ attempt: miss.attempt, row: prior, reasons, weight });
        }
        matches.sort((a, b) => b.weight - a.weight
            || finished.get(b.attempt.id)! - finished.get(a.attempt.id)!
            || a.row.questionNumber - b.row.questionNumber);
        const frequencies = new Map<string, number>();
        for (const { reasons } of matches) {
            for (const reason of reasons) frequencies.set(reason, (frequencies.get(reason) ?? 0) + 1);
        }
        for (const pair of frequencies) if (pair[1] > 1) repeated.push(pair);
        repeated.sort((a, b) => b[1] - a[1]);
        return { inspected, matches, repeated: repeated.slice(0, 3), patterns: observed };
    }
    return { query };
}

export function relatedMistakes(attempt: Attempt, row: QuestionResult, history: Attempt[]) {
    return buildRelatedMistakeIndex(attempt, history).query(row);
}

export function reviewSignals(attempt: Attempt, row: QuestionResult) {
    const timing = Array.isArray(attempt.questionTimings) ? attempt.questionTimings.find(item =>
        item?.questionId === row.questionId && item.questionNumber === row.questionNumber) : undefined;
    const seconds = timing?.totalTimeSec ?? row.timeSec;
    const visits = timing?.revisitCount ?? row.revisitCount;
    // The solve UI counts the first selection as well as changes and clears.
    const touches = timing?.answerChangeCount ?? row.answerChangeCount;
    const hints: string[] = [];
    if (row.status === "unanswered") {
        hints.push(touches ? "선택 후 답이 비었습니다. 답을 지운 뒤 다시 입력했는지 확인하세요."
            : "미응답입니다. 문제에 접근했는지, 시간이 부족했는지 확인하세요.");
    }
    if (touches && touches > 1) hints.push(row.answerType === "numeric"
        ? "단답형은 숫자를 입력하는 중간 과정도 기록됩니다. 마지막 입력값을 필기와 대조하세요."
        : "답을 여러 번 조작했습니다. 마지막 선택의 근거를 풀이와 대조하세요.");
    if (visits) hints.push("문항에 다시 왔습니다. 처음 풀이와 재검토 때 달라진 조건을 확인하세요.");
    if (row.expectedTimeSec && seconds !== undefined && seconds > row.expectedTimeSec) {
        hints.push("예상 시간을 넘겼습니다. 풀이 중 오래 걸린 단계를 짚어 보세요.");
    }
    return { timing, seconds, visits, touches, hints };
}
