import type { QuestionResult } from "@/types/omr";

type GradeRow = Pick<QuestionResult, "questionId" | "questionNumber" | "status" | "pdfLocation" | "pdfRegion">;

export function buildPdfGradeMarks(results: GradeRow[]) {
    return results.flatMap(({ questionId, questionNumber, status, pdfLocation, pdfRegion }) => {
        if (status !== "correct" && status !== "wrong" && status !== "unanswered") return [];
        const anchor = pdfLocation ?? pdfRegion;
        if (!anchor || !Number.isInteger(anchor.page) || anchor.page < 1
            || ![anchor.x, anchor.y].every(value => value >= 0 && value <= 1 && Number.isFinite(value))) return [];
        return [{ questionId, questionNumber, status, page: anchor.page, x: anchor.x, y: anchor.y }];
    });
}

export type PdfGradeMark = ReturnType<typeof buildPdfGradeMarks>[number];

// The number sits in the upper left of a broad loop. The PDF locator anchors above the first digit, so the slash crosses slightly below and to its right.
export function pencilLayout(correct: boolean) {
    return correct
        ? { width: 0.156, anchorX: 0.31, anchorY: 0.35 }
        : { width: 0.064, anchorX: 0.36, anchorY: 0.27 };
}
export const pencilSize = 320;

// Stable per question, including when revisiting a page or exporting it.
export function paintPencilMark(ctx: CanvasRenderingContext2D, questionId: number, correct: boolean) {
    let seed = Math.imul(questionId + 17, 2654435761);
    const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
    seed = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
    const jitter = () => random() - 0.5;
    const size = pencilSize;
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.scale(size / 100, size / 100);
    ctx.translate(50, 50);
    ctx.rotate(jitter() * (correct ? 0.65 : 0.15));
    // Cross the two ends on the right, leaving the main clockwise arc uninterrupted.
    const start = -0.46 + jitter() * 0.28;
    const sweep = Math.PI * 2 + 1.04 + jitter() * 0.25;
    const radius = 36.5 + jitter() * 3;
    const bend = jitter() * 6;
    const steps = correct ? 170 : 76;
    const spine = Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps;
        const a = start + t * sweep;
        const r = radius + 0.72 * Math.sin(3 * a + start) + 0.32 * Math.cos(5 * a)
            + 13 * t ** 11 + 13 * (1 - t) ** 11 - 2.5 * Math.cos(a);
        const x = correct ? r * Math.cos(a) - 2 * Math.sin(a) : 66 * (t - 0.5) + bend * Math.sin(Math.PI * t);
        const y = correct ? (r + 1.7 + bend * 0.75) * Math.sin(a) : 41 - 82 * t + 1.5 * Math.sin(5 * t);
        const pressure = (0.85 + 0.16 * Math.sin(t * 10) + 0.08 * Math.sin(t * 24))
            * (correct ? 0.52 - 0.28 * t ** 7 - 0.13 * (1 - t) ** 8 : 1 - 0.55 * t ** 6 - 0.27 * (1 - t) ** 8);
        return { x, y, pressure, nx: correct ? Math.cos(a) : 0.78, ny: correct ? Math.sin(a) : 0.63 };
    });

    // Individual ridges of the pencil tip leave thin, intermittently broken tracks.
    ctx.lineCap = "round";
    for (let i = 0; i < 92; i++) {
        const offset = (jitter() + jitter()) * 6;
        ctx.strokeStyle = random() < 0.35 ? "#941735" : "#c72747";
        ctx.globalAlpha = (0.16 + random() * 0.32) * (correct ? 0.48 : 1);
        ctx.lineWidth = (0.28 + random() * 0.54) * (correct ? 0.65 : 1);
        ctx.beginPath();
        const first = Math.floor(random() * steps * (correct ? 0.018 : 0.035));
        const last = steps - Math.floor(random() * steps * (correct ? 0.02 : 0.06));
        for (let j = first; j <= last; j++) {
            const { x, y, nx, ny, pressure } = spine[j];
            const d = offset * pressure + jitter() * 0.6;
            if (j === first || random() < 0.12) ctx.moveTo(x + nx * d, y + ny * d);
            else ctx.lineTo(x + nx * d, y + ny * d);
        }
        ctx.stroke();
    }
    ctx.restore();

    // Simulate paper tooth at two scales, leaving some white flecks in dense pigment.
    const pixels = ctx.getImageData(0, 0, size, size);
    const grain = new Float32Array(size * size / 4);
    for (let i = 0; i < grain.length; i++) grain[i] = random();
    for (let i = 0; i < size * size; i++) {
        const alpha = i * 4 + 3;
        if (!pixels.data[alpha]) continue;
        const coarse = grain[Math.floor(i / (2 * size)) * (size / 2) + ((i % size) >> 1)];
        pixels.data[alpha] *= Math.min(1, 0.12 + random() * 0.91 + coarse * 0.64);
    }
    ctx.putImageData(pixels, 0, 0);
}
