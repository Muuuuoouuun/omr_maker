/** Reject oversized documents and ambiguous whole-page crops before any model request. */
export const MAX_PROBLEM_PDF_BYTES = 32 * 1024 * 1024;
export const MAX_REGION_FRACTION = 0.5;

/** Allow an English clause with both sides of a contrast, including spaces. */
export function maxInkCitationChars(english: boolean) {
    return english ? 120 : 80;
}
