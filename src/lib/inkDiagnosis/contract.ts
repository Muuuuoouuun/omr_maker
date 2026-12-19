import type { InkDiagnosis, InkVisionResult } from "./vision.server";
import type { InkSubject } from "./coaching";
import type { PrintEvidence } from "./printEvidence.server";

export type InkTarget = { attemptId: string; questionId: number; includeProblem: boolean; includePrevious?: boolean };
export type InkReviewRequest = InkTarget & { previewId: string; confirmed: true };
export type InkFailure = {
    status: "invalid_request" | "unauthorized" | "forbidden" | "rate_limited" | "unavailable" |
        "no_evidence" | "changed" | "too_complex" | "quota" | Exclude<InkVisionResult["status"], "ok">;
};

export type InkPreview = {
    status: "ready";
    previewId: string;
    questionNumber: number;
    evidenceId: string;
    /** Compared in the teacher's browser before suggesting a matching archived step. */
    previousEvidenceId?: string;
    previous?: {
        inkPng: string;
        stepIds: number[];
        selectedAnswer: number | null;
        sitting: "original" | "retake";
    };
    answerType: "numeric" | "choice";
    correctAnswer: number;
    selectedAnswer: number | null;
    inkPng: string;
    problemPng?: string;
    passagePngs?: string[];
    pageRatio?: number;
    sitting: "original" | "retake";
    subject: InkSubject;
};
export type InkReview = { status: "ok"; diagnosis: InkDiagnosis; printEvidence?: PrintEvidence } | InkFailure;
