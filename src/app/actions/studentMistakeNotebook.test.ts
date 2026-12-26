import { beforeEach, describe, expect, it, vi } from "vitest";
const controls = vi.hoisted(() => ({
    validate: vi.fn(), plan: vi.fn(), detail: vi.fn(), list: vi.fn(), from: vi.fn(), origin: vi.fn(),
}));
vi.mock("next/headers", () => ({
    headers: async () => new Headers(),
    cookies: async () => ({ get: () => ({ value: "signed-test-cookie" }) }),
}));
vi.mock("@/lib/serverActionSecurity", () => ({ isSameOriginServerActionRequest: controls.origin }));
vi.mock("@/lib/supabaseServerAdmin", () => ({
    getSupabaseServerConfigFromEnv: () => ({}), createSupabaseAdminClient: () => ({ from: controls.from }),
}));
vi.mock("@/lib/studentServerSession", () => ({
    STUDENT_SERVER_SESSION_COOKIE: "student", resolveAuthorizedStudentSessionCookie: controls.validate,
}));
vi.mock("@/lib/studentAttemptReadGateway", () => ({ loadStudentAttemptWithGateway: controls.detail, listStudentAttemptsWithGateway: controls.list }));
vi.mock("@/lib/effectiveWorkspacePlanGateway", () => ({ readEffectiveWorkspacePlan: controls.plan }));
import { listStudentMistakeNotebooks, studentMistakeNotebook } from "./studentAttempts";

const owner = { organizationId: "org", studentId: "s1", identityType: "registered" };
const key = { organization_id: "org", student_id: "s1", attempt_id: "a1", question_id: 1 };
const review = {
    questionResults: [
        { questionId: 2, questionNumber: 2, correctAnswer: 4, status: "unanswered" },
        { questionId: 1, questionNumber: 1, selectedAnswer: 3, correctAnswer: 1, status: "wrong" },
        { questionId: 3, questionNumber: 3, status: "correct" },
        { questionId: 4, questionNumber: 4, status: "ungraded" },
    ],
    questions: [{ id: 1, label: "운동량", explanation: "단위를 확인하세요." }],
};

beforeEach(() => {
    vi.resetAllMocks();
    controls.origin.mockReturnValue(true);
    controls.validate.mockResolvedValue({ status: "active", identity: owner });
    controls.plan.mockResolvedValue({ authoritative: true, plan: "pro" });
    controls.detail.mockResolvedValue({ status: "loaded", detail: { attempt: { id: "a1", examTitle: "물리" }, trustedReview: review } });
});

describe("student mistake notebook", () => {
    it("collects mistakes by attempt without sending answers or including perfect and legacy exams", async () => {
        const first = { id: "a1", examTitle: "물리", finishedAt: "2026-12-10T02:00:00Z", questionResults: review.questionResults };
        controls.list.mockResolvedValue({ status: "loaded", attempts: [
            first, { ...first, id: "perfect", questionResults: [{ status: "correct" }] },
            { ...first, id: "legacy", questionResultsSource: "legacy_derived_current_exam" },
        ] });
        expect(await listStudentMistakeNotebooks()).toEqual({ status: "loaded", attempts: [
            { id: "a1", title: "물리", finishedAt: first.finishedAt, missed: 2 },
        ] });
        expect(controls.list).toHaveBeenCalledWith(expect.anything(), owner);
        controls.plan.mockResolvedValue({ authoritative: true, plan: "free" });
        expect((await listStudentMistakeNotebooks()).status).toBe("error");
        expect(controls.list).toHaveBeenCalledTimes(1);
    });

    it("loads only the signed owner's missed questions, with the submitted key and saved revisions", async () => {
        const match = vi.fn().mockResolvedValue({ data: [{ question_id: 1, body: "단위", revision: 2 }], error: null });
        controls.from.mockReturnValue({ select: () => ({ match }) });
        expect(await studentMistakeNotebook("a1")).toMatchObject({
            status: "loaded", title: "물리", questions: [
                { id: 1, selected: 3, correct: 1, explanation: "단위를 확인하세요.", body: "단위", revision: 2 },
                { id: 2, selected: null, correct: 4, body: "", revision: 0 },
            ],
        });
        expect(controls.detail).toHaveBeenCalledWith(expect.anything(), "a1", owner, undefined, "notebook");
        expect(match).toHaveBeenCalledWith({ organization_id: "org", student_id: "s1", attempt_id: "a1" });
    });

    it.each(["unsigned", "guest", "foreign", "free", "unverified", "cross-origin"])("rejects %s reads and writes", async mode => {
        if (mode === "unsigned") controls.validate.mockResolvedValue({ status: "absent" });
        if (mode === "guest") controls.validate.mockResolvedValue({ status: "active", identity: { ...owner, identityType: "guest" } });
        if (mode === "foreign") controls.detail.mockResolvedValue({ status: "not_found" });
        if (mode === "free") controls.plan.mockResolvedValue({ authoritative: true, plan: "free" });
        if (mode === "unverified") controls.detail.mockResolvedValue({ status: "loaded", detail: { attempt: {} } });
        if (mode === "cross-origin") controls.origin.mockReturnValue(false);
        expect((await studentMistakeNotebook("a1")).status).toBe("error");
        expect((await studentMistakeNotebook("a1", { questionId: 1, revision: 0, body: "메모" })).status).toBe("error");
        expect(controls.from).not.toHaveBeenCalled();
    });

    it("creates an owned note, compares revisions on edits, and returns the current text on conflict", async () => {
        const maybeSingle = vi.fn().mockResolvedValueOnce({ data: { revision: 1 } })
            .mockResolvedValueOnce({ data: { revision: 2 } }).mockResolvedValueOnce({ data: null })
            .mockResolvedValueOnce({ data: { body: "다른 탭", revision: 3 } });
        const query = { select: vi.fn(), match: vi.fn(), insert: vi.fn(), update: vi.fn(), maybeSingle };
        for (const method of [query.select, query.match, query.insert, query.update]) method.mockReturnValue(query);
        controls.from.mockReturnValue(query);
        const save = (revision: number) => studentMistakeNotebook("a1", { questionId: 1, body: "복습", revision });
        expect(await save(0)).toEqual({ status: "saved", revision: 1 });
        expect(query.insert).toHaveBeenCalledWith({ ...key, body: "복습", revision: 1 });
        expect(controls.detail).toHaveBeenCalledWith(expect.anything(), "a1", owner, undefined, "save_note");
        expect(await save(1)).toEqual({ status: "saved", revision: 2 });
        expect(query.match).toHaveBeenCalledWith({ ...key, revision: 1 });
        expect(await save(2)).toEqual({ status: "conflict", body: "다른 탭", revision: 3 });
        expect(query.match).toHaveBeenLastCalledWith(key);
        expect((await studentMistakeNotebook("a1", { questionId: 3, revision: 0, body: "정답" })).status).toBe("error");
        expect(query.insert).toHaveBeenCalledTimes(1);
    });
});
