import type { Attempt, QuestionResult, QuestionTiming } from "@/types/omr";
import { canonicalUtcTimestampMicrosecondKey } from "../canonicalCollectionContract";
import { buildCanonicalQuestionResultEvidence } from "../canonicalQuestionResultManifest";
import { isMiss } from "../mistakeHistory";
import { resolveAttemptGrading } from "../premiumAnalytics";
import { canonicalQuestionIdFor } from "../questionBank";
import { MAX_EVENTS_PER_QUESTION, validSolutionEvents } from "../solutionEvents";
import { subjectGuide, type InkSubject } from "./coaching";
import { resolveInkSubject } from "./resolveSubject";

type Subject = Exclude<InkSubject, "other">;
type Match = { attempt: Attempt; row: QuestionResult };
type Observation = { row: QuestionResult; subject: Subject; earlier: number; key: string };
type AnswerPattern = { observation: string; prompt: string; matches: Match[] };
type Example = { finished: string; match: Match };
type Bucket = { exams: Set<string>; recent: Example[] };

function validId(value?: string): value is string {
    return typeof value === "string" && !!value && value.trim() === value && !/^guest:/i.test(value);
}

function registered(record: Attempt) {
    return record.status === "completed" && record.identityType === "registered" && !record.guestId
        && validId(record.id) && validId(record.examId) && validId(record.organizationId)
        && validId(record.studentId) && validId(record.studentProfileId)
        && !record.questionResultsSource && !!record.questionResultsFullEvidenceHash
        && (!record.retake || (record.retake.mode === "wrong" && validId(record.retake.sourceAttemptId)
            && record.retake.sourceAttemptId !== record.id));
}

// Events are device observations. Check them against the sealed aggregate and
// final answer, and never treat the digits of an unfinished number as choices.
function earlierChoice(row: QuestionResult, timing: QuestionTiming) {
    const events = timing.events;
    if (row.answerType !== undefined || !isMiss(row) || !row.correctAnswer || row.correctAnswer > 5
        || timing.questionNumber !== row.questionNumber || timing.answerChangeCount !== row.answerChangeCount
        || timing.lastAnsweredAt !== row.answeredAt || !validSolutionEvents(events, 5)) return;
    let selected: number | undefined;
    let cleared: number | undefined;
    let sawKey = false;
    let edits = 0;
    let lastEdit = 0;
    for (let i = 0; i < events.length; i++) {
        const event = events[i];
        if (i && event.at < events[i - 1].at) return;
        if (event.kind === "visit") continue;
        if (event.kind === "answer") {
            if (selected === event.value) return; // reselecting the same choice clears it
            selected = event.value;
            if (selected === row.correctAnswer) sawKey = true;
        } else {
            if (selected === undefined) return;
            cleared = selected;
            selected = undefined;
        }
        edits++;
        lastEdit = event.at;
    }
    if (selected !== row.selectedAnswer || edits < 2 || edits > timing.answerChangeCount
        || (events.length < MAX_EVENTS_PER_QUESTION && edits !== timing.answerChangeCount)
        || (row.answeredAt !== undefined && Date.parse(row.answeredAt) !== lastEdit)) return;
    return row.status === "unanswered" ? cleared : sawKey ? row.correctAnswer : undefined;
}

function observations(record: Attempt, wanted?: ReadonlySet<string>): Observation[] {
    const rows = record.questionResults;
    const timings = record.questionTimings;
    if (!Array.isArray(rows) || !rows.length || rows.length > 500
        || !Array.isArray(timings) || !timings.length || timings.length > rows.length
        || !record.answers || !timings.some(timing => timing?.answerChangeCount >= 2 && timing.events?.length)) return [];
    const byId = new Map<number, QuestionTiming>();
    const numbers = new Set<number>();
    for (const timing of timings) {
        if (!timing || byId.has(timing.questionId) || numbers.has(timing.questionNumber)) return [];
        byId.set(timing.questionId, timing);
        numbers.add(timing.questionNumber);
    }
    numbers.clear();
    const found: Observation[] = [];
    for (const row of rows) {
        if (!row || numbers.has(row.questionNumber)) return [];
        numbers.add(row.questionNumber);
        const timing = byId.get(row.questionId);
        if (!timing || timing.answerChangeCount < 2
            || row.selectedAnswer !== record.answers[row.questionId]
            || row.canonicalQuestionId !== canonicalQuestionIdFor(record.examId, row.questionId)
            || row.retakeSourceAttemptId !== record.retake?.sourceAttemptId || row.retakeMode !== record.retake?.mode) continue;
        const earlier = earlierChoice(row, timing);
        if (!earlier) continue;
        const subject = resolveInkSubject(row, record.examTitle);
        const key = subject + ":" + row.status;
        if (subject !== "other" && (!wanted || wanted.has(key))) found.push({ row, subject, key, earlier });
    }
    // One full verification per relevant submission, none for ordinary visits,
    // numeric answers, unrelated subjects or submissions with no matching edits.
    if (!found.length) return [];
    const grading = resolveAttemptGrading({
        id: record.examId, title: record.examTitle, createdAt: record.startedAt, questions: [],
    }, record);
    return grading.source === "canonical_submission" ? found : [];
}

const checkChoices: Record<Subject, string> = {
    math: "두 선택지의 값을 문제의 조건에 각각 대입해 보세요. 어느 조건에서 결과가 달라지나요?",
    korean: "두 선지를 가르는 표현을 표시하고, 각 표현의 근거를 지문에서 찾아보세요.",
    english: "두 보기를 구분하는 영어 표현을 찾고, 앞뒤 문장이 어느 선택을 뒷받침하는지 확인해 보세요.",
};

function describe({ row, subject, earlier }: Observation, { exams, recent }: Bucket): AnswerPattern {
    const name = subjectGuide(subject).name;
    const past = `이전 ${name} 시험 ${exams.size}개에서도`;
    const matches = recent.map(item => item.match);
    if (row.status === "unanswered") return {
        observation: `이번 문항에서 ${earlier}번을 지운 뒤 미응답으로 제출했어요. ${past} 답을 지우고 빈칸으로 남긴 문항이 있어요.`,
        prompt: "답을 지우기 전에 어떤 근거로 그 보기를 골랐나요? 다시 확인할 조건을 하나 적고 제출 전 빈칸을 점검해 보세요.",
        matches,
    };
    return {
        observation: `이번 문항에서 정답인 ${earlier}번을 선택한 뒤 ${row.selectedAnswer}번을 제출했어요. ${past} 정답을 골랐다가 오답을 제출한 문항이 있어요.`,
        prompt: checkChoices[subject],
        matches,
    };
}

function newestFirst(a: Example, b: Example) {
    return b.finished.localeCompare(a.finished) || a.match.attempt.id.localeCompare(b.match.attempt.id)
        || a.match.row.questionNumber - b.match.row.questionNumber;
}

// Keep just the two most recent papers. Multiple misses and retakes of one
// paper contribute a single example and one exam to the count.
function addExample({ exams, recent }: Bucket, example: Example) {
    const id = example.match.attempt.examId;
    exams.add(id);
    const duplicate = recent.findIndex(item => item.match.attempt.examId === id);
    if (duplicate !== -1) {
        if (newestFirst(example, recent[duplicate]) >= 0) return;
        recent.splice(duplicate, 1);
    }
    recent.push(example);
    recent.sort(newestFirst);
    if (recent.length > 2) recent.pop();
}

/** Teacher-only, in-memory index. Rebuild for each immutable history snapshot. */
export function buildAnswerPatternIndex(attempt: Attempt, history: readonly Attempt[]) {
    const start = canonicalUtcTimestampMicrosecondKey(attempt.startedAt);
    const finish = canonicalUtcTimestampMicrosecondKey(attempt.finishedAt);
    const current = history.length && registered(attempt) && start && finish > start ? observations(attempt) : [];
    const buckets = new Map<string, Bucket>();
    for (const item of current) buckets.set(item.key, { exams: new Set(), recent: [] });
    const wanted = new Set(buckets.keys());
    const records = new Map<string, Attempt | null>();
    for (const past of current.length ? history : []) {
        if (!past || past.id === attempt.id) continue;
        // Repeated references are harmless. Conflicting copies of the same
        // submission cannot be reconciled from a digest that excludes events.
        records.set(past.id, records.has(past.id) && records.get(past.id) !== past ? null : past);
    }
    for (const prior of records.values()) {
        if (!prior || !registered(prior) || prior.examId === attempt.examId
            || prior.organizationId !== attempt.organizationId || prior.studentProfileId !== attempt.studentProfileId
            || prior.studentId !== attempt.studentId || prior.retake?.sourceAttemptId === attempt.id
            || attempt.retake?.sourceAttemptId === prior.id) continue;
        const began = canonicalUtcTimestampMicrosecondKey(prior.startedAt);
        const ended = canonicalUtcTimestampMicrosecondKey(prior.finishedAt);
        if (!began || ended <= began || ended >= start) continue;
        for (const { row, key } of observations(prior, wanted)) {
            const bucket = buckets.get(key);
            if (bucket) addExample(bucket, { finished: ended, match: { attempt: prior, row } });
        }
    }
    const answers = new Map<number, { row: QuestionResult; pattern: AnswerPattern }>();
    for (const item of current) {
        const bucket = buckets.get(item.key);
        if (bucket?.exams.size) answers.set(item.row.questionId, { row: item.row, pattern: describe(item, bucket) });
    }
    return {
        query(row: QuestionResult): AnswerPattern | null {
            const match = answers.get(row.questionId);
            if (!match) return null;
            if (row !== match.row) {
                try {
                    const digest = (value: QuestionResult) => buildCanonicalQuestionResultEvidence(attempt, [value]).questionResultsFullEvidenceHash;
                    if (digest(row) !== digest(match.row)) return null;
                } catch { return null; }
            }
            return match.pattern;
        },
    };
}

export function findAnswerPattern(attempt: Attempt, row: QuestionResult, history: readonly Attempt[]) {
    return buildAnswerPatternIndex(attempt, history).query(row);
}
