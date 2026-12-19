import { describe, expect, it } from "vitest";
import { INITIAL_OPERATIONS_LIMITS } from "@/lib/initialOperationsPolicy";
import { attemptToSupabaseRow, examToSupabaseRow } from "@/lib/omrPersistence";
import type { StudentServerSession } from "@/lib/studentServerSession";
import type { Attempt, Exam } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import {
    listStudentAttemptsWithGateway,
    loadStudentAttemptWithGateway,
    type StudentAttemptReadGatewayClient,
} from "./studentAttemptReadGateway";
import { studentTrustedOfficialReviewFromUnknown } from "@/lib/studentAttemptHistoryContract";
import { buildServerAttempt } from "@/lib/studentExamServerGrading";

const session: StudentServerSession = {
    audience: "omr-student",
    schemaVersion: 2,
    version: 2,
    kind: "student",
    organizationId: "org-1",
    studentId: "student-1",
    name: "학생 1",
    studentName: "학생 1",
    identityType: "registered",
    issuedAt: 1_000,
    expiresAt: 99_000,
};

const attempt: Attempt = {
    id: "attempt-1",
    examId: "exam-1",
    examTitle: "공식 시험",
    organizationId: "org-1",
    studentProfileId: "student-1",
    studentId: "student-1",
    studentName: "학생 1",
    identityType: "registered",
    startedAt: "2026-07-14T00:00:00.000Z",
    finishedAt: "2026-07-14T01:00:00.000Z",
    score: 5,
    totalScore: 10,
    answers: { 1: 3, 2: 2 },
    drawingsRef: {
        store: "remote",
        key: "asset-handwriting-1",
        organizationId: "org-1",
        kind: "attempt_handwriting",
        attemptId: "attempt-1",
        mimeType: "application/json",
        size: 512,
        updatedAt: "2026-07-14T01:00:01.000Z",
    },
    status: "completed",
    questionResults: [
        {
            schemaVersion: 1,
            attemptId: "attempt-1",
            examId: "exam-1",
            examTitle: "공식 시험",
            studentName: "학생 1",
            studentId: "student-1",
            identityType: "registered",
            questionId: 1,
            questionNumber: 1,
            score: 5,
            earnedScore: 5,
            selectedAnswer: 3,
            correctAnswer: 3,
            status: "correct",
            isCorrect: true,
            isWrong: false,
            isUnanswered: false,
            concept: "교사용 비밀 개념",
            finishedAt: "2026-07-14T01:00:00.000Z",
        },
        {
            schemaVersion: 1,
            attemptId: "attempt-1",
            examId: "exam-1",
            examTitle: "공식 시험",
            studentName: "학생 1",
            studentId: "student-1",
            identityType: "registered",
            questionId: 2,
            questionNumber: 2,
            score: 5,
            earnedScore: 0,
            selectedAnswer: 2,
            correctAnswer: 1,
            status: "wrong",
            isCorrect: false,
            isWrong: true,
            isUnanswered: false,
            finishedAt: "2026-07-14T01:00:00.000Z",
        },
    ],
};

const exam: Exam = {
    id: "exam-1",
    title: "공식 시험",
    organizationId: "org-1",
    createdAt: "2026-07-13T00:00:00.000Z",
    answerKeyPdf: "data:application/pdf;base64,secret-answer-key",
    questions: [
        { id: 1, number: 1, answer: 3, score: 5, choices: 4, explanation: "비밀 해설", tags: { concept: "교사용 비밀 개념" } },
        { id: 2, number: 2, answer: 1, score: 5, choices: 4 },
    ],
};

function attemptListRow(item: Attempt) {
    const row = { ...attemptToSupabaseRow(item) };
    Reflect.deleteProperty(row, "payload");
    return {
        ...row,
        exam_title: item.examTitle,
        guest_id: item.guestId,
        answers: item.answers,
        question_results: item.questionResults,
        question_timings: item.questionTimings,
        focus_loss_events: item.focusLossEvents,
        student_questions: item.studentQuestions,
        auto_submitted: item.autoSubmitted,
        tab_foci_lost_count: item.tabFociLostCount,
        drawings_ref: item.drawingsRef,
        handwriting: item.handwriting,
        handwriting_archived: item.handwritingArchived,
        handwriting_plan: item.handwritingPlan,
        drawing_page_count: item.drawingPageCount,
        drawing_stroke_count: item.drawingStrokeCount,
        question_drawings: item.questionDrawings,
        retake: item.retake,
    };
}

function mockClient(options: {
    attemptRows?: unknown[];
    singleAttempt?: unknown;
    examRow?: unknown;
} = {}) {
    const calls: Array<{
        table: string;
        filters: Array<[string, string]>;
        mode: "list" | "single";
        afterId?: string;
        limit?: number;
        orders?: Array<[string, { ascending: boolean }]>;
        sequence?: Array<[string, ...unknown[]]>;
    }> = [];
    const client: StudentAttemptReadGatewayClient = {
        from(table) {
            return {
                select() {
                    const filters: Array<[string, string]> = [];
                    let afterId = "";
                    const orders: Array<[string, { ascending: boolean }]> = [];
                    const sequence: Array<[string, ...unknown[]]> = [];
                    const query = {
                        eq(column: string, value: string) {
                            filters.push([column, value]);
                            sequence.push(["eq", column, value]);
                            return query;
                        },
                        gt(column: string, value: string) {
                            afterId = value;
                            sequence.push(["gt", column, value]);
                            return query;
                        },
                        order(column: string, orderOptions: { ascending: boolean }) {
                            orders.push([column, orderOptions]);
                            sequence.push(["order", column, orderOptions]);
                            return query;
                        },
                        async limit(value: number) {
                            sequence.push(["limit", value]);
                            calls.push({ table, filters: [...filters], mode: "list", afterId, limit: value, orders: [...orders], sequence: [...sequence] });
                            const rows = options.attemptRows ?? [attemptListRow(attempt)];
                            const selected = rows.filter(row => (row as { id?: string }).id! > afterId).slice(0, value);
                            return { data: selected, error: null };
                        },
                        async maybeSingle() {
                            calls.push({ table, filters: [...filters], mode: "single" });
                            if (table === "omr_exams") {
                                return { data: options.examRow === undefined ? examToSupabaseRow(exam) : options.examRow, error: null };
                            }
                            return {
                                data: options.singleAttempt === undefined ? attemptToSupabaseRow(attempt) : options.singleAttempt,
                                error: null,
                            };
                        },
                    };
                    return query;
                },
            };
        },
    };
    return { client, calls };
}

describe("student attempt read gateway", () => {
    it("restores premium retake comparisons from the signed owner's submitted rows on a fresh device", async () => {
        const start = "2026-07-15T01:00:00.000Z";
        const end = "2026-07-15T02:00:00.000Z";
        const source = buildServerAttempt({
            examId: exam.id, submissionId: "s", answers: { 1: 2, 2: 1 }, startedAt: start,
        }, exam, session, "source", end);
        const retake = buildServerAttempt({
            examId: exam.id, submissionId: "r", answers: { 1: 3 }, startedAt: end,
            retake: { mode: "wrong", questionIds: [1], sourceAttemptId: source.id, createdAt: end },
        }, exam, session, "retake", "2026-07-15T02:05:00.000Z");
        const history = mockClient({ attemptRows: [attemptListRow(retake), attemptListRow(source)] });
        const comparison = await listStudentAttemptsWithGateway(history.client, session, true);
        expect(comparison).toMatchObject({ status: "loaded", comparableRetakeIds: [retake.id] });
        expect(JSON.stringify(comparison)).not.toContain("correctAnswer");
        const forRetake = mockClient({ singleAttempt: attemptToSupabaseRow(retake), attemptRows: [attemptListRow(source)] });
        const redoDetail = await loadStudentAttemptWithGateway(forRetake.client, retake.id, session, async () => true);
        expect(redoDetail).toMatchObject({ status: "loaded", detail: { recovery: {
            sourceScorePercent: 0, retake: { targetCount: 1, recoveredCount: 1, recoveryRate: 100 },
        } } });
        expect(forRetake.calls.at(-1)?.filters).toEqual(expect.arrayContaining([
            ["organization_id", session.organizationId], ["student_profile_id", session.studentId], ["student_id", session.studentId],
            ["status", "completed"], ["exam_id", exam.id], ["id", source.id],
        ]));
        const forSource = mockClient({ singleAttempt: attemptToSupabaseRow(source), attemptRows: [attemptListRow(retake)] });
        const original = await loadStudentAttemptWithGateway(forSource.client, source.id, session, async () => true);
        expect(original).toMatchObject({ detail: { recovery: { source: { recoveredQuestionIds: [1], unrecoveredQuestionIds: [] } } } });
        expect(forSource.calls.at(-1)?.filters).toContainEqual(["retake_source_attempt_id", source.id]);
        const free = await loadStudentAttemptWithGateway(forRetake.client, retake.id, session, async () => false);
        expect(free.status === "loaded" && free.detail.recovery).toBeUndefined();
        expect(forRetake.calls.filter(call => call.mode === "list")).toHaveLength(1);
    });

    function sealedPostgresListRow(startedAt = "2026-07-14T00:00:00.123456+00:00", finishedAt = "2026-07-14T00:10:00.123Z") {
        const completed = buildServerAttempt({
            examId: exam.id,
            submissionId: "history-timestamp-ticket",
            answers: { 1: 3, 2: 1 },
            startedAt,
        }, exam, session, "attempt-history-timestamps", finishedAt);
        return {
            ...attemptListRow(completed),
            started_at: "2026-07-14T00:00:00.123456+00:00",
            finished_at: "2026-07-14T00:10:00.123+00:00",
            grading_started_at: completed.startedAt,
            grading_finished_at: completed.finishedAt,
        };
    }

    it("verifies sealed history using original timestamp strings after PostgreSQL formats the same instants", async () => {
        const row = JSON.parse(JSON.stringify(sealedPostgresListRow()));
        const { client } = mockClient({ attemptRows: [row] });

        const result = await listStudentAttemptsWithGateway(client, session);

        expect(result).toMatchObject({
            status: "loaded",
            attempts: [{ id: "attempt-history-timestamps", score: 10, totalScore: 10,
                startedAt: "2026-07-14T00:00:00.123456+00:00", finishedAt: "2026-07-14T00:10:00.123Z" }],
        });
        expect(JSON.stringify(result)).not.toMatch(/correctAnswer|questionResults(?:DefinitionManifest|FullEvidence)Hash/);
    });

    it.each([
        {
            signedStart: "2026-07-14T03:00:00.123456+09:00", databaseStart: "2026-07-13T18:00:00.123456Z",
            signedEnd: "2026-07-13T18:10:00.123Z", databaseEnd: "2026-07-14T03:10:00.123000+09:00",
        },
        {
            signedStart: "2025-12-31T23:55:00.123456-03:30", databaseStart: "2026-01-01T03:25:00.123456+00:00",
            signedEnd: "2026-01-01T00:05:00.123-03:30", databaseEnd: "2026-01-01T03:35:00.123Z",
        },
    ])("reads equivalent database offsets while preserving the signed strings", async ({ signedStart, databaseStart, signedEnd, databaseEnd }) => {
        const row = { ...sealedPostgresListRow(signedStart, signedEnd), started_at: databaseStart, finished_at: databaseEnd };
        const { client } = mockClient({ attemptRows: [row] });
        await expect(listStudentAttemptsWithGateway(client, session)).resolves.toMatchObject({
            status: "loaded", attempts: [{ startedAt: signedStart, finishedAt: signedEnd, score: 10 }],
        });
    });

    it.each([
        { field: "grading_started_at", value: "2026-07-14T00:00:00.123457+00:00" },
        { field: "grading_finished_at", value: "2026-07-14T00:10:00.123001Z" },
        { field: "finished_at", value: "2026-07-14T00:10:00.123001+00:00" },
        { field: "grading_finished_at", value: "not-a-timestamp" },
        { field: "started_at", value: "2026-07-14T09:00:00.123457+09:00" },
        { field: "started_at", value: "2026-07-14T09:00:00.123456+08:60" },
        { field: "started_at", value: "2026-07-15T00:00:00.123456+24:00" },
        { field: "started_at", value: "2026-07-14T00:00:00.123456-00:00" },
        { field: "started_at", value: "2026-07-14T09:00:00.123456+0900" },
        { field: "started_at", value: "2026-07-14T09:00:00.1234560+09:00" },
        { field: "grading_started_at", value: "2026-07-14T09:00:00.123456+09:00" },
    ])("rejects a mismatched or malformed projected $field without weakening evidence", async ({ field, value }) => {
        const row = { ...sealedPostgresListRow(), [field]: value };
        const { client } = mockClient({ attemptRows: [JSON.parse(JSON.stringify(row))] });

        await expect(listStudentAttemptsWithGateway(client, session)).resolves.toEqual({
            status: "service_unavailable", error: "Invalid scoped student attempt",
        });
    });

    it("rejects a nonexistent local calendar date even when Date.parse rolls it onto the signed instant", async () => {
        const row = {
            ...sealedPostgresListRow("2026-03-01T00:00:00Z", "2026-03-01T00:10:00Z"),
            started_at: "2026-02-29T09:00:00+09:00",
            finished_at: "2026-03-01T09:10:00+09:00",
        };
        const { client } = mockClient({ attemptRows: [row] });
        await expect(listStudentAttemptsWithGateway(client, session)).resolves.toEqual({
            status: "service_unavailable", error: "Invalid scoped student attempt",
        });
    });

    it("lists only completed attempts scoped by both HttpOnly-session organization and student", async () => {
        const { client, calls } = mockClient();
        const result = await listStudentAttemptsWithGateway(client, session);
        expect(result.status).toBe("loaded");
        expect(calls[0].filters).toEqual(expect.arrayContaining([
            ["organization_id", "org-1"],
            ["student_profile_id", "student-1"],
            ["student_id", "student-1"],
            ["status", "completed"],
        ]));
        expect(calls[0].limit).toBe(INITIAL_OPERATIONS_LIMITS.listPageSize);
        expect(calls[0].orders).toEqual([
            ["id", { ascending: true }],
        ]);
        expect(calls[0].sequence).toEqual([
            ["eq", "organization_id", "org-1"],
            ["eq", "student_profile_id", "student-1"],
            ["eq", "student_id", "student-1"],
            ["eq", "status", "completed"],
            ["order", "id", { ascending: true }],
            ["limit", INITIAL_OPERATIONS_LIMITS.listPageSize],
        ]);
        const serialized = JSON.stringify(result);
        expect(serialized).not.toContain("correctAnswer");
        expect(serialized).not.toContain("교사용 비밀 개념");
        expect(serialized).not.toContain("secret-answer-key");
    });

    it("reads no further than the student attempt ceiling plus one and fails loudly on overflow", async () => {
        const rows = Array.from({ length: INITIAL_OPERATIONS_LIMITS.studentAttempts + 1 }, (_, index) => attemptListRow({
            ...attempt,
            id: `attempt-${String(index).padStart(4, "0")}`,
        }));
        const { client, calls } = mockClient({ attemptRows: rows });

        await expect(listStudentAttemptsWithGateway(client, session)).resolves.toEqual({
            status: "service_unavailable",
            error: "initial_capacity_exceeded",
        });
        const pages = calls.filter(call => call.mode === "list");
        expect(pages.map(call => call.afterId)).toEqual(["", "attempt-0249"]);
        expect(pages.map(call => call.limit)).toEqual([INITIAL_OPERATIONS_LIMITS.listPageSize, 1]);
        expect(pages.reduce((sum, call) => sum + (call.limit || 0), 0)).toBe(INITIAL_OPERATIONS_LIMITS.studentAttempts + 1);
    });

    it("does not skip the next student attempt when an earlier id disappears between pages", async () => {
        const mutableRows = Array.from({ length: INITIAL_OPERATIONS_LIMITS.studentAttempts }, (_, index) => {
            const id = `attempt-${String(index).padStart(4, "0")}`;
            return attemptListRow({
                ...attempt,
                id,
                questionResults: attempt.questionResults?.map(result => ({ ...result, attemptId: id })),
            });
        });
        let dataset = [...mutableRows];
        let page = 0;
        const calls: string[] = [];
        const client = {
            from() {
                let afterId = "";
                const query = {
                    eq() { return query; },
                    gt(_column: string, value: string) { afterId = value; calls.push(value); return query; },
                    order() { return query; },
                    async limit(value: number) {
                        const selected = dataset.filter(row => row.id > afterId).slice(0, value);
                        page += 1;
                        if (page === 1) dataset = dataset.filter(row => row.id !== "attempt-0000");
                        return { data: selected, error: null };
                    },
                };
                return { select: () => query };
            },
        } as unknown as StudentAttemptReadGatewayClient;

        const result = await listStudentAttemptsWithGateway(client, session);
        expect(result.status).toBe("loaded");
        if (result.status === "loaded") {
            expect(result.attempts).toHaveLength(INITIAL_OPERATIONS_LIMITS.studentAttempts);
            expect(new Set(result.attempts.map(item => item.id)).size).toBe(result.attempts.length);
            expect(calls).toEqual(["attempt-0249"]);
        }
    });

    it("returns post-submit answers, explanations, and the owned remote handwriting ref only in detail", async () => {
        const exactRows = (attempt.questionResults || []).map(result => ({
            ...result,
            organizationId: attempt.organizationId,
            studentProfileId: attempt.studentProfileId,
        }));
        const sealedAttempt = {
            ...attempt,
            questionResults: exactRows,
            ...buildCanonicalQuestionResultEvidence(attempt, exactRows),
        };
        const { client, calls } = mockClient({ singleAttempt: attemptToSupabaseRow(sealedAttempt) });
        const result = await loadStudentAttemptWithGateway(client, "attempt-1", session);
        expect(result).toMatchObject({
            status: "loaded",
            detail: {
                attempt: {
                    score: 5,
                    questionResults: [
                        { questionId: 1, selectedAnswer: 3, status: "correct" },
                        { questionId: 2, selectedAnswer: 2, status: "wrong" },
                    ],
                },
                exam: {
                    id: "exam-1",
                    questions: [
                        { id: 1, answer: 3, explanation: "비밀 해설" },
                        { id: 2, answer: 1 },
                    ],
                },
                handwritingRef: {
                    store: "remote",
                    key: "asset-handwriting-1",
                    organizationId: "org-1",
                    kind: "attempt_handwriting",
                    attemptId: "attempt-1",
                },
                retakeEligibleQuestionIds: [2],
            },
        });
        expect(calls[0].filters).toContainEqual(["id", "attempt-1"]);
        expect(calls[1].filters).toEqual(expect.arrayContaining([
            ["organization_id", "org-1"],
            ["id", "exam-1"],
        ]));
        const serialized = JSON.stringify(result);
        expect(serialized).toContain('"answer":3');
        expect(serialized).toContain("비밀 해설");
        expect(serialized).not.toContain("secret-answer-key");
        expect(serialized).not.toMatch(/questionResults(?:DefinitionManifest|FullEvidence)Hash/);
    });

    it("compares automatic weights at row precision and keeps a partial retake scoped to its submitted rows", async () => {
        const paper: Exam = { ...exam, questions: [1, 2, 3].map(id => ({
            id, number: id, answer: 1, explanation: "해설 " + id,
        })) };
        const original = buildServerAttempt({
            examId: paper.id, submissionId: "full", answers: { 1: 1, 2: 3 }, startedAt: attempt.startedAt,
        }, paper, session, "original", attempt.finishedAt);
        const retake = buildServerAttempt({
            examId: paper.id, submissionId: "retry", answers: { 2: 1 }, startedAt: attempt.finishedAt,
            retake: { mode: "wrong", questionIds: [2, 3], sourceAttemptId: original.id, createdAt: attempt.finishedAt },
        }, paper, session, "retake", "2026-07-14T01:10:00.000Z");
        const read = async (record: Attempt, current = paper) => {
            const { client } = mockClient({
                singleAttempt: attemptToSupabaseRow(record), examRow: examToSupabaseRow(current),
                attemptRows: [attemptListRow(original)],
            });
            const result = await loadStudentAttemptWithGateway(client, record.id, session, async () => !!record.retake);
            if (result.status !== "loaded") throw new Error(result.status);
            return result.detail;
        };
        expect(original).toMatchObject({ totalScore: 100, score: 33.33 });
        expect(original.questionResults!.map(row => row.score)).toEqual([33.33, 33.33, 33.33]);
        const full = await read(original);
        expect(full.retakeEligibleQuestionIds).toEqual([2, 3]);
        expect(full.trustedReview?.questions.map(q => q.explanation)).toEqual(["해설 1", "해설 2", "해설 3"]);
        expect(retake).toMatchObject({ totalScore: 66.67, score: 33.33 });
        expect(retake.questionResults!.map(row => row.score)).toEqual([33.33, 33.33]);
        const partial = await read(retake);
        expect(partial.trustedReview?.questions.map(q => q.explanation)).toEqual(["해설 2", "해설 3"]);
        expect(partial.recovery?.retake).toMatchObject({ targetCount: 2, recoveredCount: 1, recoveryRate: 50 });
        expect(partial.retakeEligibleQuestionIds).toBeUndefined();
        const edited = await read(original, {
            ...paper, questions: paper.questions.map(q => q.id === 2 ? { ...q, score: 4 } : q),
        });
        expect(edited.retakeEligibleQuestionIds).toBeUndefined();
        expect(edited.trustedReview?.questions[1]).not.toHaveProperty("explanation");
    });

    it("preserves a previously sealed 50/100 retake when the full paper now has four automatic weights", async () => {
        const paper: Exam = { ...exam, questions: [1, 2, 3, 4].map(id => ({
            id, number: id, answer: 1, explanation: "현재 해설",
        })) };
        // Older grading passed just the assigned questions into the equal split.
        const submitted = buildServerAttempt({
            examId: paper.id, submissionId: "historic", answers: { 2: 1, 3: 2 }, startedAt: attempt.startedAt,
            retake: { mode: "wrong", questionIds: [2, 3], sourceAttemptId: "original", createdAt: attempt.startedAt },
        }, { ...paper, questions: paper.questions.slice(1, 3) }, session, "historical", attempt.finishedAt);
        const { client } = mockClient({ singleAttempt: attemptToSupabaseRow(submitted), examRow: examToSupabaseRow(paper) });
        const result = await loadStudentAttemptWithGateway(client, submitted.id, session);
        if (result.status !== "loaded") throw new Error(result.status);
        expect(result.detail.trustedReview).toMatchObject({
            gradingSource: "canonical_submission",
            scoreSummary: { earnedScore: 50, totalScore: 100, scorePercent: 50 },
            questionResults: [{ questionId: 2, score: 50 }, { questionId: 3, score: 50 }],
        });
        expect(result.detail.retakeEligibleQuestionIds).toBeUndefined();
        expect(result.detail.exam.questions.some(q => q.explanation)).toBe(false);
    });

    it("does not merge an explanation from an edited incompatible current definition", async () => {
        const editedExam = examToSupabaseRow({
            ...exam,
            questions: [
                { ...exam.questions[0], answer: 4, explanation: "현재 해설" },
            ],
        });
        const { client } = mockClient({ examRow: editedExam });

        const result = await loadStudentAttemptWithGateway(client, "attempt-1", session);

        expect(result).toMatchObject({
            status: "loaded",
            detail: {
                exam: {
                    questions: [
                        { id: 1, number: 1, answer: 3 },
                        { id: 2, number: 2, answer: 1 },
                    ],
                },
            },
        });
        if (result.status === "loaded") {
            expect(result.detail.exam.questions[0]).not.toHaveProperty("explanation");
        }
    });

    it("suppresses a current explanation when any immutable submitted PDF definition field changed", async () => {
        const submittedRows = (attempt.questionResults || []).map((result, index) => ({
            ...result,
            organizationId: attempt.organizationId,
            studentProfileId: attempt.studentProfileId,
            ...(index === 0 ? {
                pdfLocation: { page: 1, x: 0.1, y: 0.2 },
                pdfRegion: { page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                passagePdfRegions: [{ page: 2, x: 0.2, y: 0.3, width: 0.4, height: 0.5 }],
            } : {}),
        }));
        const submittedAttempt: Attempt = {
            ...attempt,
            questionResults: submittedRows,
            ...buildCanonicalQuestionResultEvidence(attempt, submittedRows),
        };
        const current = {
            ...exam,
            questions: exam.questions.map((question, index) => index === 0 ? {
                ...question,
                pdfLocation: { page: 1, x: 0.1, y: 0.2 },
                pdfRegion: { page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                passagePdfRegions: [{ page: 2, x: 0.2, y: 0.3, width: 0.4, height: 0.6 }],
                explanation: "편집 후 해설",
            } : question),
        };
        const { client } = mockClient({
            singleAttempt: attemptToSupabaseRow(submittedAttempt),
            examRow: examToSupabaseRow(current),
        });

        const result = await loadStudentAttemptWithGateway(client, "attempt-1", session);

        expect(result.status).toBe("loaded");
        if (result.status === "loaded") {
            expect(result.detail.exam.questions[0]).not.toHaveProperty("explanation");
            expect(result.detail.trustedReview).toBeDefined();
            expect(result.detail.trustedReview!.questions[0]).not.toHaveProperty("explanation");
        }
    });

    it("suppresses a current explanation when the displayed choice-count definition changed", async () => {
        const exactRows = (attempt.questionResults || []).map(result => ({
            ...result,
            organizationId: attempt.organizationId,
            studentProfileId: attempt.studentProfileId,
        }));
        const sealedAttempt: Attempt = {
            ...attempt,
            questionResults: exactRows,
            ...buildCanonicalQuestionResultEvidence(attempt, exactRows),
        };
        const editedChoices: Exam = {
            ...exam,
            questions: exam.questions.map((question, index) => index === 0
                ? { ...question, choices: 5, explanation: "선택지 편집 후 해설" }
                : question),
        };
        const { client } = mockClient({
            singleAttempt: attemptToSupabaseRow(sealedAttempt),
            examRow: examToSupabaseRow(editedChoices),
        });

        const result = await loadStudentAttemptWithGateway(client, attempt.id, session);

        expect(result.status).toBe("loaded");
        if (result.status === "loaded") {
            expect(result.detail.trustedReview).toBeDefined();
            expect(result.detail.trustedReview!.questions[0]).not.toHaveProperty("explanation");
        }
    });

    it("returns a trusted hash-free review projection that the page can render directly", async () => {
        const exactRows = (attempt.questionResults || []).map(result => ({
            ...result,
            organizationId: attempt.organizationId,
            studentProfileId: attempt.studentProfileId,
        }));
        const sealedAttempt = {
            ...attempt,
            questionResults: exactRows,
            ...buildCanonicalQuestionResultEvidence(attempt, exactRows),
        };
        const { client } = mockClient({ singleAttempt: attemptToSupabaseRow(sealedAttempt) });

        const result = await loadStudentAttemptWithGateway(client, attempt.id, session);

        expect(result).toMatchObject({
            status: "loaded",
            detail: {
                trustedReview: {
                    gradingSource: "canonical_submission",
                    questions: [
                        { id: 1, answer: 3, explanation: "비밀 해설" },
                        { id: 2, answer: 1 },
                    ],
                    questionResults: [
                        { questionId: 1, correctAnswer: 3, status: "correct" },
                        { questionId: 2, correctAnswer: 1, status: "wrong" },
                    ],
                },
            },
        });
        expect(JSON.stringify(result)).not.toMatch(/questionResults(?:DefinitionManifest|FullEvidence)Hash/);
        if (result.status === "loaded" && result.detail.trustedReview) {
            expect(studentTrustedOfficialReviewFromUnknown(result.detail.trustedReview)).not.toBeNull();
            expect(studentTrustedOfficialReviewFromUnknown({
                ...result.detail.trustedReview,
                questionResults: result.detail.trustedReview.questionResults.map((row, index) => index === 0
                    ? { ...row, difficulty: "secret-difficulty" }
                    : row),
            })).toBeNull();
            expect(studentTrustedOfficialReviewFromUnknown({
                ...result.detail.trustedReview,
                questionResults: result.detail.trustedReview.questionResults.map((row, index) => index === 0
                    ? { ...row, expectedTimeSec: Number.NaN }
                    : row),
            })).toBeNull();
        }
    });

    it("rejects a remote handwriting ref whose organization or attempt scope was forged", async () => {
        const forged = attemptToSupabaseRow({
            ...attempt,
            drawingsRef: {
                ...attempt.drawingsRef!,
                organizationId: "other-org",
                attemptId: "other-attempt",
            },
        });
        const { client } = mockClient({ singleAttempt: forged });

        const result = await loadStudentAttemptWithGateway(client, "attempt-1", session);
        expect(result.status).toBe("loaded");
        if (result.status === "loaded") {
            expect(result.detail.handwritingRef).toBeUndefined();
        }
    });

    it("fails closed if a service response contains another student or organization payload", async () => {
        const crossStudent = attemptToSupabaseRow({
            ...attempt,
            organizationId: "other-org",
            studentProfileId: "other-student",
            studentId: "other-student",
            studentName: "다른 학생",
            questionResults: attempt.questionResults?.map(result => ({
                ...result,
                studentId: "other-student",
                studentName: "다른 학생",
            })),
        });
        const { client } = mockClient({ singleAttempt: crossStudent });
        await expect(loadStudentAttemptWithGateway(client, "attempt-1", session)).resolves.toEqual({
            status: "service_unavailable",
            error: "Invalid scoped student attempt",
        });
    });

    it("returns not_found without exposing any local or cross-student record", async () => {
        const { client } = mockClient({ singleAttempt: null });
        await expect(loadStudentAttemptWithGateway(client, "missing", session)).resolves.toEqual({
            status: "not_found",
        });
    });
});
