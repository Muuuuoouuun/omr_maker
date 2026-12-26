import { createHash } from "node:crypto";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attemptToSupabaseRow, examToSupabaseRow } from "@/lib/omrPersistence";
import { buildServerAttempt } from "@/lib/studentExamServerGrading";
import { createSignedTeacherSessionCookie } from "@/lib/teacherServerSession";
import { buildRemoteAssetObjectPath, REMOTE_ASSET_BUCKET } from "@/lib/remoteAssetContract.server";
import type { Exam, QuestionPdfRegion, StoredDataRef } from "@/types/omr";
import { loadInkDiagnosisSource, recheckInkDiagnosisAccess } from "./source.server";

// Exercise the actual signed cookie, RPC result parsing, evidence attestation, storage
// metadata checks and streaming reader. Only Next request state and network I/O are fakes.
const boundary = vi.hoisted(() => ({ cookie: "", origin: "", client: vi.fn() }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers({ host: "app.test", origin: boundary.origin }),
    cookies: async () => ({ get: () => ({ value: boundary.cookie }) }),
}));
vi.mock("@/lib/supabaseServerAdmin", async importOriginal => ({
    ...await importOriginal<typeof import("@/lib/supabaseServerAdmin")>(),
    createSupabaseAdminClient: boundary.client,
}));

const organizationId = "demo_org_0123456789abcdef01234567";
const attemptId = "attempt_demo";
const request = { attemptId, questionId: 13 };
const origin = "https://storage.test";
const paths = [JSON.stringify({ mode: "pen", points: [{ x: 0.2, y: 0.25 }, { x: 0.4, y: 0.25 }] })];
const ink = JSON.stringify({ 1: ["other page"], 2: paths });
const previousPaths = [JSON.stringify({ mode: "pen", points: [{ x: 0.3, y: 0.15 }, { x: 0.3, y: 0.35 }] })];
const previousInk = JSON.stringify({ 1: ["earlier page"], 2: previousPaths, 3: ["unrelated"] });
const pdf = "%PDF-1.7\n";
let accountNumber = 0;
const region = { page: 2, x: 0.1, y: 0.1, width: 0.4, height: 0.4 };
const passage = { ...region, page: 1 };
const right = { ...passage, x: 0.55 };
const above = { ...region, y: 0.02, height: 0.07 };
const group = [passage, right, above];

function fixture(retake?: number[], options: {
    guest?: boolean;
    automaticWeights?: boolean;
    hints?: boolean;
    correct?: boolean;
    retakeMode?: "wrong" | "custom" | "similar";
    retakeAssignmentId?: string;
    subject?: string;
    passages?: QuestionPdfRegion[];
    peerRegion?: QuestionPdfRegion;
    peerPassages?: QuestionPdfRegion[];
    original?: {
        studentId?: string; edit?: (exam: Exam) => void; finishedAt?: string; assignmentId?: string;
        status?: "unanswered" | "correct"; anotherMiss?: boolean; sourceId?: string;
    };
} = {}) {
    const accountId = "teacher_" + String(++accountNumber).padStart(16, "0");
    const account = {
        accountId, sessionGeneration: 1, organizationId, organizationName: "테스트 학원",
        memberRole: "teacher", plan: "academy", entitlementMode: "permanent_demo", grantExpiresAt: null,
    };
    boundary.cookie = createSignedTeacherSessionCookie("tkn_qa_0123456789abcdef0123456789abcdef", {
        teacherId: accountId, accountSessionGeneration: 1, sessionAuthority: "account",
        organizationId, organizationName: account.organizationName,
        memberRole: "teacher", plan: "academy", entitlementMode: "permanent_demo",
    })!;
    const exam: Exam = {
        id: "exam1", title: "private exam title", organizationId, createdAt: "2026-09-10T00:00:00Z", durationMin: 70,
        questions: [
            { id: 13, number: 16, answerType: "numeric", answer: 169, score: 4, pdfRegion: region,
                tags: { subject: options.subject }, passagePdfRegions: options.passages },
            { id: 22, number: 2, answer: 1, score: 3, pdfLocation: { page: 2, x: 0.6, y: 0.1 } },
            { id: 26, number: 3, answer: 3, score: 3, pdfRegion: options.peerRegion ?? { ...region, page: 3 },
                passagePdfRegions: options.peerPassages },
        ],
        pdfDataRef: { store: "remote", key: "paper", kind: "problem_pdf", organizationId, examId: "exam1",
            size: pdf.length, mimeType: "application/pdf" },
    };
    if (options.automaticWeights) for (const question of exam.questions) delete question.score;
    const selected = options.correct ? 169 : 168;
    const attempt = buildServerAttempt({
        examId: exam.id, submissionId: "demo", answers: retake ? { 13: selected } : { 13: selected, 26: 3 },
        startedAt: "2026-09-11T00:00:00.000Z",
        retake: retake && {
            questionIds: retake, mode: options.retakeMode ?? "wrong", sourceAttemptId: "previous", createdAt: "2026-09-11T01:00:00.000Z",
        },
        drawingsRef: { store: "remote", key: "ink", kind: "attempt_handwriting", attemptId, organizationId,
            size: ink.length, mimeType: "application/json" },
        // Untrusted page hint intentionally disagrees with the official crop.
        questionDrawings: options.hints ? [{ questionId: 13, questionNumber: 16, page: 1, strokeCount: 8 }] : undefined,
    }, exam, {
        ...(options.guest
            ? { kind: "guest", identityType: "guest", guestId: "guest1" } as const
            : { kind: "student", identityType: "registered", studentId: "student1" } as const),
        name: "private student name",
        organizationId, issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
    }, attemptId, "2026-09-11T01:00:00.000Z", { handwritingArchive: true, handwritingPlan: "academy" },
    options.retakeAssignmentId ? { assignmentId: options.retakeAssignmentId, assignmentRevision: 2 } : {});
    const record = attemptToSupabaseRow(attempt);
    const examRow = { ...examToSupabaseRow(exam), revision: 1 };
    const originalPaper = structuredClone(exam);
    options.original?.edit?.(originalPaper);
    const previousAnswers = Object.fromEntries(originalPaper.questions.map(q => [q.id, q.answer!]));
    if (options.original?.status === "unanswered") delete previousAnswers[13];
    else if (options.original?.status !== "correct") previousAnswers[13] = 167;
    if (options.original?.anotherMiss) delete previousAnswers[22];
    const original = options.original && attemptToSupabaseRow(buildServerAttempt({
        examId: originalPaper.id, submissionId: "previous", answers: previousAnswers,
        retake: options.original.sourceId ? {
            sourceAttemptId: options.original.sourceId, mode: "wrong", questionIds: originalPaper.questions.map(q => q.id),
            createdAt: "2026-09-10T11:00:00.000Z",
        } : undefined,
        startedAt: "2026-09-10T10:00:00.000Z",
        drawingsRef: { store: "remote", key: "other-ink", kind: "attempt_handwriting", attemptId: "previous",
            organizationId, size: previousInk.length, mimeType: "application/json" },
    }, originalPaper, {
        kind: "student", identityType: "registered", studentId: options.original.studentId ?? "student1",
        name: "private student name", organizationId, issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
    }, "previous", options.original.finishedAt ?? "2026-09-10T11:00:00.000Z",
    { handwritingArchive: true, handwritingPlan: "academy" },
    options.original.assignmentId ? { assignmentId: options.original.assignmentId, assignmentRevision: 1 } : {}));
    function assetRow(ref: StoredDataRef, body: string) {
        return {
            id: ref.key, kind: ref.kind, organization_id: organizationId, exam_id: ref.examId, attempt_id: ref.attemptId,
            updated_at: ref.kind === "problem_pdf" ? "2026-09-10T00:00:00.000000+00:00" : "2026-09-11T01:00:01Z",
            storage_bucket: REMOTE_ASSET_BUCKET, mime_type: ref.mimeType, byte_size: ref.size,
            sha256_hex: createHash("sha256").update(body).digest("hex"),
            object_path: buildRemoteAssetObjectPath({ organizationId, kind: ref.kind!, assetId: ref.key,
                attemptId: ref.attemptId, examId: ref.examId })!,
        };
    }
    const inkAsset = assetRow(attempt.drawingsRef!, ink);
    const previousAsset = original && assetRow(original.payload.drawingsRef!, previousInk);
    const paperAsset = assetRow(exam.pdfDataRef!, pdf);
    const limiter = { allowed: true };
    const rpc = vi.fn(async (name: string) => ({ error: null,
        data: name === "omr_validate_provisioned_teacher_session_v1" ? account
            : name === "omr_consume_rate_limit_v1" ? limiter : null,
    }));
    const queries: { table: string; filters: Record<string, string> }[] = [];
    const from = (table: string) => {
        const filters: Record<string, string> = {};
        queries.push({ table, filters });
        return { select: () => ({
            eq(column: string, value: string) { filters[column] = value; return this; },
            async maybeSingle() {
                return { error: null, data: table === "omr_attempts" ? (filters.id === "previous" ? original : record) : table === "omr_exams" ? examRow
                    : filters.id === "paper" ? paperAsset : filters.id === "other-ink" ? previousAsset : inkAsset };
            },
        }) };
    };
    const sign = vi.fn(async (path: string) => ({ error: null,
        data: { signedUrl: `${origin}/storage/v1/object/sign/${REMOTE_ASSET_BUCKET}/${path}?token=fake` } }));
    boundary.client.mockReturnValue({ rpc, from, storage: { from: () => ({ createSignedUrl: sign }) } });
    const fetcher = vi.fn(async (url: URL) => new Response(url.pathname.endsWith(".pdf") ? pdf
        : url.pathname.endsWith("/other-ink.json") ? previousInk : ink));
    vi.stubGlobal("fetch", fetcher);
    return { account, record, original, examRow, inkAsset, previousAsset, paperAsset, limiter, rpc, queries, sign, fetcher };
}

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SUPABASE_URL", origin);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-service-role");
    vi.stubEnv("TEACHER_SESSION_SECRET", "synthetic-session-secret-at-least-32-bytes");
    vi.stubEnv("OMR_RATE_LIMIT_HASH_SECRET", "synthetic-rate-limit-secret-at-least-32-bytes");
    boundary.origin = "https://app.test";
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
});

describe("teacher ink diagnosis source", () => {
    it("reads only the archived question page and lazily downloads the matching problem PDF", async () => {
        const f = fixture();
        const source = await loadInkDiagnosisSource(request);
        expect(source).toEqual({
            status: "loaded", accountId: f.account.accountId, organizationId, memberRole: "teacher", sessionGeneration: 1,
            questionNumber: 16, selectedAnswer: 168, correctAnswer: 169, answerType: "numeric",
            subject: "other", sitting: "original", region, drawings: { 2: paths }, loadProblemPdf: expect.any(Function),
        });
        if (source.status !== "loaded") throw new Error("missing test source");
        expect(f.queries).toEqual([
            { table: "omr_attempts", filters: { organization_id: organizationId, id: attemptId } },
            { table: "omr_remote_assets", filters: { organization_id: organizationId, id: "ink" } },
        ]);
        expect(f.fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "error", cache: "no-store" }));
        expect(await source.loadProblemPdf()).toEqual(new TextEncoder().encode(pdf));
        expect(f.queries.slice(-2)).toEqual([
            { table: "omr_exams", filters: { organization_id: organizationId, id: "exam1" } },
            { table: "omr_remote_assets", filters: { organization_id: organizationId, id: "paper" } },
        ]);
        expect(await recheckInkDiagnosisAccess(source)).toBe(true);
        expect(f.rpc.mock.calls.filter(([name]) => name === "omr_consume_rate_limit_v1")).toHaveLength(1);
        f.account.plan = "pro";
        expect(await recheckInkDiagnosisAccess(source)).toBe(false);
    });

    it("reads the attested subject and one shared printed passage without any additional handwriting", async () => {
        const f = fixture(undefined, { subject: "국어", passages: [passage], peerPassages: [{ ...passage }] });
        f.examRow.payload.questions[0].tags = { subject: "changed after the attempt" };
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing test source");
        expect(source).toMatchObject({ subject: "korean", sitting: "original", passageRegions: [passage] });
        expect(source.drawings).toEqual({ 2: paths });
        expect(f.fetcher).toHaveBeenCalledTimes(1);
        f.record.payload = structuredClone(f.record.payload);
        f.record.payload.questionResults![0].passagePdfRegions![0].x = 0.05;
        expect((await loadInkDiagnosisSource(request)).status).toBe("unavailable");
        expect(f.fetcher).toHaveBeenCalledTimes(1);
    });

    it("keeps all one to three shared printed segments in their saved reading order", async () => {
        for (const passages of [[above], [passage, right], group]) {
            fixture(undefined, { subject: "영어", passages, peerPassages: structuredClone(passages) });
            const source = await loadInkDiagnosisSource(request);
            if (source.status !== "loaded") throw new Error("missing test source");
            expect(source.passageRegions).toEqual(passages);
            expect(source.drawings).toEqual({ 2: paths });
        }
    });

    it("omits an entire uncertain, out-of-order, oversized or overlapping passage without losing valid ink", async () => {
        for (const options of [
            { passages: [right, passage] },
            { passages: [above, right] },
            { passages: [passage, passage] },
            { passages: [passage, { ...passage, x: 0.4 }] },
            { passages: [passage, right, above, region] },
            { passages: [passage, { ...right, y: -0.1 }, above] },
            { passages: group, peerRegion: { ...right, y: 0.2 } },
            { passages: group, peerPassages: [passage] },
            { passages: group, peerPassages: [right, passage, above] },
            { passages: group, peerRegion: { ...right, y: 0.75, height: 0.001 } },
            { passages: [{ ...passage, x: -0.1 }] },
            { passages: [{ ...passage, x: 0.600001 }] },
            { passages: [{ ...passage, width: 0.8, height: 0.8 }] },
            { passages: [{ ...passage, page: 4 }] },
            { passages: [region] },
            { passages: [passage], peerRegion: { ...passage, y: 0.2 } },
            { passages: [passage], peerPassages: [{ ...passage, x: 0.2 }] },
        ]) {
            fixture(undefined, { subject: "국어", ...options });
            const source = await loadInkDiagnosisSource(request);
            expect(source.status).toBe("loaded");
            expect(source).not.toHaveProperty("passageRegions");
        }
    });

    it.each([false, true])("uses the authorized guest archive without a profile, regardless of page hints (%s)", async hints => {
        const f = fixture(undefined, { guest: true, hints });
        expect(f.record.student_profile_id).toBeNull();
        expect(f.record.payload.questionResults![0].studentProfileId).toBeUndefined();
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing guest source");
        expect(source.drawings).toEqual({ 2: paths });
        expect(source).not.toHaveProperty("studentId");
        expect(source).not.toHaveProperty("guestId");
        expect(source).not.toHaveProperty("studentName");
        expect(source).not.toHaveProperty("studentProfileId");
        f.record.payload.questionResults![0].subject = "altered";
        expect((await loadInkDiagnosisSource(request)).status).toBe("unavailable");
        f.account.plan = "pro";
        expect((await loadInkDiagnosisSource(request)).status).toBe("forbidden");
        expect(f.fetcher).toHaveBeenCalledTimes(1);
    });

    it("preserves unanswered status and uses the submitted coordinates for an inferred crop", async () => {
        fixture();
        await expect(loadInkDiagnosisSource({ attemptId, questionId: 22 })).resolves.toMatchObject({
            status: "loaded", correctAnswer: 1, selectedAnswer: null, answerType: "choice", region: { page: 2 },
        });
    });

    it("binds a retake to its exact retained question and refuses uncertain crops", async () => {
        const f = fixture([13, 22], { subject: "국어", passages: [passage] });
        const source = await loadInkDiagnosisSource(request);
        expect(source).toMatchObject({ status: "loaded", sitting: "retake" });
        expect(source).not.toHaveProperty("passageRegions");
        expect((await loadInkDiagnosisSource({ attemptId, questionId: 26 })).status).toBe("no_evidence");
        expect((await loadInkDiagnosisSource({ attemptId, questionId: 22 })).status).toBe("no_evidence");
        expect(f.fetcher).toHaveBeenCalledTimes(1);
    });

    it("accepts a verified wrong-to-correct retake with the same paper and one predecessor lookup", async () => {
        const f = fixture([13], { correct: true, subject: "국어", passages: group, original: {} });
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing correct retake");
        expect(source).toMatchObject({
            sitting: "retake", selectedAnswer: 169, correctAnswer: 169, passageRegions: group, drawings: { 2: paths },
        });
        expect(await source.loadProblemPdf()).toEqual(new TextEncoder().encode(pdf));
        expect(f.queries.filter(q => q.table === "omr_attempts").map(q => q.filters.id)).toEqual([attemptId, "previous"]);
        expect(f.queries.filter(q => q.table === "omr_remote_assets").map(q => q.filters.id)).toEqual(["ink", "paper"]);
        expect(source).not.toHaveProperty("previous");
        expect(JSON.stringify(source)).not.toContain("previous");
        expect(JSON.stringify(source)).not.toContain("167");
    });

    it("verifies the original full-paper definition for a partial retake with automatic weights", async () => {
        const f = fixture([13], { correct: true, subject: "국어", passages: group, original: {}, automaticWeights: true });
        expect(f.record.payload).toMatchObject({ totalScore: 33.33, score: 33.33 });
        const source = await loadInkDiagnosisSource(request, true, true);
        expect(source).toMatchObject({
            status: "loaded", sitting: "retake", selectedAnswer: 169, correctAnswer: 169, passageRegions: group,
            previous: { sitting: "original", selectedAnswer: 167, drawings: { 2: previousPaths } },
        });
    });

    it.each([false, true])("loads only the requested pair with one admission and one prior lookup (correct=%s)", async correct => {
        const f = fixture([13], { correct, subject: "국어", passages: group, original: {} });
        const source = await loadInkDiagnosisSource(request, true, true);
        if (source.status !== "loaded") throw new Error("missing pair");
        expect(source).toMatchObject({
            sitting: "retake", selectedAnswer: correct ? 169 : 168, correctAnswer: 169, passageRegions: group,
        });
        expect(source.drawings).toEqual({ 2: paths });
        expect(source.previous).toStrictEqual({
            sitting: "original", region, drawings: { 2: previousPaths }, selectedAnswer: 167,
        });
        expect(f.fetcher).toHaveBeenCalledTimes(2);
        expect(await source.loadProblemPdf()).toEqual(new TextEncoder().encode(pdf));
        expect(await recheckInkDiagnosisAccess(source)).toBe(true);
        expect(f.queries.filter(q => q.table === "omr_attempts").map(q => q.filters.id)).toEqual([attemptId, "previous"]);
        expect(f.queries.filter(q => q.table === "omr_remote_assets").map(q => q.filters.id)).toEqual(["ink", "other-ink", "paper"]);
        expect(f.rpc.mock.calls.filter(([name]) => name === "omr_consume_rate_limit_v1")).toHaveLength(1);
    });

    it("uses only the immediate unanswered retake when explicitly paired without the printed paper", async () => {
        const f = fixture([13], { correct: true, original: { sourceId: "earlier", status: "unanswered" } });
        const source = await loadInkDiagnosisSource(request, false, true);
        if (source.status !== "loaded") throw new Error("missing pair");
        expect(source.previous).toStrictEqual({ sitting: "retake", region, drawings: { 2: previousPaths }, selectedAnswer: null });
        expect(await source.loadProblemPdf()).toBeNull();
        expect(f.queries.map(q => q.filters.id)).toEqual([attemptId, "previous", "ink", "other-ink"]);
    });

    it("excludes guests, ordinary submissions and all unverified pairings before signing either archive", async () => {
        for (const f of [() => fixture(), () => fixture([13], { guest: true, original: {} })]) {
            const blocked = f();
            expect(await loadInkDiagnosisSource(request, true, true)).toEqual({ status: "no_evidence" });
            expect(blocked.queries.map(q => q.filters.id)).toEqual([attemptId]);
        }
        for (const original of [
            undefined, { status: "correct" as const }, { studentId: "another" }, { anotherMiss: true },
            { edit: (exam: Exam) => { exam.questions[0].pdfRegion!.x = 0.09; } },
            { edit: (exam: Exam) => { exam.questions[2].pdfRegion = { ...region, y: 0.2 }; } },
        ]) {
            const f = fixture([13], { original });
            expect(await loadInkDiagnosisSource(request, false, true)).toEqual({ status: "no_evidence" });
            expect(f.sign).not.toHaveBeenCalled();
            expect(f.fetcher).not.toHaveBeenCalled();
        }
    });

    it("never substitutes device data, another archive or a partial comparison on a failed second read", async () => {
        for (const variant of ["missing", "local", "alias", "wrong-owner", "digest", "size", "path", "page", "bad-json", "hash"]) {
            const f = fixture([13], { original: {} });
            const stored = f.original!.payload;
            const asset = f.previousAsset!;
            const ref = stored.drawingsRef!;
            if (variant === "missing") stored.handwritingArchived = false;
            if (variant === "local") stored.drawingsRef = { store: "indexeddb", key: "local" };
            if (variant === "alias") ref.key = "ink";
            if (variant === "wrong-owner") ref.attemptId = attemptId;
            if (variant === "digest") asset.sha256_hex = "f".repeat(64);
            if (variant === "size") ref.size = 10 * 1024 * 1024 + 1;
            if (variant === "path") asset.object_path = f.inkAsset.object_path;
            if (variant === "hash") stored.questionResultsFullEvidenceHash = "sha256:" + "f".repeat(64);
            if (variant === "page" || variant === "bad-json") {
                const data = variant === "page" ? '{"1":["other"]}' : "{";
                asset.byte_size = ref.size = data.length;
                asset.sha256_hex = createHash("sha256").update(data).digest("hex");
                f.fetcher.mockImplementation(async url => new Response(url.pathname.endsWith("/other-ink.json") ? data : ink));
            }
            expect(await loadInkDiagnosisSource(request, false, true), variant).toEqual({ status: "no_evidence" });
            // Opting out still allows the current miss independently.
            const single = await loadInkDiagnosisSource(request, false);
            expect(single.status).toBe("loaded");
            expect(single).not.toHaveProperty("previous");
        }
    });

    it("accepts an unanswered predecessor, a targeted retake and a full-scope retake as the immediate source", async () => {
        for (const options of [
            { original: { status: "unanswered" as const } },
            { original: { assignmentId: "first" }, retakeAssignmentId: "remediation" },
            { original: { sourceId: "earlier" } },
        ]) {
            const f = fixture([13], { correct: true, ...options });
            const source = await loadInkDiagnosisSource(request, false);
            expect(source).toMatchObject({ status: "loaded", sitting: "retake", selectedAnswer: 169, correctAnswer: 169 });
            expect(f.queries.map(q => q.filters.id)).toEqual([attemptId, "previous", "ink"]);
            expect(f.fetcher).toHaveBeenCalledTimes(1);
        }
    });

    it("rejects ordinary correct responses and unproven improvements before signing any archive", async () => {
        for (const options of [
            {}, { original: { status: "correct" as const } }, { original: { anotherMiss: true } },
            { original: { studentId: "different-owner" } }, { original: { sourceId: attemptId } },
            { original: { finishedAt: "2026-09-11T00:00:01Z" } },
            { original: { edit: (paper: Exam) => { paper.questions[0].answer = 170; } } },
            { original: { edit: (paper: Exam) => { paper.questions[0].pdfRegion!.x = 0.09; } } },
            { original: {}, retakeMode: "custom" as const }, { original: {}, retakeMode: "similar" as const },
        ]) {
            const f = fixture([13], { correct: true, ...options });
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
            expect(f.sign).not.toHaveBeenCalled();
        }
        const ordinary = fixture(undefined, { correct: true });
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
        expect(ordinary.sign).not.toHaveBeenCalled();
    });

    it("denies stale answer maps or invalid attestations on either half of a claimed improvement", async () => {
        for (const location of ["current", "previous"]) {
            const f = fixture([13], { correct: true, original: {} });
            const record = location === "current" ? f.record : f.original!;
            record.payload.answers[13] = 100;
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
            record.payload.answers[13] = location === "current" ? 169 : 167;
            record.payload.questionResultsFullEvidenceHash = "sha256:" + "f".repeat(64);
            expect((await loadInkDiagnosisSource(request)).status).not.toBe("loaded");
            expect(f.sign).not.toHaveBeenCalled();
        }
    });

    it("verifies a retake against the complete original paper without accessing the original handwriting", async () => {
        const f = fixture([13], { subject: "국어", passages: group, peerPassages: group, original: {} });
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing test source");
        expect(source.sitting).toBe("retake");
        expect(source.passageRegions).toEqual(group);
        expect(source.drawings).toEqual({ 2: paths });
        expect(f.queries).toContainEqual({ table: "omr_attempts", filters: { organization_id: organizationId, id: "previous" } });
        expect(f.fetcher).toHaveBeenCalledTimes(1);
        expect(await source.loadProblemPdf()).toEqual(new TextEncoder().encode(pdf));
        expect(f.queries.filter(query => query.table === "omr_exams")).toHaveLength(1);
        expect(f.queries.filter(query => query.table === "omr_remote_assets").map(q => q.filters.id)).toEqual(["ink", "paper"]);
    });

    it("does not load the original or paper metadata for ink-only and unrelated subject requests", async () => {
        for (const subject of ["영어", "수학"]) {
            const f = fixture([13], { subject, passages: group, original: {} });
            const source = await loadInkDiagnosisSource(request, subject === "수학");
            if (source.status !== "loaded") throw new Error("missing test source");
            expect(source).not.toHaveProperty("passageRegions");
            if (subject === "영어") expect(await source.loadProblemPdf()).toBeNull();
            expect(f.queries.map(q => q.filters.id)).toEqual([attemptId, "ink"]);
        }
    });

    it("does not fetch a replacement PDF at the same path after verifying a retake", async () => {
        const f = fixture([13], { subject: "영어", passages: group, original: {} });
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing test source");
        expect(source.passageRegions).toEqual(group);
        f.paperAsset.updated_at = "2026-09-10T11:00:00.000001+00:00";
        expect(await source.loadProblemPdf()).toBeNull();
        expect(f.fetcher).toHaveBeenCalledTimes(1);
    });

    it("omits the retake passage on a different student, paper, answer, crop, assignment or chronology", async () => {
        for (const original of [
            { studentId: "different-student" },
            { assignmentId: "different-assignment" },
            { finishedAt: "2026-09-11T00:00:01Z" },
            { edit: (exam: Exam) => { exam.id = "different-paper"; } },
            { edit: (exam: Exam) => { exam.questions.pop(); } },
            { edit: (exam: Exam) => { exam.questions[0].answer = 170; } },
            { edit: (exam: Exam) => { exam.questions[0].pdfRegion!.x = 0.09; } },
            { edit: (exam: Exam) => { exam.questions[0].passagePdfRegions![1].x = 0.52; } },
            { edit: (exam: Exam) => { exam.questions[2].pdfRegion = right; } },
        ]) {
            const f = fixture([13], { subject: "영어", passages: group, original });
            const source = await loadInkDiagnosisSource(request);
            expect(source).toMatchObject({ status: "loaded", drawings: { 2: paths } });
            expect(source).not.toHaveProperty("passageRegions");
            expect(f.sign).toHaveBeenCalledTimes(1);
        }
    });

    it("rejects stale or altered original grading and intervening PDF edits, keeping the retake ink", async () => {
        for (const variant of ["legacy", "tampered", "exam", "asset", "layout"]) {
            const f = fixture([13], { subject: "국어", passages: group, original: {} });
            const changed = "2026-09-10T10:00:00.000001Z";
            if (variant === "legacy") f.original!.payload.questionResultsSource = "legacy_derived_current_exam";
            if (variant === "tampered") f.original!.payload.questionResultsFullEvidenceHash = "sha256:" + "f".repeat(64);
            if (variant === "exam") f.examRow.updated_at = changed;
            if (variant === "asset") f.examRow.payload.pdfDataRef!.updatedAt = changed;
            if (variant === "layout") f.examRow.payload.questions[2].pdfRegion = { ...right };
            const source = await loadInkDiagnosisSource(request);
            expect(source.status).toBe("loaded");
            expect(source, variant).not.toHaveProperty("passageRegions");
            expect(f.fetcher).toHaveBeenCalledTimes(1);
        }
    });

    it("withholds a response after the authorized account or membership role changes", async () => {
        const f = fixture();
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing test source");
        f.account.memberRole = "owner";
        expect(await recheckInkDiagnosisAccess(source)).toBe(false);
        fixture(); // Another active teacher, same organization and generation.
        expect(await recheckInkDiagnosisAccess(source)).toBe(false);
    });

    it("rejects non-canonical IDs and extra client evidence before any gateway call", async () => {
        const f = fixture();
        for (const invalid of [
            null, {}, { attemptId, questionId: "13" }, { attemptId, questionId: -1 }, { questionId: 13, attemptId: "a/b" },
            { ...request, subQuestionId: "other" }, { ...request, url: origin }, { ...request, correctAnswer: 1 },
            { ...request, previousAttemptId: "previous" }, { ...request, previous: { drawings: { 2: paths } } },
            { ...request, includePrevious: true },
            { ...request, drawings: {} }, { ...request, organizationId }, { ...request, questionId: 1.1 },
            { attemptId, get questionId() { throw new Error("must not be read"); } },
        ]) expect(await loadInkDiagnosisSource(invalid)).toEqual({ status: "invalid_request" });
        expect(f.rpc).not.toHaveBeenCalled();
        expect(f.queries).toEqual([]);
    });

    it("blocks missing and cross-origin requests, invalid cookie, revocation and stale Academy claims", async () => {
        const f = fixture();
        const goodCookie = boundary.cookie;
        for (const origin of ["", "https://other.test"]) {
            boundary.origin = origin;
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unauthorized" });
        }
        boundary.origin = "https://app.test";
        boundary.cookie = "";
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unauthorized" });
        expect(f.rpc).not.toHaveBeenCalled();
        boundary.cookie = goodCookie;
        f.account.sessionGeneration = 2;
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unauthorized" });
        f.account.sessionGeneration = 1;
        f.account.plan = "pro";
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "forbidden" });
        expect(f.queries).toEqual([]);
    });

    it("consumes a durable account bucket before querying any student data", async () => {
        const f = fixture();
        f.limiter.allowed = false;
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "rate_limited" });
        expect(f.rpc).toHaveBeenCalledWith("omr_consume_rate_limit_v1", expect.objectContaining({
            p_operation: "consume", p_limit: 6, p_window_seconds: 60, p_bucket_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
        }));
        expect(f.queries).toEqual([]);
    });

    it("fails closed when the durable limiter cannot be reached", async () => {
        const f = fixture();
        vi.stubEnv("OMR_RATE_LIMIT_HASH_SECRET", "");
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        expect(f.queries).toEqual([]);
    });

    it("excludes legacy scores, stale selection metadata, embedded or local drawings and oversized archives", async () => {
        const f = fixture();
        const payload = f.record.payload;
        payload.questionResultsSource = "legacy_derived_current_exam";
        expect((await loadInkDiagnosisSource(request)).status).toBe("no_evidence");
        delete payload.questionResultsSource;
        payload.answers[13] = 1;
        expect((await loadInkDiagnosisSource(request)).status).toBe("no_evidence");
        payload.answers[13] = 168;
        payload.drawingsRef!.size = 10 * 1024 * 1024 + 1;
        expect((await loadInkDiagnosisSource(request)).status).toBe("unavailable");
        payload.drawings = { 2: paths };
        payload.drawingsRef = { store: "indexeddb", key: "local" };
        expect((await loadInkDiagnosisSource(request)).status).toBe("no_evidence");
        expect(f.sign).not.toHaveBeenCalled();
        expect(f.fetcher).not.toHaveBeenCalled();
    });

    it("accepts the saved archive reference alone and rejects conflicting archive keys before signing", async () => {
        const f = fixture();
        const payload = f.record.payload;
        const ref = payload.drawingsRef!;
        payload.handwriting = {
            schemaVersion: 1, status: "saved", plan: "academy", strokesRef: ref,
            summary: { pageCount: 2, strokeCount: 2, questionCount: 0 }, questions: {},
        };
        delete payload.drawingsRef;
        await expect(loadInkDiagnosisSource(request)).resolves.toMatchObject({ status: "loaded", drawings: { 2: paths } });
        payload.drawingsRef = { ...ref, key: "other" };
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
        expect(f.sign).toHaveBeenCalledTimes(1);
    });

    it("never falls back to other pages or embedded paths for malformed or incomplete archives", async () => {
        const f = fixture();
        for (const body of ["{", "null", "[]", '{"1":["other"]}', '{"2":[]}', '{"2":[{"mode":"pen"}]}']) {
            f.record.payload.drawingsRef!.size = f.inkAsset.byte_size = body.length;
            f.inkAsset.sha256_hex = createHash("sha256").update(body).digest("hex");
            f.fetcher.mockResolvedValueOnce(new Response(body));
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: body === "{" ? "unavailable" : "no_evidence" });
        }
        expect(f.fetcher).toHaveBeenCalledTimes(6);
    });

    it("refuses a correct answer, another tenant's archive, unarchived ink and altered evidence", async () => {
        const f = fixture();
        expect(await loadInkDiagnosisSource({ attemptId, questionId: 26 })).toEqual({ status: "no_evidence" });
        const ref = f.record.payload.drawingsRef!;
        ref.organizationId = "another";
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
        ref.organizationId = organizationId;
        f.record.payload.handwritingArchived = false;
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "no_evidence" });
        f.record.payload.handwritingArchived = true;
        f.record.payload.questionResultsFullEvidenceHash = "sha256:" + "f".repeat(64);
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        expect(f.sign).not.toHaveBeenCalled();
        expect(f.fetcher).not.toHaveBeenCalled();
    });

    it("does not follow a mismatched object path, attempt, foreign host or URL", async () => {
        const f = fixture();
        f.inkAsset.attempt_id = "other";
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        f.inkAsset.attempt_id = attemptId;
        const path = f.inkAsset.object_path;
        f.inkAsset.object_path = path.replace("/ink.json", "/unrelated.json");
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        f.inkAsset.object_path = path;
        for (const signedUrl of ["https://other.test/ink", origin + "/wrong?token=fake"]) {
            f.sign.mockResolvedValueOnce({ data: { signedUrl }, error: null });
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        }
        expect(f.fetcher).not.toHaveBeenCalled();
    });

    it("verifies signed object length and digest, hiding raw provider errors", async () => {
        const f = fixture();
        for (const bad of [ink + "x", ink.slice(1), ink.replace("other", "extra")]) {
            f.fetcher.mockResolvedValueOnce(new Response(bad));
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        }
        f.fetcher.mockRejectedValueOnce(new Error("private storage details"));
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
    });

    it.each([
        ["gzip", gzipSync], ["br", brotliCompressSync], ["deflate", deflateSync],
    ] as const)("checks the decoded %s archive and paper against the stored bytes", async (encoding, compress) => {
        const f = fixture();
        // Node fetch decodes the body but may retain the encoded wire length.
        const decoded = (text: string) => new Response(text, {
            headers: { "content-encoding": encoding, "content-length": String(compress(text).byteLength) },
        });
        f.fetcher.mockResolvedValueOnce(decoded(ink)).mockResolvedValueOnce(decoded(pdf));
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error(source.status);
        expect(source.drawings).toEqual({ 2: paths });
        expect(await source.loadProblemPdf()).toEqual(new TextEncoder().encode(pdf));
    });

    it("never relaxes the exact decoded size or digest for a compressed response", async () => {
        const f = fixture();
        for (const body of [ink + "x", ink.slice(1), ink.replace("other", "extra")]) {
            f.fetcher.mockResolvedValueOnce(new Response(body, {
                headers: { "content-encoding": "gzip", "content-length": String(gzipSync(body).byteLength) },
            }));
            expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        }
    });

    it.each([
        ["identity", String(ink.length - 1)], ["gzip", String(10 * 1024 * 1024 + 1)],
        ["gzip", "0"], ["gzip", "5e2"], ["unknown", String(ink.length)],
    ])("rejects inconsistent or unbounded transfer metadata (%s, %s)", async (encoding, size) => {
        const f = fixture();
        f.fetcher.mockResolvedValueOnce(new Response(ink, {
            headers: { "content-encoding": encoding, "content-length": size },
        }));
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
    });

    it("enforces the smaller diagnosis wire limit on compressed problem PDFs", async () => {
        const f = fixture();
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error(source.status);
        f.fetcher.mockResolvedValueOnce(new Response(pdf, {
            headers: { "content-encoding": "gzip", "content-length": String(32 * 1024 * 1024 + 1) },
        }));
        expect(await source.loadProblemPdf()).toBeNull();
    });

    it("requests identity encoding and only accepts undeclared lengths on the bounded identity stream", async () => {
        const f = fixture();
        f.fetcher.mockResolvedValueOnce(new Response(ink, { headers: { "content-encoding": "gzip" } }));
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        expect(f.fetcher).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
            headers: { "accept-encoding": "identity" },
        }));
        expect(await loadInkDiagnosisSource(request)).toMatchObject({ status: "loaded" });
    });

    it("stops an oversized chunked download immediately without awaiting the network's cancellation", async () => {
        const f = fixture();
        const cancel = vi.fn(() => new Promise<void>(() => {}));
        const stream = new ReadableStream<Uint8Array>({
            start(controller) { controller.enqueue(new Uint8Array(ink.length + 1)); },
            cancel,
        });
        f.fetcher.mockResolvedValueOnce(new Response(stream));
        expect(await loadInkDiagnosisSource(request)).toEqual({ status: "unavailable" });
        expect(cancel).toHaveBeenCalledTimes(1);
    });

    it.each(["later", "microsecond", "different exam", "oversized", "key"])("omits an unsafe PDF (%s)", async reason => {
        const f = fixture();
        const source = await loadInkDiagnosisSource(request);
        if (source.status !== "loaded") throw new Error("missing test source");
        if (reason === "later") f.examRow.updated_at = "2026-10-01T00:00:00Z";
        if (reason === "microsecond") f.examRow.updated_at = f.record.payload.startedAt.replace("Z", "001+00:00");
        if (reason === "different exam") f.paperAsset.exam_id = "another-exam";
        if (reason === "oversized") f.examRow.payload.pdfDataRef!.size = 32 * 1024 * 1024 + 1;
        if (reason === "key") f.examRow.payload.pdfDataRef!.kind = "answer_key_pdf";
        expect(await source.loadProblemPdf()).toBeNull();
        expect(f.fetcher).toHaveBeenCalledTimes(1);
    });
});
