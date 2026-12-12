// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Attempt } from "@/types/omr";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import StrokeReplay from "./teacher/student-results/StrokeReplay";
import SolutionTracking from "./teacher/student-results/SolutionTracking";
import MistakeHistory from "./MistakeHistory";

afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); });

const attempt: Attempt = {
    id: "a", examId: "e", examTitle: "과학", studentName: "학생", studentId: "s",
    startedAt: "2026-01-01", finishedAt: "2026-01-02", status: "completed",
    answers: { 7: 3 }, score: 0, totalScore: 100, handwritingArchived: true,
};
const rows = buildQuestionResults({
    id: "e", title: "과학", createdAt: "2026-01-01",
    questions: [{ id: 7, number: 2, answer: 1, tags: { concept: "운동" } }],
}, attempt);
attempt.questionResults = rows;

it("opens the exact missed question and keeps reflections isolated by browser account", () => {
    const view = render(<MistakeHistory attempts={[attempt]} scope="a" />);
    fireEvent.click(screen.getByText(/오답노트 · 다시 보기/));
    expect(screen.getByRole("link").getAttribute("href")).toContain("/student/review/a?questionId=7");
    const field = () => screen.getByLabelText("내 오답 메모") as HTMLTextAreaElement;
    fireEvent.change(field(), { target: { value: "단위 확인" } });
    fireEvent.click(screen.getByText("메모 저장"));
    view.rerender(<MistakeHistory attempts={[attempt]} scope="b" />);
    expect(field().value).toBe("");
    view.rerender(<MistakeHistory attempts={[attempt]} scope="a" />);
    expect(field().value).toBe("단위 확인");
});

it("uses the private server notebook for eligible students without opening a second local editor", () => {
    render(<MistakeHistory attempts={[attempt]} scope="a" comparableRetakeIds={[]} />);
    fireEvent.click(screen.getByText(/오답노트 · 다시 보기/));
    expect(screen.queryByLabelText("내 오답 메모")).toBeNull();
    expect(screen.getByText(/오답 메모 · 해설 보기/).getAttribute("href")).toBe("/student/notebook/a#note-7");
});

it("links matching evidence to the earlier question and the current handwriting", () => {
    const past = { ...attempt, id: "past", finishedAt: "2025-12-01", questionResults: [{ ...rows[0], attemptId: "past" }] };
    render(<SolutionTracking attempt={attempt} misses={rows} history={[past]} historyStatus="ready" />);
    expect(screen.getByText(/같은 개념 · 운동/)).toBeTruthy();
    expect(screen.getByText(/과학 · 2번/).getAttribute("href")).toContain("past?view=answers&question=2");
    expect(screen.getByText(/필기 순서 확인/).getAttribute("href")).toContain("view=handwriting&question=2");
});

it("seeks to a question region, bookmarks a stroke, and stops after the final stroke", () => {
    vi.useFakeTimers();
    const paths = [0.2, 0.6, 0.8].map(x => JSON.stringify({ points: [{ x, y: 0.2 }] }));
    const onSeek = vi.fn(), onInsert = vi.fn();
    render(<StrokeReplay page={3} paths={paths} onSeek={onSeek} onInsert={onInsert}
        target={{ number: 2, region: { page: 3, x: 0.5, y: 0, width: 0.2, height: 0.4 } }} />);
    fireEvent.click(screen.getByText("2번 영역 첫 획"));
    expect(onSeek).toHaveBeenLastCalledWith(2);
    fireEvent.click(screen.getByText("이 지점을 피드백에 넣기"));
    expect(onInsert).toHaveBeenCalledWith("[3쪽 2번째 획] ");
    fireEvent.click(screen.getByText("필기 재생"));
    act(() => vi.advanceTimersByTime(200));
    expect(onSeek).toHaveBeenLastCalledWith(3);
    expect(screen.getByText("필기 재생")).toBeTruthy();
});
