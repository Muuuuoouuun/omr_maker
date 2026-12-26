// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import SampleLesson from "./SampleLesson";

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

it.each(["수학", "국어", "영어"])("keeps the score and the annotated line separate in all four %s scenarios", subject => {
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    render(<SampleLesson />);
    fireEvent.click(screen.getByRole("button", { name: subject }));
    const choose = screen.getByRole("combobox", { name: "재시험 상황" });
    const initial = within(screen.getByRole("region", { name: "본시험 예시" }));
    expect(initial.getByText("오답")).toBeVisible();
    expect(initial.getByRole("button", { name: "확인 지점 2" })).toBeVisible();
    fireEvent.click(initial.getByRole("radio", { name: "1단계" }));
    const cases = [
        { choice: 0, correct: true, marker: null },
        { choice: 1, correct: subject !== "수학", marker: 2 },
        { choice: 2, correct: false, marker: subject === "수학" ? 3 : 2 },
        { choice: 3, correct: true, marker: null },
    ];
    for (const { choice, correct, marker } of cases) {
        fireEvent.change(choose, { target: { value: String(choice) } });
        const next = within(screen.getByRole("region", { name: "재시험 예시" }));
        expect(next.getByText(correct ? "정답" : "오답")).toBeVisible();
        const mark = next.queryByRole("button", { name: /확인 지점/ });
        if (marker) expect(mark).toHaveTextContent("확인 지점 " + marker);
        else expect(mark).not.toBeInTheDocument();
        if (choice === 3) expect(next.queryByRole("radiogroup")).toBeNull();
        expect(initial.getByRole("radio", { name: "1단계" })).toBeChecked();
    }
    fireEvent.click(screen.getByRole("button", { name: "답안 대조" }));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /확인 지점/ })).toBeNull();
    expect(network).not.toHaveBeenCalled();
});
