"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { readEffectiveWorkspacePlan } from "@/lib/effectiveWorkspacePlanGateway";
import { notebookQuestions, type NotebookResult, type NotebookChange } from "@/lib/studentMistakeNotebook";
import { cookies, headers } from "next/headers";
import {
    createSupabaseAdminClient,
    getSupabaseServerConfigFromEnv,
} from "@/lib/supabaseServerAdmin";
import {
    listStudentAttemptsWithGateway,
    loadStudentAttemptWithGateway,
    type StudentAttemptReadGatewayClient,
} from "@/lib/studentAttemptReadGateway";
import type {
    StudentAttemptDetailResult,
    StudentAttemptListResult,
} from "@/lib/studentAttemptHistoryContract";
import { isSameOriginServerActionRequest } from "@/lib/serverActionSecurity";
import {
    resolveAuthorizedStudentSessionCookie,
    STUDENT_SERVER_SESSION_COOKIE,
    type StudentSessionValidationClient,
    type StudentServerSession,
} from "@/lib/studentServerSession";

type StudentAttemptActionContext = {
    client: StudentAttemptReadGatewayClient & SupabaseClient;
    session: StudentServerSession;
} | { status: "local_only" | "unauthorized" | "service_unavailable" };

async function actionContext(): Promise<StudentAttemptActionContext> {
    const headerStore = await headers();
    if (!isSameOriginServerActionRequest(headerStore)) return { status: "unauthorized" };
    const config = getSupabaseServerConfigFromEnv();
    if (!config) {
        return { status: process.env.NODE_ENV === "production" ? "service_unavailable" : "local_only" };
    }
    const client = createSupabaseAdminClient(config) as unknown as StudentAttemptReadGatewayClient
        & StudentSessionValidationClient & SupabaseClient;
    const cookieStore = await cookies();
    const validation = await resolveAuthorizedStudentSessionCookie(
        cookieStore.get(STUDENT_SERVER_SESSION_COOKIE)?.value,
        client,
    );
    if (validation.status === "service_unavailable") return { status: "service_unavailable" };
    if (validation.status !== "active") return { status: "unauthorized" };
    const session = validation.identity;
    return {
        client,
        session,
    };
}

export async function listStudentCanonicalAttempts(): Promise<StudentAttemptListResult> {
    try {
        const context = await actionContext();
        if ("status" in context) return context;
        const plan = context.session.identityType === "registered"
            ? await readEffectiveWorkspacePlan(context.client, context.session.organizationId).catch(() => null)
            : null;
        return listStudentAttemptsWithGateway(context.client, context.session, !!plan?.authoritative && plan.plan !== "free");
    } catch (error) {
        return {
            status: "service_unavailable",
            error: error instanceof Error ? error.message : "Student attempt list failed",
        };
    }
}

export async function loadStudentCanonicalAttempt(
    attemptId: string,
): Promise<StudentAttemptDetailResult> {
    try {
        const context = await actionContext();
        if ("status" in context) return context;
        return loadStudentAttemptWithGateway(context.client, attemptId, context.session, async () => {
            const access = await readEffectiveWorkspacePlan(context.client, context.session.organizationId);
            return access.authoritative && access.plan !== "free";
        });
    } catch (error) {
        return {
            status: "service_unavailable",
            error: error instanceof Error ? error.message : "Student attempt load failed",
        };
    }
}

const unavailable = "오답노트를 불러오거나 저장하지 못했습니다. 잠시 후 다시 시도해주세요.";
const failure = (message: string) => ({ status: "error" as const, message });

async function notebookContext() {
    const context = await actionContext();
    if ("status" in context) return failure(context.status === "unauthorized" ? "등록 학생 계정으로 다시 로그인해주세요." : unavailable);
    if (context.session.identityType !== "registered") return failure("등록 학생 계정으로 로그인해주세요.");
    const access = await readEffectiveWorkspacePlan(context.client, context.session.organizationId);
    if (!access.authoritative) return failure(unavailable);
    if (access.plan === "free") return failure("오답노트는 Pro 이상 학원에서 사용할 수 있습니다.");
    return context;
}

export async function listStudentMistakeNotebooks() {
    try {
        const context = await notebookContext();
        if ("status" in context) return context;
        const result = await listStudentAttemptsWithGateway(context.client, context.session);
        if (result.status !== "loaded") return failure(unavailable);
        const attempts = result.attempts.flatMap(attempt => {
            if (attempt.questionResultsSource === "legacy_derived_current_exam") return [];
            const missed = attempt.questionResults.filter(q => q.status === "wrong" || q.status === "unanswered").length;
            return missed ? [{ id: attempt.id, title: attempt.examTitle, finishedAt: attempt.finishedAt, missed }] : [];
        });
        return { status: "loaded" as const, attempts };
    } catch { return failure(unavailable); }
}

export async function studentMistakeNotebook(attemptId: string, change?: NotebookChange): Promise<NotebookResult> {
    if (typeof attemptId !== "string" || !attemptId.trim() || attemptId.length > 256) return failure("응시 기록을 확인해주세요.");
    if (change !== undefined && (!change || !Number.isSafeInteger(change.questionId) || change.questionId < 1
        || !Number.isSafeInteger(change.revision) || change.revision < 0
        || typeof change.body !== "string" || change.body.length > 1500)) return failure("문항과 메모를 확인해주세요.");

    try {
        const context = await notebookContext();
        if ("status" in context) return context;
        const { client, session } = context;
        const result = await loadStudentAttemptWithGateway(client, attemptId, session, undefined, change ? "save_note" : "notebook");
        if (result.status === "service_unavailable") return failure(unavailable);
        if (result.status !== "loaded" || !result.detail.trustedReview) return failure("제출 당시 채점 근거를 확인할 수 없는 응시입니다.");

        const questions = notebookQuestions(result.detail.trustedReview);
        const notes = client.from("omr_student_mistake_notes");
        const scope = { organization_id: session.organizationId, student_id: session.studentId, attempt_id: result.detail.attempt.id };
        if (change) {
            if (!questions.some(q => q.id === change.questionId)) return failure("이 응시의 오답 또는 미응답 문항을 선택해주세요.");
            const key = { ...scope, question_id: change.questionId };
            const values = { body: change.body, revision: change.revision + 1 };
            const write = change.revision === 0
                ? notes.insert({ ...key, ...values })
                : notes.update(values).match({ ...key, revision: change.revision });
            const { data, error } = await write.select("revision").maybeSingle();
            if (error && error.code !== "23505") return failure(unavailable);
            if (!data) {
                const current = await notes.select("body,revision").match(key).maybeSingle();
                if (current.error || !current.data) return failure(unavailable);
                return { status: "conflict", body: current.data.body, revision: current.data.revision };
            }
            return { status: "saved", revision: values.revision };
        }
        const { data, error } = await notes.select("question_id,body,revision").match(scope);
        if (error) return failure(unavailable);
        const byQuestion = new Map(data.map(row => [row.question_id, row]));
        return { status: "loaded", title: result.detail.attempt.examTitle, questions: questions.map(q => ({
            ...q, body: byQuestion.get(q.id)?.body ?? "", revision: byQuestion.get(q.id)?.revision ?? 0,
        })) };
    } catch { return failure(unavailable); }
}
