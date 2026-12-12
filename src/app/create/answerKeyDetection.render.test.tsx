// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AnswerImportModal from "@/components/AnswerImportModal";
import type { AnswerDetection } from "@/services/answerParser";
import { useAnswerKeyDetection } from "./useAnswerKeyDetection";

const parser = vi.hoisted(() => ({ parseAnswerKeyPdf: vi.fn(), parseAnswerKeyWithGemini: vi.fn() }));
vi.mock("@/services/answerParser", () => parser);

afterEach(() => {
    cleanup();
    vi.resetAllMocks();
});

it("ignores a late result after the teacher replaces an upload with the same filename", async () => {
    const first = new File(["a"], "key.pdf");
    const second = new File(["b"], "key.pdf");
    let finish!: (result: AnswerDetection) => void;
    parser.parseAnswerKeyPdf.mockReturnValueOnce(new Promise<AnswerDetection>(resolve => { finish = resolve; }));
    const { result, rerender } = renderHook(file => useAnswerKeyDetection(file), { initialProps: first });
    await waitFor(() => expect(parser.parseAnswerKeyPdf).toHaveBeenCalledWith(first, "detect"));
    parser.parseAnswerKeyPdf.mockResolvedValueOnce({ variants: [], answers: [{ questionNum: 1, answer: 3, score: 4 }] });
    rerender(second);
    await waitFor(() => expect(result.current).toContain("총 4점"));
    await act(async () => finish({ variants: [], answers: [] }));
    expect(result.current).toContain("총 4점");
    expect(parser.parseAnswerKeyWithGemini).not.toHaveBeenCalled();
});

it("opens the uploaded key without another file picker and waits for a form and explicit apply", async () => {
    const file = new File(["pdf"], "수능.pdf");
    const onApply = vi.fn();
    const onUpload = vi.fn();
    parser.parseAnswerKeyPdf.mockResolvedValueOnce({
        answers: [],
        variants: ["홀수형", "짝수형"].map((label, i) => ({
            label, answers: [{ questionNum: 1, answer: 168 + i, answerType: "numeric", score: 4, confidence: 1 }],
        })),
    });
    render(<AnswerImportModal isOpen initialFile={file} onApply={onApply} onUploadAnswerPdf={onUpload} onClose={vi.fn()} />);
    const select = await screen.findByLabelText("정답표 유형");
    const apply = screen.getByRole("button", { name: "적용하기" });
    expect(apply).toBeDisabled();
    fireEvent.change(select, { target: { value: "짝수형" } });
    const input = screen.getByRole("textbox", { name: /1번 단답형/ });
    expect(input).toHaveValue("169");
    fireEvent.change(input, { target: { value: "203" } });
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledWith([expect.objectContaining({ answer: 203, score: 4 })]);
    expect(onUpload).not.toHaveBeenCalled();
    expect(parser.parseAnswerKeyWithGemini).not.toHaveBeenCalled();
});
