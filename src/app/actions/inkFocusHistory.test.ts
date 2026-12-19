import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSignedTeacherSessionCookie } from "@/lib/teacherServerSession";
import { attemptToSupabaseRow } from "@/lib/omrPersistence";
import { buildServerAttempt } from "@/lib/studentExamServerGrading";
import type { Exam, RetakeMetadata } from "@/types/omr";
import { loadPriorInkFocus } from "./inkFocusHistory";

// Real cookie verification, Supabase query encoding and canonical grade projection.
// Only the incoming Next request and remote fetch transport are simulated.
const request = vi.hoisted(() => ({ cookie: "", origin: "" }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers({ host: "app.test", origin: request.origin }),
    cookies: async () => ({ get: () => ({ value: request.cookie }) }),
}));

const organizationId = "demo_org_0123456789abcdef01234567";
const account = {
    accountId: "teacher_0123456789abcdef", sessionGeneration: 1, organizationId, organizationName: "테스트 학원",
    memberRole: "teacher", plan: "academy", entitlementMode: "permanent_demo", grantExpiresAt: null,
};
const studentId = "student-1";
const input = { attemptId: "current", questionId: 11, focus: "math.sign" } as const;
const unavailable = { status: "unavailable" };
const comment = {
    id: "ink:v1:4:3:9:10:" + "a".repeat(64), questionId: 4, questionNumber: 6,
    visibility: "student_visible", inkFocus: input.focus, body: "교사가 확인한 피드백",
};
const prior = {
    organization_id: organizationId, student_profile_id: studentId, status: "returned", exam_id: "exam-old",
    attempt_id: "earlier", returned_at: "2026-09-11T00:00:00.000099+00:00", question_comments: [comment],
};
const ref = { attemptId: "earlier", examId: "exam-old", questionId: 4, questionNumber: 6 };
const exam: Exam = {
    id: "exam-now", title: "2027학년도 수능 수학 영역", organizationId, createdAt: "2026-09-09T00:00:00Z",
    questions: [{ id: 11, number: 7, answer: 3, score: 4, pdfRegion: { page: 1, x: .2, y: .2, width: .3, height: .2 } }],
};

function fixture(options: {
    retake?: RetakeMetadata["mode"]; correct?: boolean; unanswered?: boolean; guest?: boolean; temporary?: boolean;
    parentStudent?: string; parentCorrect?: boolean; response?: unknown; error?: boolean;
    before?: Partial<typeof account>; after?: Partial<typeof account>;
} = {}) {
    function row(parent: boolean) {
        const id = parent ? "previous" : input.attemptId;
        const date = parent ? "2026-09-10" : "2026-09-11";
        const correct = parent ? options.parentCorrect : options.correct;
        return attemptToSupabaseRow(buildServerAttempt({
            examId: exam.id, submissionId: id, answers: !parent && options.unanswered ? {} : { 11: correct ? 3 : 1 },
            startedAt: date + "T00:00:00.000100Z",
            retake: !parent && options.retake ? {
                sourceAttemptId: "previous", questionIds: [11], mode: options.retake, createdAt: "2026-09-10T11:00:00Z",
            } : undefined,
        }, exam, {
            ...(options.guest ? { kind: "guest", identityType: "guest", guestId: "guest1" } as const : {
                kind: "student", identityType: options.temporary ? "temporary" : "registered",
                studentId: (parent && options.parentStudent) || studentId,
            } as const),
            name: "개인 정보", organizationId, issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
        }, id, date + "T00:05:00Z"));
    }
    const current = row(false);
    const calls: URL[] = [];
    let validations = 0;
    vi.stubGlobal("fetch", vi.fn(async (raw: RequestInfo | URL) => {
        const url = new URL(raw instanceof Request ? raw.url : raw);
        calls.push(url);
        const name = url.pathname.split("/").at(-1);
        if (name === "omr_validate_provisioned_teacher_session_v1") {
            return Response.json({ ...account, ...(validations++ ? options.after : options.before) });
        }
        if (name === "omr_attempts") return Response.json([url.searchParams.get("id") === "eq.previous" ? row(true) : current]);
        if (name === "omr_attempt_feedback" && !options.error) return Response.json(options.response ?? [prior]);
        return Response.json({ message: "unexpected query" }, { status: 403 });
    }));
    return { calls, current };
}

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SUPABASE_URL", "https://backend.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture-service-role");
    vi.stubEnv("TEACHER_SESSION_SECRET", "synthetic-session-secret-at-least-32-bytes");
    request.origin = "https://app.test";
    request.cookie = createSignedTeacherSessionCookie("tkn_qa_0123456789abcdef0123456789abcdef", {
        teacherId: account.accountId, accountSessionGeneration: 1, sessionAuthority: "account",
        organizationId, organizationName: account.organizationName,
        memberRole: "teacher", plan: "academy", entitlementMode: "permanent_demo",
    })!;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("prior teacher-confirmed ink criteria", () => {
    it("looks up a frozen subject on an untagged paper and returns only bounded links", async () => {
        const { calls } = fixture();
        expect(await loadPriorInkFocus(input)).toEqual({ status: "ok", limited: false, matches: [ref] });
        const auth = "/rest/v1/rpc/omr_validate_provisioned_teacher_session_v1";
        expect(calls.map(url => url.pathname)).toEqual([auth, "/rest/v1/omr_attempts", "/rest/v1/omr_attempt_feedback", auth]);
        expect(Object.fromEntries(calls[2].searchParams)).toEqual({
            organization_id: "eq." + organizationId, student_profile_id: "eq." + studentId,
            select: "organization_id,student_profile_id,status,returned_at,attempt_id,exam_id,question_comments",
            status: "eq.returned", exam_id: "neq.exam-now", returned_at: "lt.2026-09-11T00:00:00.000100Z",
            question_comments: 'cs.[{"inkFocus":"math.sign","visibility":"student_visible"}]',
            order: "returned_at.desc,attempt_id.asc", limit: "9",
        });
    });

    it("allows a miss, an unanswered item or an authenticated wrong-only retake even after recovery", async () => {
        for (const options of [{ unanswered: true }, { correct: true }, { correct: false }]) {
            fixture({ ...options, retake: options.unanswered ? undefined : "wrong", response: [] });
            expect(await loadPriorInkFocus(input)).toEqual({ status: "ok", matches: [], limited: false });
        }
    });

    it("rejects forged input, unsigned and cross-origin requests before querying any data", async () => {
        const { calls } = fixture();
        for (const bad of [
            { ...input, studentId }, { ...input, focus: "unknown" }, { ...input, questionId: 1.5 },
            { ...input, attemptId: "../another" }, { ...input, get focus() { throw Error("invalid"); } },
        ]) expect(await loadPriorInkFocus(bad as typeof input)).toEqual(unavailable);
        request.origin = "https://other.test";
        expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        request.origin = "https://app.test";
        request.cookie = "";
        expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        expect(calls).toHaveLength(0);
    });

    it("requires a registered student's canonical missed grade or a proven parent, and a matching subject", async () => {
        for (const options of [
            { guest: true }, { temporary: true }, { correct: true }, { retake: "custom" },
            { retake: "wrong", parentStudent: "other" }, { retake: "wrong", parentCorrect: true },
            { before: { plan: "pro" } },
        ] as const) {
            const { calls } = fixture(options);
            expect(await loadPriorInkFocus(input)).toEqual(unavailable);
            expect(calls.some(url => url.pathname.includes("feedback"))).toBe(false);
        }
        const { calls, current } = fixture();
        expect(await loadPriorInkFocus({ ...input, focus: "english.flow" })).toEqual(unavailable);
        current.question_results_full_evidence_hash = "sha256:" + "0".repeat(64);
        expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        expect(calls.some(url => url.pathname.includes("feedback"))).toBe(false);
    });

    it("withholds results on revocation, role or plan changes, and read errors", async () => {
        for (const after of [{ memberRole: "owner" }, { plan: "pro" }, { sessionGeneration: 2 }]) {
            fixture({ after });
            expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        }
        fixture({ error: true });
        expect(await loadPriorInkFocus(input)).toEqual(unavailable);
    });

    it("rejects a prior that escaped the owner, paper, return-time or status filter", async () => {
        for (const invalid of [
            { organization_id: "other" }, { student_profile_id: "other" }, { status: "draft" }, { exam_id: exam.id },
            { attempt_id: input.attemptId }, { attempt_id: "../escape" }, { returned_at: "2026-09-11T00:00:00.000100Z" },
            { returned_at: null }, { question_comments: {} }, { question_comments: Array(501).fill(comment) },
        ]) {
            fixture({ response: [{ ...prior, ...invalid }] });
            expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        }
    });

    it("ignores private, unrelated, incomplete, duplicate and malformed comments within a matched row", async () => {
        const invalid = [
            { inkFocus: "math.cases" }, { visibility: "teacher_only" }, { id: "plain" }, { body: "  " },
            { id: comment.id.replace(":3:", ":0:") }, { questionNumber: 0 }, { questionNumber: 2.3 },
        ].map((change, i) => ({ ...comment, questionId: i + 21, ...change }));
        const pair = { ...comment, id: "ink:v2:" + comment.id.slice(7) + ":1:" + "b".repeat(64), questionId: 5, questionNumber: 7 };
        fixture({ response: [{ ...prior, question_comments: [null, ...invalid, comment, comment, pair] }] });
        expect(await loadPriorInkFocus(input)).toEqual({
            status: "ok", matches: [ref, { ...ref, questionId: 5, questionNumber: 7 }], limited: false,
        });
    });

    it("caps both recent rows and the number of distinct references from any one paper", async () => {
        const many = Array.from({ length: 9 }, (_, i) => ({ ...prior, attempt_id: "p" + i }));
        fixture({ response: many });
        expect(await loadPriorInkFocus(input)).toEqual({
            status: "ok", limited: true, matches: many.slice(0, 8).map(row => ({ ...ref, attemptId: row.attempt_id })),
        });
        fixture({ response: [...many.slice(0, 8), { ...prior, student_profile_id: "other" }] });
        expect(await loadPriorInkFocus(input)).toEqual(unavailable);
        const comments = many.map((_, i) => ({ ...comment, questionId: i + 1, questionNumber: i + 1 }));
        fixture({ response: [{ ...prior, question_comments: comments }] });
        const result = await loadPriorInkFocus(input);
        expect(result).toMatchObject({ status: "ok", limited: true });
        if (result.status === "ok") expect(result.matches).toHaveLength(8);
    });
});
