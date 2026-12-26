import { afterEach, describe, expect, it, vi } from "vitest";
import {
    listStudentCanonicalFeedback, loadStudentCanonicalFeedback, markStudentCanonicalFeedbackOpened,
} from "@/app/actions/feedback";
import {
    buildFeedbackDownloadText, createAttemptFeedbackDraft, feedbackFromSupabaseRow, feedbackToSupabaseRow,
    loadLocalReturnedAttemptFeedback, type SupabaseAttemptFeedbackRow,
} from "@/lib/feedbackPersistence";
import {
    loadTeacherFeedbackWithGateway, returnTeacherFeedbackWithGateway, saveTeacherFeedbackWithGateway,
    type FeedbackGatewayClient,
} from "@/lib/feedbackServerGateway";
import { loadStudentReturnedFeedbackForAttempt } from "@/lib/studentFeedbackClient";
import { createSignedStudentSessionCookie } from "@/lib/studentServerSession";
import type { QuestionFeedbackComment } from "@/types/omr";
import { anchorStep, inkComment, linkInkComment, priorAnchorStep, unlinkInkComment } from "./feedback";
import { extractInkEvidence } from "./geometry";

const boundary = vi.hoisted(() => ({ cookie: "", client: vi.fn() }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers({ host: "school.test", origin: "https://school.test" }),
    cookies: async () => ({
        get: (key: string) => key === "omr_student_server_session" ? { value: boundary.cookie } : undefined,
    }),
}));
vi.mock("@/lib/supabaseServerAdmin", () => ({
    getSupabaseServerConfigFromEnv: () => ({ url: "https://example.invalid", serviceRoleKey: "test-only" }),
    createSupabaseAdminClient: boundary.client,
}));

const organizationId = "demo_org_0123456789abcdef01234567";
const teacher = {
    organizationId, organizationName: "테스트 학원", actorUserId: "teacher_0123456789abcdef",
    accountId: "teacher_0123456789abcdef", accountSessionGeneration: 1, sessionAuthority: "account" as const,
};
const attempt = { id: "attempt-a", organizationId, examId: "exam-a", studentProfileId: "student-a" };
const question = { questionId: 13, questionNumber: 16 };
const region = { page: 2, x: 0.1, y: 0.1, width: 0.4, height: 0.4 };
const strokes = [0.2, 0.36].map(y => JSON.stringify({
    mode: "pen", color: "#123456", points: [{ x: 0.2, y, p: 0.65 }, { x: 0.35, y, p: 0.45 }],
}));
const current = extractInkEvidence({ 2: strokes }, region);
const prior = extractInkEvidence({ 2: [...strokes].reverse() }, region);
const note = inkComment(question, current, 2, "이 단계의 근거를 다시 확인해 보세요.")!;

function signIn(studentId: string) {
    boundary.cookie = createSignedStudentSessionCookie({
        kind: "student", organizationId, studentId, name: "학생", identityType: "registered",
        accountId: "student_credential_" + (studentId === attempt.studentProfileId ? "a" : "b").repeat(32),
        credentialGeneration: 1,
    })!;
}

// Simulate only PostgREST and SQL receipts. The actions verify real signed student sessions.
function fixture() {
    let row: SupabaseAttemptFeedbackRow | undefined;
    const listColumns: string[] = [];
    const client: FeedbackGatewayClient = {
        from: () => ({ select(columns) {
            const filters = new Map<string, string>();
            const match = () => {
                const currentRow = row;
                return currentRow && [...filters].every(([key, value]) => Reflect.get(currentRow, key) === value)
                    ? structuredClone(currentRow) : null;
            };
            return {
                eq(key, value) { filters.set(key, value); return this; },
                order() { return this; },
                async maybeSingle() { return { data: match(), error: null }; },
                async limit() {
                    listColumns.push(columns);
                    // Even if storage returns surplus columns, the list response must omit the details.
                    const data = match();
                    return { data: data ? [data] : [], error: null };
                },
            };
        } }),
        async rpc(name, args) {
            if (args.p_organization_id !== organizationId) throw new Error("unexpected organization");
            if (name === "omr_validate_student_session_v1") {
                return { data: args.p_credential_generation === 1, error: null };
            }
            if (name === "omr_mark_feedback_opened_v2") {
                const visible = row?.status === "returned" && args.p_feedback_id === row.id
                    && args.p_student_profile_id === row.student_profile_id;
                return { data: visible ? structuredClone(row) : null, error: null };
            }
            if (name === "omr_save_feedback_v4") {
                row = { ...structuredClone(args.p_feedback as SupabaseAttemptFeedbackRow), revision: 1 };
            } else if (name === "omr_return_feedback_v4" && row?.status === "draft" && row.id === args.p_feedback_id) {
                row = { ...row, status: "returned", revision: 2 };
            } else throw new Error("unexpected feedback operation");
            return { data: { feedback: structuredClone(row) }, error: null };
        },
    };
    boundary.client.mockReturnValue(client);
    return { client, listColumns, stored: () => structuredClone(row!) };
}

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    boundary.cookie = "";
    boundary.client.mockReset();
});

describe("teacher-selected ink review criteria", () => {
    it.each([
        ["math.sign", false], ["korean.scope", true], ["english.scope", true],
    ] as const)("preserves %s only on the owner's returned detail (paired %s)", async (inkFocus, paired) => {
        vi.stubEnv("STUDENT_SESSION_SECRET", "student-focus-test-only-session-secret");
        signIn(attempt.studentProfileId);
        const db = fixture();
        const focused = { ...note, inkFocus };
        const anchor = paired ? linkInkComment(focused, "previous", prior, 1)! : focused;
        expect(anchor.inkFocus).toBe(inkFocus);
        const privateNote = {
            ...inkComment(question, current, 1, "교사 전용 메모")!, visibility: "teacher_only" as const,
        };
        const draft = createAttemptFeedbackDraft(attempt);
        draft.questionComments = [{ ...privateNote, inkFocus: "math.cases" }, anchor];
        const expected = [privateNote, anchor];
        expect((await saveTeacherFeedbackWithGateway(db.client, draft, teacher)).status).toBe("saved");
        const row = db.stored();
        expect(row.question_comments).toEqual(expected);
        expect(row.payload.questionComments).toEqual(expected);
        expect(feedbackFromSupabaseRow({ payload: row.payload }).questionComments).toEqual(expected);
        const latest = await loadTeacherFeedbackWithGateway(db.client, attempt.id, teacher);
        if (latest.status !== "loaded") throw new Error("missing teacher draft");
        expect(latest.item.feedback.questionComments).toEqual(expected);
        expect(await loadStudentCanonicalFeedback(attempt.id)).toEqual({ status: "not_found" });
        expect(await markStudentCanonicalFeedbackOpened(draft.id)).toEqual({ status: "not_found" });
        expect(await listStudentCanonicalFeedback()).toEqual({ status: "loaded", items: [] });

        expect((await returnTeacherFeedbackWithGateway(db.client, latest.item.feedback, teacher)).status).toBe("returned");
        const detail = await loadStudentCanonicalFeedback(attempt.id);
        if (detail.status !== "loaded") throw new Error("missing returned feedback");
        expect(detail.item.feedback.questionComments).toEqual([anchor]);
        const [restored] = detail.item.feedback.questionComments;
        expect(anchorStep(restored, current)).toBe(2);
        expect(priorAnchorStep(restored, "previous", prior)).toBe(paired ? 1 : null);
        expect(unlinkInkComment(restored)).toEqual(focused);
        const cache = new Map<string, string>();
        vi.stubGlobal("window", { localStorage: {
            getItem: (key: string) => cache.get(key) ?? null,
            setItem: (key: string, value: string) => cache.set(key, value),
        } });
        const readDetail = () => loadStudentReturnedFeedbackForAttempt(attempt.id, attempt.studentProfileId);
        expect((await readDetail())?.questionComments).toEqual([anchor]);
        expect(loadLocalReturnedAttemptFeedback(attempt.id)?.questionComments).toEqual([anchor]);
        const opened = await markStudentCanonicalFeedbackOpened(draft.id);
        expect(opened).toMatchObject({ status: "opened", item: { feedback: { questionComments: [anchor] } } });
        expect(JSON.stringify([detail, opened])).not.toMatch(/교사 전용 메모|math\.cases|teacher_only/);
        const list = await listStudentCanonicalFeedback();
        expect(list).toMatchObject({ status: "loaded", items: [{ feedback: { questionComments: [] } }] });
        expect(JSON.stringify(list)).not.toMatch(/inkFocus|ink:v|교사 전용 메모|이 단계의 근거/);
        expect(JSON.stringify(list)).not.toContain(inkFocus);
        expect(db.listColumns.join(",")).not.toMatch(/\*|question_comments|payload|summary/);

        signIn("student-b");
        // A caller-supplied owner ID and populated local cache cannot override a signed session.
        expect(await readDetail()).toBeNull();
        expect(await loadStudentCanonicalFeedback(attempt.id)).toEqual({ status: "not_found" });
        expect(await listStudentCanonicalFeedback()).toEqual({ status: "loaded", items: [] });
        expect(await markStudentCanonicalFeedbackOpened(draft.id)).toEqual({ status: "not_found" });
        boundary.cookie += "tampered";
        expect(await loadStudentCanonicalFeedback(attempt.id)).toEqual({ status: "unauthorized" });
    });

    it("exports only an approved criterion on the corresponding student-visible step", () => {
        const feedback = createAttemptFeedbackDraft(attempt);
        feedback.questionComments = [
            { ...note, inkFocus: "math.sign" },
            { ...note, id: "ordinary", body: "일반 메모", inkFocus: "math.cases" },
            { ...note, visibility: "teacher_only", body: "비공개", inkFocus: "math.model" },
        ];
        const text = buildFeedbackDownloadText(feedback);
        expect(text).toContain(`16. ${note.body}\n   다음 시험에서 확인할 기준 · 이항과 부호\n16. 일반 메모`);
        expect(text).not.toMatch(/비공개|경우 나누기|관계를 식으로|math\.|ink:v/);
    });

    it("does not trust extra criteria on malformed or ordinary notes in either copy of a stored row", () => {
        const row = feedbackToSupabaseRow(createAttemptFeedbackDraft(attempt), teacher);
        const untrusted = [
            { ...note, inkFocus: "math.unknown" },
            { ...note, inkFocus: "math.sign", id: "ordinary" },
            { ...note, inkFocus: "math.sign", id: "ink:v2:broken" },
            { ...note, inkFocus: "math.sign", id: note.id.replace("ink:v1:2:", "ink:v1:0:") },
            { ...note, inkFocus: "math.sign", questionNumber: 0 },
            { ...note, inkFocus: "math.sign", body: "장".repeat(901) },
            { ...note, inkFocus: "math.sign", visibility: undefined },
            { ...note, inkFocus: "math.sign", visibility: "teacher_only" },
        ] as QuestionFeedbackComment[];
        row.question_comments = untrusted;
        row.payload.questionComments = [{ ...note, inkFocus: "english.scope" }];
        const payload = { ...row.payload, questionComments: untrusted };
        for (const source of [row, { payload }]) {
            const comments = feedbackFromSupabaseRow(source).questionComments;
            expect(comments.map(comment => comment.body)).toEqual(untrusted.map(comment => comment.body));
            for (const comment of comments) expect(comment).not.toHaveProperty("inkFocus");
        }
    });
});
