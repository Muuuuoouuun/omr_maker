import type { QuestionPdfRegion } from "@/types/omr";

/** Visible pen geometry only. A partial erasure can split a stroke into fragments. */
export interface InkFragment {
    /** One-based position in the original page's replay, including non-pen paths. */
    strokeNumber: number;
    completedAt?: number;
    /** Page-normalized coordinates, even when rendering a question crop. */
    points: { x: number; y: number }[];
    /** Stored CSS px at writing time. Use 2 by default on a 595.28 × 841.89 reference page. */
    width?: number;
}

/** A spatial group of handwriting, ordered by the first visible stroke in the group. */
export interface InkStep {
    id: number;
    bounds: QuestionPdfRegion;
    fragments: InkFragment[];
    firstStroke: number;
    lastStroke: number;
    /** Times of the first and last stroke completions when available, in epoch ms. */
    startedAt?: number;
    endedAt?: number;
}

export interface InkEvidence {
    region: QuestionPdfRegion;
    steps: InkStep[];
    /** A safety limit interrupted extraction. Do not present a complete diagnosis. */
    truncated: boolean;
}
