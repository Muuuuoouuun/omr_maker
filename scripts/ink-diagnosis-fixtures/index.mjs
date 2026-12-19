import { cases } from "./cases.mjs";
import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";

function buildFixture(item, seed, index) {
    const writer = createWriter(item.id, seed);
    const left = index % 2 === 0 ? 0.054 : 0.533;
    const top = index % 4 < 2 ? 0.082 : 0.517;
    const region = { page: 1, x: left, y: top, width: 0.41, height: 0.404 };
    const x = left * A4[0] + 19;
    const y = top * A4[1] + 78;
    const maxWidth = region.width * A4[0] - 42;
    const spacing = 37 + writer.vary(3);
    if (item.neighbor) {
        const adjacent = (left < 0.5 ? 0.533 : 0.054) * A4[0] + 18;
        item.neighbor.forEach((text, i) => writer.write(text, adjacent, y + i * spacing, maxWidth));
    }
    if (item.highlight) writer.stroke([[x, y - 44], [x + 100, y - 45]], "highlighter", 13);
    const lineStrokeNumbers = [];
    for (let i = 0; i < Math.max(item.lines.length, item.erase?.before ?? 0); i++) {
        const line = item.lines[i];
        const cx = x + (i > 0 ? 9 : 0) + writer.vary(5);
        const cy = y + i * spacing + writer.vary(1.6);
        if (item.erase?.before === i + 1) {
            writer.write(item.erase.text, cx, cy, maxWidth);
            writer.stroke([[cx - 7, cy + 4], [cx + maxWidth, cy + 4],
                [cx + maxWidth, cy + 14], [cx - 7, cy + 14]], "eraser", 25);
        }
        if (line == null) continue;
        const before = writer.paths.length;
        if (line === "[scribble]") {
            writer.stroke(Array.from({ length: 44 }, (_, t) => [
                cx + 28 + 1.25 * t + 23 * Math.cos(0.91 * t),
                cy + 13 * Math.sin(t) + writer.vary(4),
            ]));
        } else if (line === "[number-line]") {
            writer.stroke([[cx, cy + 6], [cx + 97, cy + 4], [cx + 179, cy + 5]]);
            writer.stroke([[cx + 171, cy], [cx + 180, cy + 5], [cx + 171, cy + 10]]);
            for (let j = 1; j <= 9; j++) {
                const tick = cx + 17 * j;
                writer.stroke([[tick, cy], [tick + writer.vary(1), cy + 10]]);
            }
        } else {
            writer.write(line, cx, cy, maxWidth);
        }
        lineStrokeNumbers.push(Array.from({ length: writer.paths.length - before }, (_, j) => before + 1 + j));
    }
    return {
        id: item.id,
        questionNumber: item.answerType === "choice" ? 12 : 16 + (index % 7),
        problemText: item.problemText,
        region,
        drawings: { [region.page]: writer.paths },
        answerType: item.answerType ?? "numeric",
        correctAnswer: item.correctAnswer,
        selectedAnswer: item.selectedAnswer,
        expected: {
            kind: item.kind ?? "reasoning",
            line: item.line ?? null,
            reason: item.reason,
            lines: [...item.lines],
            strokeNumbers: item.line ? lineStrokeNumbers[item.line - 1] : [],
            lineStrokeNumbers,
        },
    };
}

/**
 * Synthetic A4 exam pages. No student records, files or external services.
 * Keep expected, id and all other labels out of model input. Lines and page
 * stroke numbers start at one. Transfers and abstentions have no wrong line.
 *
 * @returns {Array<{
 *   id: string,
 *   questionNumber: number,
 *   problemText: string,
 *   region: import("../../src/types/omr").QuestionPdfRegion,
 *   drawings: import("../../src/types/omr").PdfDrawings,
 *   answerType: "numeric" | "choice",
 *   correctAnswer: number,
 *   selectedAnswer: number | null,
 *   expected: {
 *     kind: "reasoning" | "transfer" | "abstain",
 *     line: number | null,
 *     reason: string,
 *     lines: string[],
 *     strokeNumbers: number[],
 *     lineStrokeNumbers: number[][]
 *   }
 * }>}
 */
export function buildInkFixtures(seed = 741) {
    return cases.map((item, i) => buildFixture(item, seed, i));
}
