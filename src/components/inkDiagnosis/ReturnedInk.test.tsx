// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, expect, it } from "vitest";
import { inkComment } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import type { StudentAttemptQuestionResult } from "@/lib/studentAttemptHistoryContract";
import ReturnedInk from "./ReturnedInk";

afterEach(cleanup);

const region = { page: 2, x: .1, y: .2, width: .32, height: .2 };
const row: StudentAttemptQuestionResult = {
    questionId: 7, questionNumber: 19, score: 4, earnedScore: 0,
    status: "wrong", selectedAnswer: 2, correctAnswer: 4, pdfRegion: region,
};
const stroke = (y: number) => JSON.stringify({ points: [{ x: .18, y }, { x: .36, y }] });
const drawings = { 2: [stroke(.24), stroke(.34)] };
const comment = inkComment(row, extractInkEvidence(drawings, region), 2, "부호를 확인해 보세요.")!;

function NarrowReview(props: Partial<ComponentProps<typeof ReturnedInk>>) {
    return <div style={{ width: 320 }}>
        <ReturnedInk results={[row]} drawings={drawings} comment={comment} {...props} />
    </div>;
}

function expectTextOnly() {
    expect(screen.getByText(/선생님이 남긴 글을 참고하세요/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
}

it("opens the exact marked step and lets a student return to it after zooming and browsing", () => {
    render(<NarrowReview />);
    expect(comment.id).toMatch(/^ink:v1:2:2:2:2:[0-9a-f]{64}$/);
    const label = () => screen.getByRole("img").getAttribute("aria-label");
    expect(label()).toContain("2단계 · 1/1획 · 확인 지점");
    fireEvent.click(screen.getByRole("button", { name: "단계 확대" }));
    fireEvent.click(screen.getByRole("radio", { name: "1단계" }));
    expect(label()).toContain("1단계");
    fireEvent.click(screen.getByRole("button", { name: "확인 지점 2" }));
    expect(label()).toContain("2단계 · 1/1획 · 확인 지점");
});

it("hides a stale anchor when the second stroke changes but its page and number still match", () => {
    const view = render(<NarrowReview />);
    expect(screen.getByRole("img")).toBeTruthy();
    view.rerender(<NarrowReview drawings={{ 2: [stroke(.24), stroke(.35)] }} />);
    expectTextOnly();
});

it("keeps the response text-only when the archived page or the mapped question is unavailable", () => {
    const view = render(<NarrowReview drawings={{}} />);
    expectTextOnly();
    view.rerender(<NarrowReview drawings={{ 1: drawings[2] }} />);
    expectTextOnly();
    view.rerender(<NarrowReview results={[{ ...row, pdfRegion: undefined }]} />);
    expectTextOnly();
    view.rerender(<NarrowReview results={[{ ...row, questionNumber: 20 }]} />);
    expectTextOnly();
    view.rerender(<NarrowReview results={[row, row]} />);
    expectTextOnly();
});

it("allows a correctly answered retake only with the exact region and a student-visible anchor", () => {
    const corrected = { ...row, status: "correct" as const, selectedAnswer: 4, earnedScore: 4 };
    const view = render(<NarrowReview results={[corrected]} retakeSourceId="first" />);
    expect(screen.getByRole("button", { name: "확인 지점 2" })).toBeTruthy();
    view.rerender(<NarrowReview results={[{ ...corrected, pdfRegion: undefined,
        pdfLocation: { page: 2, x: .1, y: .2 } }]} retakeSourceId="first" />);
    expectTextOnly();
    view.rerender(<NarrowReview comment={{ ...comment, visibility: "teacher_only" }} />);
    expectTextOnly();
});
