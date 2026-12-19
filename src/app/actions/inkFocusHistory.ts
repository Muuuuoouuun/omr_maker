"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalUtcTimestampMicrosecondKey as timestamp } from "@/lib/canonicalCollectionContract";
import type { SupabaseAttemptFeedbackRow } from "@/lib/feedbackPersistence";
import { FEEDBACK_COMMENT_MAX_COUNT } from "@/lib/feedbackServerGateway";
import { parseAnchor, MAX_INK_COMMENT } from "@/lib/inkDiagnosis/anchorFormat";
import { focusSubject, validInkFocus, type InkFocus, type InkFocusHistory, type InkFocusRef } from "@/lib/inkDiagnosis/focus";
import { loadInkFocusTarget, recheckInkDiagnosisAccess } from "@/lib/inkDiagnosis/source.server";
import { isSafeRemoteAssetScopeSegment } from "@/lib/remoteAssetContract.server";

const LIMIT = 8;
const unavailable = { status: "unavailable" } as const;
const columns = ["organization_id", "student_profile_id", "status", "returned_at", "attempt_id", "exam_id", "question_comments"] as const;
type Row = Pick<SupabaseAttemptFeedbackRow, typeof columns[number]>;
type Target = NonNullable<Awaited<ReturnType<typeof loadInkFocusTarget>>>;
type Input = { attemptId: string; questionId: number; focus: InkFocus };

function validId(id: string) {
    return isSafeRemoteAssetScopeSegment(id) && id === id.trim();
}

function references(rows: Row[], target: Target, focus: InkFocus): InkFocusHistory {
    const matches: InkFocusRef[] = [];
    const seen = new Set<string>();
    let limited = rows.length > LIMIT;
    for (const row of rows) {
        const at = timestamp(row?.returned_at);
        if (!at || at >= target.startedAt || row.status !== "returned"
            || row.organization_id !== target.access.organizationId || row.student_profile_id !== target.studentProfileId
            || !validId(row.exam_id) || row.exam_id === target.examId || !validId(row.attempt_id) || row.attempt_id === target.attemptId
            || seen.has(row.attempt_id) || !Array.isArray(row.question_comments)
            || row.question_comments.length > FEEDBACK_COMMENT_MAX_COUNT) return unavailable;
        if (seen.size === LIMIT) break;
        seen.add(row.attempt_id);
        const questions = new Set<number>();
        for (const comment of row.question_comments) {
            if (comment?.inkFocus !== focus || !parseAnchor(comment, true)
                || typeof comment.body !== "string" || !comment.body.trim() || comment.body.length > MAX_INK_COMMENT) continue;
            const { questionId, questionNumber } = comment;
            if (!Number.isSafeInteger(questionId) || questionId <= 0 || !Number.isSafeInteger(questionNumber)
                || questionNumber <= 0 || questions.has(questionId)) continue;
            questions.add(questionId);
            if (matches.length === LIMIT) { limited = true; break; }
            matches.push({ attemptId: row.attempt_id, examId: row.exam_id, questionId, questionNumber });
        }
    }
    return { status: "ok", matches, limited };
}

/** Return candidate links only. The viewer matches each one to that sitting's canonical grade. */
export async function loadPriorInkFocus(input: Input): Promise<InkFocusHistory> {
    try {
        if (!input || typeof input !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(input))
            || Reflect.ownKeys(input).length !== 3 || !["attemptId", "questionId", "focus"].every(key => {
                const field = Object.getOwnPropertyDescriptor(input, key);
                return field?.enumerable && Object.hasOwn(field, "value");
            }) || !validInkFocus(input.focus)) return unavailable;
        const { attemptId, questionId, focus } = input;
        const target = await loadInkFocusTarget({ attemptId, questionId }, focusSubject(focus));
        if (!target) return unavailable;
        const client = target.client as unknown as Pick<SupabaseClient, "from">;
        const { data, error } = await client.from("omr_attempt_feedback").select(columns.join(","))
            .eq("organization_id", target.access.organizationId).eq("student_profile_id", target.studentProfileId)
            .eq("status", "returned").neq("exam_id", target.examId).lt("returned_at", target.startedAt)
            // Passing a JS array here would encode a PostgreSQL array instead of JSONB containment.
            .contains("question_comments", JSON.stringify([{ inkFocus: focus, visibility: "student_visible" }]))
            .order("returned_at", { ascending: false }).order("attempt_id", { ascending: true }).limit(LIMIT + 1);
        if (error || !Array.isArray(data) || data.length > LIMIT + 1) return unavailable;
        const result = references(data as unknown as Row[], target, focus);
        return await recheckInkDiagnosisAccess(target.access) ? result : unavailable;
    } catch {
        return unavailable;
    }
}
