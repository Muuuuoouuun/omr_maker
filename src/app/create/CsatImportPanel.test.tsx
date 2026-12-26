// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CsatImportPanel from "./CsatImportPanel";

const api = vi.hoisted(() => ({ analyze: vi.fn(), onReady: vi.fn(), destroy: vi.fn() }));
vi.mock("@/lib/pdfjsRuntime", () => ({
    loadPdfJs: async () => ({ getDocument: () => ({ promise: Promise.resolve({}), destroy: api.destroy }) }),
    PDF_CMAP_OPTIONS: {},
}));
vi.mock("@/lib/csatImport", () => ({
    prepareCsatImport: api.analyze,
    CSAT: { "수학": { options: ["미적분"] }, "영어": { options: [] }, "한국사": { options: [] } },
}));

function problem() {
    return Object.assign(new File(["paper"], "paper.pdf"), { arrayBuffer: async () => new ArrayBuffer(4) });
}
const props = { problem: problem(), answerKey: null, disabled: false, onReady: api.onReady };
const button = (name: string) => screen.getByRole("button", { name });
const offer = () => screen.getByRole("checkbox", { name: "이전 오답 연결용 풀이 유형 제안받기" });
const result = {
    title: "연습", total: 100, pageCount: 1, file: props.problem,
    questions: [
        { id: 11, number: 1, tags: { subject: "수학" }, answer: 3, score: 2 },
        { id: 12, number: 2, tags: { subject: "수학" }, answer: 4, score: 3 },
    ],
    suggestions: [
        { questionId: 11, questionNumber: 1, skill: "정적분 계산" },
        { questionId: 12, questionNumber: 2, skill: "함수의 극한" },
    ],
};
beforeEach(() => { vi.resetAllMocks(); api.analyze.mockResolvedValue(result); });
afterEach(cleanup);

it("keeps the original one-step import unless the teacher asks for suggestions", async () => {
    render(<CsatImportPanel {...props} />);
    expect(offer()).not.toBeChecked();
    fireEvent.click(button("분리 결과 확인"));
    await waitFor(() => expect(api.onReady).toHaveBeenCalledExactlyOnceWith(result));
    expect(api.analyze).toHaveBeenCalledWith({}, null, { subject: "수학", form: "홀수", option: 0 }, false);
    expect(api.destroy).toHaveBeenCalledOnce();
});

it("only tags the individually approved questions without changing the key, weights, or original rows", async () => {
    render(<CsatImportPanel {...props} />);
    fireEvent.click(offer());
    fireEvent.click(button("분리 결과 확인"));
    const first = await screen.findByRole("checkbox", { name: "1번 · 정적분 계산" });
    expect(first).not.toBeChecked();
    expect(api.onReady).not.toHaveBeenCalled();
    expect(api.analyze).toHaveBeenCalledWith({}, null, expect.anything(), true);
    fireEvent.click(button("전체 선택"));
    fireEvent.click(first);
    fireEvent.click(button("1개 유형을 포함해 계속"));
    expect(api.onReady.mock.calls[0][0].questions).toEqual([
        result.questions[0], { ...result.questions[1], tags: { subject: "수학", skill: "함수의 극한" } },
    ]);
    expect(result.questions[1].tags).not.toHaveProperty("skill");
});

it("discards a pending review on file replacement and omits the option for unsupported subjects", async () => {
    const view = render(<CsatImportPanel {...props} />);
    fireEvent.click(offer());
    fireEvent.click(button("분리 결과 확인"));
    fireEvent.click(await screen.findByRole("button", { name: "전체 선택" }));
    view.rerender(<CsatImportPanel {...props} problem={problem()} />);
    expect(screen.queryByRole("button", { name: /유형을 포함/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("수능 영역"), { target: { value: "한국사" } });
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(button("분리 결과 확인"));
    await waitFor(() => expect(api.onReady).toHaveBeenCalledOnce());
    expect(api.analyze).toHaveBeenLastCalledWith({}, null, expect.objectContaining({ subject: "한국사" }), false);
});
