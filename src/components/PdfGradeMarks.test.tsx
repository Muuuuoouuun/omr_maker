// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { buildPdfGradeMarks, pencilSize } from "@/lib/pdfGradeMarks";
import PdfGradeMarks from "./PdfGradeMarks";

it("shows only the active page's graded marks without intercepting handwriting", () => {
    const pdfLocation = { page: 1, x: 0.2, y: 0.15 };
    const pdfRegion = { page: 2, x: 0.6, y: 0.3, width: 0.3, height: 0.2 };
    const marks = buildPdfGradeMarks([
        { questionId: 11, questionNumber: 1, status: "correct", pdfLocation, pdfRegion },
        { questionId: 12, questionNumber: 2, status: "wrong", pdfRegion },
        { questionId: 13, questionNumber: 3, status: "unanswered", pdfLocation: { ...pdfLocation, y: 0.5 } },
        { questionId: 14, questionNumber: 4, status: "ungraded", pdfLocation },
        { questionId: 15, questionNumber: 5, status: "wrong" },
        { questionId: 16, questionNumber: 6, status: "correct", pdfLocation: { ...pdfLocation, x: -1 } },
    ]);
    expect(marks).toHaveLength(3);
    const view = render(<PdfGradeMarks marks={marks} page={1} />);
    const circle = view.getByLabelText("1번 정답");
    expect(circle.style.left).toBe("20%");
    expect(circle.style.top).toBe("15%");
    expect(circle.style.pointerEvents).toBe("none");
    const ink = (label: string, x: number, y: number) => {
        const canvas = view.getByLabelText(label) as HTMLCanvasElement;
        const ctx = canvas.getContext("2d")!;
        return ctx.getImageData(x * pencilSize, y * pencilSize, 1, 1).data[3];
    };
    expect(ink("1번 정답", 0.5, 0.5)).toBe(0);
    expect(circle.style.width).toBe("15.6%");
    expect(circle.style.transform).toBe("translate(-31%, -35%)");
    // The grain can leave any individual pixel blank.
    for (const [x, y] of [[0.5, 0.88], [0.5, 0.12], [0.12, 0.5], [0.9, 0.5]]) {
        const ctx = (circle as HTMLCanvasElement).getContext("2d")!;
        const region = ctx.getImageData(x * pencilSize - 20, y * pencilSize - 20, 40, 40);
        expect(region.data.some((value, index) => index % 4 === 3 && value > 40)).toBe(true);
    }
    expect(ink("3번 미응답", 0.5, 0.5)).toBeGreaterThan(0);
    const original = (circle as HTMLCanvasElement).toDataURL();
    expect(view.queryByLabelText("2번 오답")).toBeNull();
    view.rerender(<PdfGradeMarks marks={marks} page={2} />);
    expect(view.getAllByRole("img")).toHaveLength(1);
    expect(ink("2번 오답", 0.5, 0.5)).toBeGreaterThan(0);
    view.rerender(<PdfGradeMarks marks={marks} page={1} />);
    expect((view.getByLabelText("1번 정답") as HTMLCanvasElement).toDataURL()).toBe(original);
});
