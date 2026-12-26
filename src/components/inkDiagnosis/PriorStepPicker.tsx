"use client";

import { useId, useMemo, useRef, useState } from "react";
import { canonicalUtcTimestampMicrosecondKey as timestamp } from "@/lib/canonicalCollectionContract";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { sameQuestionDefinition } from "@/lib/mistakeHistory";
import { resolveAttemptGrading } from "@/lib/premiumAnalytics";
import { inkEvidenceId } from "@/lib/inkDiagnosis/evidenceId";
import {
    hasPriorAnchor, isInkComment, linkInkComment, MAX_INK_COMMENT, priorAnchorStep, unlinkInkComment,
} from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence, resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import { resolveInkSubject } from "@/lib/inkDiagnosis/resolveSubject";
import { compareInkSittings } from "@/lib/inkDiagnosis/retakes";
import type { InkEvidence } from "@/lib/inkDiagnosis/types";
import type { Attempt, QuestionFeedbackComment, QuestionPdfRegion, QuestionResult } from "@/types/omr";
import type { CompareInkProps } from "./CompareInk";
import InkLens from "./InkLens";
import styles from "./PriorStepPicker.module.css";

type Props = {
    attempt: Attempt;
    row: QuestionResult;
    comment: QuestionFeedbackComment;
    loadSitting: CompareInkProps["loadSitting"];
    disabled: boolean;
    suggestedStepId?: number;
    suggestedEvidenceId?: string;
    onChange(next: QuestionFeedbackComment): void;
};

function registeredArchive(attempt: Attempt) {
    const { drawingsRef: ref, handwriting } = attempt;
    const nested = handwriting?.strokesRef;
    return attempt.status === "completed" && !attempt.questionResultsSource && attempt.handwritingArchived === true
        && (!handwriting || handwriting.status === "saved")
        && (!ref || !nested || (ref.key === nested.key && ref.store === nested.store))
        && [ref, nested].every(r => !r || r.store !== "remote" || (r.kind === "attempt_handwriting"
            && r.attemptId === attempt.id && r.organizationId === attempt.organizationId
            && (!r.examId || r.examId === attempt.examId)))
        && attempt.identityType === "registered" && !attempt.guestId && !!attempt.organizationId?.trim()
        && !!attempt.studentId?.trim() && !/^guest:/i.test(attempt.studentId.trim())
        && attempt.studentProfileId === attempt.studentId;
}

function sameBox(a: QuestionPdfRegion, b: QuestionPdfRegion) {
    return a.page === b.page && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// A comparison accepts legacy chains too. This editor only links a submitted
// wrong-question retake to the original, with explicit crops in both versions.
function currentTarget(attempt: Attempt, row: QuestionResult) {
    const { retake, questionResults: rows } = attempt;
    if (!registeredArchive(attempt) || retake?.mode !== "wrong" || !Array.isArray(rows) || !row.pdfRegion
        || typeof retake.sourceAttemptId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(retake.sourceAttemptId)
        || retake.sourceAttemptId === attempt.id
        || !timestamp(retake.createdAt) || !Array.isArray(retake.questionIds) || !retake.questionIds.includes(row.questionId)
        || row.retakeSourceAttemptId !== retake.sourceAttemptId || row.retakeMode !== retake.mode
        || row.status === "ungraded" || !attempt.answers || row.selectedAnswer !== attempt.answers[row.questionId]) return;
    const grading = resolveAttemptGrading({
        id: attempt.examId, title: attempt.examTitle, createdAt: attempt.startedAt, questions: [],
    }, attempt);
    if (grading.source !== "canonical_submission") return;
    const submitted = rows.find(item => item.questionId === row.questionId);
    if (!submitted || !sameQuestionDefinition(submitted, row)) return;
    // A serialized report row may have a different property order.
    if (submitted !== row && buildCanonicalQuestionResultEvidence(attempt, [submitted]).questionResultsFullEvidenceHash
        !== buildCanonicalQuestionResultEvidence(attempt, [row]).questionResultsFullEvidenceHash) return;
    const region = resolveInkRegion(row, rows);
    if (region) return { sourceId: retake.sourceAttemptId, region };
}

type Target = NonNullable<ReturnType<typeof currentTarget>>;

async function priorWork({ attempt, row, loadSitting }: Props, { sourceId, region }: Target) {
    const loaded = await loadSitting(sourceId);
    if (!loaded?.drawings) return;
    const first = loaded.attempt;
    if (first.id !== sourceId || first.retake || !registeredArchive(first)
        || first.organizationId !== attempt.organizationId || first.studentId !== attempt.studentId
        || first.examId !== attempt.examId || first.groupId !== attempt.groupId) return;
    const start = timestamp(first.startedAt), end = timestamp(first.finishedAt), next = timestamp(attempt.startedAt);
    if (!start || !end || !next || end < start || end > next) return;

    const items = compareInkSittings(attempt, row, [first])?.items;
    const original = items?.find(item => item.kind === "original" && item.attempt.id === sourceId);
    const current = items?.find(item => item.kind === "retake" && item.isSelected);
    if (!original || !current) return;
    const previous = original.row;
    const passages = previous.passagePdfRegions ?? [], linked = row.passagePdfRegions ?? [];
    if ((previous.status !== "wrong" && previous.status !== "unanswered")
        || !first.answers || first.answers[previous.questionId] !== previous.selectedAnswer
        || resolveInkSubject(previous, first.examTitle) !== resolveInkSubject(row, attempt.examTitle)
        || !previous.pdfRegion || !row.pdfRegion || !sameBox(previous.pdfRegion, row.pdfRegion)
        || previous.pdfLocation?.page !== row.pdfLocation?.page || previous.pdfLocation?.x !== row.pdfLocation?.x
        || previous.pdfLocation?.y !== row.pdfLocation?.y || passages.length !== linked.length
        || !passages.every((box, i) => sameBox(box, linked[i]))) return;
    const crop = resolveInkRegion(previous, first.questionResults!);
    if (!crop || !sameBox(crop, region)) return;
    const evidence = extractInkEvidence(loaded.drawings, crop);
    if (!evidence.truncated && evidence.steps.length) return evidence;
}

function Picker(props: Props & { target: Target }) {
    const { target, comment, disabled, suggestedEvidenceId, suggestedStepId, onChange } = props;
    const [state, setState] = useState<"idle" | "loading" | "error" | InkEvidence>("idle");
    const [choice, setChoice] = useState<number>();
    const button = useRef<HTMLButtonElement>(null);
    const panelId = useId();
    const evidence = typeof state === "object" ? state : undefined;
    const paired = hasPriorAnchor(comment);
    const saved = useMemo(() => evidence && priorAnchorStep(comment, target.sourceId, evidence),
        [comment, target.sourceId, evidence]);
    const suggestion = useMemo(() => {
        if (!paired && evidence && suggestedEvidenceId && evidence.steps.some(s => s.id === suggestedStepId)
            && inkEvidenceId(evidence) === suggestedEvidenceId) return suggestedStepId;
    }, [evidence, paired, suggestedEvidenceId, suggestedStepId]);
    const selected = choice ?? saved ?? suggestion ?? evidence?.steps[0].id;

    function close() {
        setState("idle");
        setChoice(undefined);
        button.current?.focus({ preventScroll: true });
    }
    async function toggle() {
        if (disabled || state === "loading") return;
        if (evidence) return close();
        setState("loading");
        try {
            setState(await priorWork(props, target) ?? "error");
        } catch {
            setState("error");
        }
    }

    return <section className={styles.picker} aria-label="본시험 필기 연결">
        <div className={styles.actions} aria-busy={state === "loading"}>
            <button ref={button} type="button" className={styles.toggle} disabled={disabled || state === "loading"}
                aria-expanded={!!evidence} aria-controls={evidence ? panelId : undefined}
                onClick={() => void toggle()}>
                {evidence ? "본시험 필기 닫기" : paired ? "본시험 표시 확인" : "본시험에도 표시"}
            </button>
            {paired && <button type="button" className={styles.remove} disabled={disabled}
                onClick={() => { close(); onChange(unlinkInkComment(comment)); }}>본시험 표시 삭제</button>}
        </div>
        {state === "loading" && <small role="status">본시험 필기를 불러오는 중입니다.</small>}
        {state === "error" && <small role="alert">같은 문항의 본시험 필기를 확인할 수 없습니다. 다시 시도해 주세요.</small>}
        {evidence && selected && <div id={panelId} className={styles.preview}>
            <small>{saved ? `본시험 ${saved}단계에 연결되어 있습니다.`
                : paired ? "이전 표시와 필기가 일치하지 않습니다. 연결할 단계를 다시 골라 주세요."
                    : suggestion ? `AI가 제안한 본시험 ${suggestion}단계를 확인하고 연결할 단계를 골라 주세요.`
                        : "재시험 메모와 연결할 본시험 단계를 골라 주세요."}</small>
            <InkLens evidence={evidence} selectedStepId={selected} onSelectStep={setChoice}
                focusStepId={saved ?? suggestion} />
            <button type="button" className="btn btn-secondary" disabled={disabled || saved === selected}
                onClick={() => {
                    const next = linkInkComment(comment, target.sourceId, evidence, selected);
                    if (next) { close(); onChange(next); }
                }}>본시험 {selected}단계 연결</button>
        </div>}
    </section>;
}

export default function PriorStepPicker(props: Props) {
    const { attempt, row, comment } = props;
    const target = useMemo(() => {
        try { return currentTarget(attempt, row); }
        catch { return undefined; }
    }, [attempt, row]);
    if (!target || !isInkComment(comment) || comment.questionId !== row.questionId
        || comment.questionNumber !== row.questionNumber || typeof comment.body !== "string"
        || !comment.body.trim() || comment.body.length > MAX_INK_COMMENT) return null;
    // A late response must never enter a different question or note.
    const key = JSON.stringify([attempt.id, attempt.questionResultsFullEvidenceHash, target.sourceId, row.questionId, comment.id]);
    return <Picker key={key} {...props} target={target} />;
}
