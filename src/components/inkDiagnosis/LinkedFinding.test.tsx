// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { InkPreview } from "@/lib/inkDiagnosis/contract";
import LinkedFinding from "./LinkedFinding";

afterEach(cleanup);

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1sAAAAASUVORK5CYII=";
const prior = { inkPng: png, stepIds: [1, 2], selectedAnswer: 6, sitting: "original" as const };
const preview: InkPreview = {
    status: "ready", previewId: "approved", evidenceId: "crop", questionNumber: 16, subject: "math",
    sitting: "retake", answerType: "numeric", selectedAnswer: 10, correctAnswer: 10,
    inkPng: "newer", problemPng: "problem", previous: prior,
};
const comparison = {
    priorStepId: 2, observed: "3x = 24 − 6", change: "repaired" as const,
    explanation: "이전에는 6을 뺐고, 이번에는 양변에 6을 더했어요.",
};
const button = (name: string) => screen.getByRole("button", { name });

it("keeps the two steps distinct and discloses only the approved prior image on request", () => {
    const onSelect = vi.fn();
    const view = render(<LinkedFinding comparison={comparison} preview={preview} currentStepId={3} onSelect={onSelect} />);
    expect(screen.getByText("이전 실수 수정")).toBeTruthy();
    expect(screen.getByText("AI 비교 초안 · 교사 확인 필요")).toBeTruthy();
    expect(screen.getByText("본시험 2단계")).toBeTruthy();
    expect(screen.getByText(comparison.observed)).toBeTruthy();
    expect(screen.getByText("이번 재시험 3단계")).toBeTruthy();
    expect(screen.getByText(comparison.explanation)).toBeTruthy();
    expect(screen.getByText("· 제출 6")).toBeTruthy();
    expect(screen.getByText("· 제출 10")).toBeTruthy();
    expect(view.container.querySelector("img")).toBeNull();
    const toggle = button("이전 필기 보기");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const img = screen.getByRole("img", { name: "본시험 단계별 필기 · 비교 지점 2단계" });
    expect(img.getAttribute("src")).toBe("data:image/png;base64," + png);
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)?.contains(img)).toBe(true);
    const viewport = screen.getByRole("region", { name: "본시험 필기 원본" });
    fireEvent.click(button("확대"));
    expect(viewport.getAttribute("data-zoomed")).toBe("true");
    fireEvent.click(button("폭 맞춤"));
    expect(viewport.getAttribute("data-zoomed")).toBe("false");
    fireEvent.click(button("이전 필기 접기"));
    expect(view.container.querySelector("img")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(button("이번 3단계 보기"));
    expect(onSelect.mock.calls).toEqual([[3]]);
});

it("identifies an earlier retake, a blank answer, and a repeated error without conflating the step numbers", () => {
    const choice: InkPreview = {
        ...preview, answerType: "choice", correctAnswer: 1, selectedAnswer: 3,
        previous: { ...prior, sitting: "retake", selectedAnswer: null },
    };
    render(<LinkedFinding comparison={{ ...comparison, change: "repeated" }} preview={choice} currentStepId={2} onSelect={vi.fn()} />);
    expect(screen.getByText("같은 실수 반복")).toBeTruthy();
    expect(screen.getByText("이전 재시험 2단계")).toBeTruthy();
    expect(screen.getByText("이번 재시험 2단계")).toBeTruthy();
    expect(screen.getByText("· 미응답")).toBeTruthy();
    expect(screen.getByText("· 제출 3번")).toBeTruthy();
});

it("supports text-only revisits without inferring a previous sitting or an improvement", () => {
    const onSelect = vi.fn();
    render(<LinkedFinding comparison={{ ...comparison, change: "different" }} currentStepId={4} onSelect={onSelect} />);
    expect(screen.getByText("다른 실수 발견")).toBeTruthy();
    expect(screen.getByText("이전 응시 2단계")).toBeTruthy();
    expect(screen.queryByText(/이전 필기|본시험|제출/)).toBeNull();
    fireEvent.click(button("이번 4단계 보기"));
    expect(onSelect.mock.calls).toEqual([[4]]);
});

it("closes an open sheet for another approval, and never shows an unmatched prior step", () => {
    const props = { comparison, currentStepId: 3, onSelect: vi.fn() };
    const view = render(<LinkedFinding {...props} preview={preview} />);
    fireEvent.click(button("이전 필기 보기"));
    view.rerender(<LinkedFinding {...props} preview={{ ...preview, previewId: "new" }} />);
    expect(view.container.querySelector("img")).toBeNull();
    expect(button("이전 필기 보기").getAttribute("aria-expanded")).toBe("false");
    view.rerender(<LinkedFinding {...props} preview={{ ...preview, previous: { ...prior, stepIds: [1] } }} />);
    expect(view.container.childElementCount).toBe(0);
    view.rerender(<LinkedFinding {...props} preview={preview} currentStepId={0} />);
    expect(view.container.childElementCount).toBe(0);
});

it("never follows an image URL or falls back to the current or problem image on failure", () => {
    const bad = { ...preview, previous: { ...prior, inkPng: "https://example.invalid/ink.png" } };
    const props = { comparison, currentStepId: 3, onSelect: vi.fn() };
    const view = render(<LinkedFinding {...props} preview={bad} />);
    expect(screen.queryByText("이전 필기 보기")).toBeNull();
    view.rerender(<LinkedFinding {...props} preview={preview} />);
    fireEvent.click(button("이전 필기 보기"));
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByRole("status").textContent).toContain("표시할 수 없습니다");
    expect(screen.queryByRole("img")).toBeNull();
    expect(button("이번 3단계 보기")).toBeTruthy();
});
