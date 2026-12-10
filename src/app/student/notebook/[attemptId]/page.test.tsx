// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
const { action } = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock("@/app/actions/studentAttempts", () => ({ studentMistakeNotebook: action }));
vi.mock("next/navigation", () => ({ useParams: () => ({ attemptId: "attempt-1" }) }));
import StudentNotebookPage from "./page";

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("keeps the student's draft during a conflict and explicitly saves it against the latest revision", async () => {
    action.mockResolvedValueOnce({ status: "loaded", title: "물리", questions: [
        { id: 9, number: 2, label: "속력", correct: 3, selected: 1, body: "단위", revision: 1, explanation: "m/s" },
    ] }).mockResolvedValueOnce({ status: "conflict", body: "다른 탭 메모", revision: 2 })
        .mockResolvedValueOnce({ status: "saved", revision: 3 });
    render(<StudentNotebookPage />);
    const input = await screen.findByRole("textbox", { name: "틀린 이유와 다음 풀이" });
    expect(screen.getByText("정답과 해설 확인").closest("details")?.open).toBe(false);
    fireEvent.change(input, { target: { value: "단위를 다시 계산" } });
    fireEvent.click(screen.getByRole("button", { name: "메모 저장" }));
    await screen.findByText("다른 탭 메모");
    expect((input as HTMLTextAreaElement).value).toBe("단위를 다시 계산");
    fireEvent.click(screen.getByRole("button", { name: "내 메모로 다시 저장" }));
    await screen.findByText("저장했습니다.");
    expect(action).toHaveBeenLastCalledWith("attempt-1", { questionId: 9, revision: 2, body: "단위를 다시 계산" });
});

it("allows a failed load to be retried and explains an empty notebook", async () => {
    action.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ status: "loaded", title: "시험", questions: [] });
    render(<StudentNotebookPage />);
    fireEvent.click(await screen.findByRole("button", { name: "다시 확인" }));
    await screen.findByText("이 시험에서 다시 풀 오답이나 미응답이 없습니다.");
});
