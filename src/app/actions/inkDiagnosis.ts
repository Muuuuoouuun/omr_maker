"use server";

import { createHash, randomUUID } from "node:crypto";
import { authorizeSharedAiRecognition, releaseSharedAiRecognition } from "@/app/actions/premiumAccess";
import type { InkFailure, InkPreview, InkReview, InkReviewRequest, InkTarget } from "@/lib/inkDiagnosis/contract";
import { inkEvidenceId } from "@/lib/inkDiagnosis/evidenceId";
import { reusePrintedCrop } from "@/lib/inkDiagnosis/paperCache.server";
import type { MatchPrint, PrintEvidence } from "@/lib/inkDiagnosis/printEvidence.server";
import { extractInkEvidence, hasSubstantiveInk } from "@/lib/inkDiagnosis/geometry";
import { loadInkDiagnosisSource, recheckInkDiagnosisAccess, type InkDiagnosisSource } from "@/lib/inkDiagnosis/source.server";
import { analyzeInkVision, checkPrintedChoices, validateInkVisionInput, type InkVisionInput } from "@/lib/inkDiagnosis/vision.server";

function validTarget(input: InkTarget, confirmed = false) {
    if (!input || typeof input !== "object" || Array.isArray(input)
        || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) return false;
    const keys = ["attemptId", "questionId", "includeProblem"];
    if (Object.hasOwn(input, "includePrevious")) keys.push("includePrevious");
    if (confirmed) keys.push("confirmed", "previewId");
    return Reflect.ownKeys(input).length === keys.length
        && keys.every(key => {
            const descriptor = Object.getOwnPropertyDescriptor(input, key);
            return descriptor?.enumerable && Object.hasOwn(descriptor, "value");
        })
        && (!Object.hasOwn(input, "includePrevious") || typeof input.includePrevious === "boolean")
        && typeof input.includeProblem === "boolean"
        && typeof input.attemptId === "string" && !!input.attemptId.trim() && input.attemptId.length <= 256
        && Number.isSafeInteger(input.questionId) && input.questionId > 0;
}

type Prepared = { status: "prepared"; source: InkDiagnosisSource; preview: InkPreview; input: InkVisionInput; matchPrint?: MatchPrint };

// Recreate the exact approved pixels from the authenticated archive on both requests.
// Never accept image bytes, answer keys, history or stroke identifiers from the client.
async function prepare(target: InkTarget): Promise<Prepared | InkFailure> {
    const { attemptId, questionId, includeProblem } = target;
    const includePrevious = Object.hasOwn(target, "includePrevious") && target.includePrevious === true;
    const source = await loadInkDiagnosisSource({ attemptId, questionId }, includeProblem, includePrevious);
    if (source.status !== "loaded") return source;
    const evidence = extractInkEvidence(source.drawings, source.region);
    if (evidence.truncated) return { status: "too_complex" };
    if (!evidence.steps.length || !hasSubstantiveInk(evidence)) return { status: "no_evidence" };
    const previousSource = includePrevious && source.sitting === "retake" ? source.previous : undefined;
    const prior = previousSource && extractInkEvidence(previousSource.drawings, previousSource.region);
    if (prior?.truncated) return { status: "too_complex" };
    if (includePrevious && (!prior || !hasSubstantiveInk(prior))) return { status: "no_evidence" };
    if (!process.env.ANTHROPIC_API_KEY?.trim()) return { status: "unconfigured" };
    const [{ renderInkSheet, cropProblemPdf }, pdf] = await Promise.all([
        import("@/lib/inkDiagnosis/render.server"), includeProblem ? source.loadProblemPdf() : null,
    ]);
    const { subject, sitting } = source;
    const language = subject === "korean" || subject === "english";
    const passages = language ? source.passageRegions : undefined;
    const problem = pdf ? await reusePrintedCrop(source, pdf, source.region, passages, cropProblemPdf, language).catch(() => null) : null;
    const inkPng = await renderInkSheet(evidence, problem?.pageRatio);
    if (!inkPng || inkPng.length > 1_500_000) return { status: "too_complex" };
    const priorPng = prior && await renderInkSheet(prior, problem?.pageRatio);
    if (prior && (!priorPng || priorPng.length > 1_500_000)) return { status: "too_complex" };
    const previous = previousSource && prior && priorPng ? {
        inkPng: priorPng, stepIds: prior.steps.map(s => s.id),
        selectedAnswer: previousSource.selectedAnswer, sitting: previousSource.sitting,
    } : undefined;
    const { questionNumber, selectedAnswer, correctAnswer, answerType } = source;
    const passagePngs = problem?.passagePngs;
    const passageSize = passagePngs?.reduce((sum, part) => sum + part.length, 0) ?? 0;
    const input: InkVisionInput = {
        subject, sitting, inkPng, ...(previous && { previous }),
        ...(passagePngs && { passagePngs }), ...(problem && { problemPng: problem.png }),
        stepIds: evidence.steps.map(step => step.id), selectedAnswer, correctAnswer, answerType,
    };
    // Keep the React action response below the hosting platform's transfer limit.
    if (!validateInkVisionInput(input) || inkPng.length + (problem?.png.length ?? 0)
        + passageSize + (priorPng?.length ?? 0) > 3_400_000) return { status: "too_complex" };
    const evidenceId = inkEvidenceId(evidence);
    const previousEvidenceId = prior && inkEvidenceId(prior);
    const previewId = createHash("sha256").update(JSON.stringify([
        "ink-v1", source.accountId, source.organizationId, source.sessionGeneration, source.memberRole, includeProblem,
        attemptId, questionId, questionNumber, evidenceId, previousEvidenceId, input,
    ])).digest("hex");
    return {
        status: "prepared", source, input, matchPrint: problem?.matchPrint,
        preview: {
            status: "ready", previewId, evidenceId, subject, sitting, inkPng, questionNumber, selectedAnswer, correctAnswer, answerType,
            ...(previous && { previous, previousEvidenceId }),
            ...(passagePngs && { passagePngs }),
            ...(problem && { problemPng: problem.png, pageRatio: problem.pageRatio }),
        },
    };
}

/** Private review step. No provider requests or recognition charges. */
export async function previewInkDiagnosis(target: InkTarget): Promise<InkPreview | InkFailure> {
    try {
        if (!validTarget(target)) return { status: "invalid_request" };
        const result = await prepare(target);
        if (result.status !== "prepared") return result;
        if (!await recheckInkDiagnosisAccess(result.source)) return { status: "forbidden" };
        return result.preview;
    } catch {
        return { status: "unavailable" };
    }
}

async function runDiagnosis({ source, input, matchPrint }: Prepared): Promise<InkReview> {
    const id = randomUUID();
    const reserved = await authorizeSharedAiRecognition(id);
    if (!reserved.ok) return { status: "quota" };
    let review: InkReview | undefined;
    try {
        const { access } = reserved;
        if (!access.authoritative || !access.authenticated || access.plan !== "academy"
            || access.organizationId !== source.organizationId || access.actorUserId !== source.accountId
            || !await recheckInkDiagnosisAccess(source)) return { status: "forbidden" };
        review = await analyzeApprovedInk(input, matchPrint);
        return review;
    } finally {
        // Only the shared operation owns the reservation. A valid abstention is a completed review.
        if (review?.status !== "ok") {
            try { await releaseSharedAiRecognition(id); } catch { /* Preserve the original failure. */ }
        }
    }
}

async function analyzeApprovedInk(input: InkVisionInput, matchPrint?: MatchPrint): Promise<InkReview> {
    const result = await analyzeInkVision(input);
    if (result.status !== "ok") return { status: result.status };
    const diagnosis = checkPrintedChoices(input, result.diagnosis, matchPrint);
    if (diagnosis.kind === "abstain" ? diagnosis.stepId !== null
        : !diagnosis.stepId || !input.stepIds.includes(diagnosis.stepId)) {
        return { status: "invalid" };
    }
    if (diagnosis.comparison && (!input.previous?.stepIds.includes(diagnosis.comparison.priorStepId)
        || !diagnosis.stepId)) return { status: "invalid" };
    if (input.problemPng && (input.subject === "korean" || input.subject === "english")
        && (diagnosis.kind === "reasoning" || diagnosis.kind === "supported")) {
        // Verify only against the printed text layer of this approved crop. The model
        // cannot provide its own coordinates or gain access to the page's other text.
        let printEvidence: PrintEvidence = { status: "unverified" };
        try {
            printEvidence = matchPrint?.(diagnosis.explanation, input.subject) ?? printEvidence;
        } catch {
            // A PDF with an unusable text layer still permits manual visual comparison.
        }
        return { status: "ok", diagnosis, printEvidence };
    }
    return { status: "ok", diagnosis };
}

// Coalesce simultaneous requests for identical reviewed material and the same
// teacher session. Do not retain completed model responses or student images.
const pending = new Map<string, Promise<InkReview>>();

export async function requestInkDiagnosis(request: InkReviewRequest): Promise<InkReview> {
    try {
        if (!validTarget(request, true) || request.confirmed !== true || typeof request.previewId !== "string"
            || !/^[a-f0-9]{64}$/.test(request.previewId)) return { status: "invalid_request" };
        const prepared = await prepare(request);
        if (prepared.status !== "prepared") return prepared;
        const id = prepared.preview.previewId;
        if (request.previewId !== id) return { status: "changed" };
        let work = pending.get(id);
        if (!work) {
            work = runDiagnosis(prepared).finally(() => pending.delete(id));
            pending.set(id, work);
        }
        const review = await work;
        if (review.status === "ok" && !await recheckInkDiagnosisAccess(prepared.source)) return { status: "forbidden" };
        return review;
    } catch {
        return { status: "unavailable" };
    }
}
