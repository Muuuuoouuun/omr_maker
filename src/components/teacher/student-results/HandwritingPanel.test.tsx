// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type PDFViewer from "@/components/PDFViewer";
import type { Attempt, Exam } from "@/types/omr";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import { createAttemptFeedbackDraft } from "@/lib/feedbackPersistence";
import { inkComment } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import HandwritingPanel from "./HandwritingPanel";

afterEach(cleanup);

// Exercise the real replay controls without a PDF worker or external files.
vi.mock("next/dynamic", () => ({
    default: () => function Viewer({ drawings, forcePage, replay, enableDrawing, readOnlyDrawings, onDrawingsChange }: ComponentProps<typeof PDFViewer>) {
        const page = forcePage ?? 1;
        return <section aria-label="PDF" data-page={page} data-edit={enableDrawing} data-read-only={readOnlyDrawings}>
            {onDrawingsChange && <button onClick={() => onDrawingsChange(page, ["new"])}>첨삭하기</button>}
            {replay && drawings?.[page] && replay.renderControls(page, drawings[page])}
        </section>;
    },
}));

type Props = ComponentProps<typeof HandwritingPanel>;
const exam: Exam = {
    id: "math", title: "수학", createdAt: "2026-01-01",
    questions: [
        { id: 3, number: 15, answer: 3, pdfRegion: { page: 1, x: .1, y: .2, width: .32, height: .2 } },
        { id: 7, number: 19, answer: 4, pdfRegion: { page: 2, x: .1, y: .2, width: .32, height: .2 } },
    ],
};
const original: Attempt = {
    id: "record", studentId: "s", studentName: "학생", organizationId: "org",
    examTitle: exam.title, examId: exam.id, startedAt: "2026-01-01T01:00:00Z", finishedAt: "2026-01-01T01:55:00Z",
    totalScore: 100, score: 0, status: "completed", answers: { 3: 4, 7: 2 }, handwritingArchived: true,
};
const corrected: Attempt = {
    ...original, id: "second", answers: { 3: 4, 7: 4 }, score: 50,
    retake: { sourceAttemptId: original.id, createdAt: "2026-01-02T01:00:00Z", mode: "wrong", questionIds: [3, 7] },
};
const ink = [.24, .34].map(y => JSON.stringify({ points: [{ x: .18, y }, { x: .36, y }] }));

function props(attempt = original) {
    const feedback = createAttemptFeedbackDraft(attempt);
    const replayResults = buildQuestionResults(exam, attempt);
    const row = replayResults.find(item => item.questionNumber === 19)!;
    const evidence = extractInkEvidence({ 2: ink }, row.pdfRegion!);
    feedback.questionComments = [
        inkComment(row, evidence, 1, "부호 확인")!,
        { ...inkComment(row, evidence, 2, "교사용 문구")!, visibility: "teacher_only" },
    ];
    return {
        attempt, handwritingArchiveEnabled: true, feedbackMarkupEnabled: true, handwritingStatus: "ready",
        pdfFile: new File([], "exam.pdf"), drawings: { 1: ink, 2: ink }, teacherMarkupDrawings: {},
        replayResults, requestedQuestionNumber: 19,
        feedbackViewMode: "student", onFeedbackViewModeChange: vi.fn(), onTeacherMarkupChange: vi.fn(),
        feedback, feedbackPolicy: feedback.downloadPolicy, feedbackSummary: "기존 메모", feedbackNotice: "",
        feedbackSaving: false, onFeedbackPolicyChange: vi.fn(), onFeedbackSummaryChange: vi.fn(), onSaveFeedback: vi.fn(),
        onDownloadHandwriting: vi.fn(), onDownloadPrintPdf: vi.fn(), printPdfBusy: false, onRetry: vi.fn(),
    } satisfies Props;
}

const viewer = () => screen.getByRole("region", { name: "PDF" });
const input = () => screen.getByRole("textbox", { name: "전체 피드백" }) as HTMLTextAreaElement;
const button = (name: string) => screen.getByRole("button", { name });
const lens = () => screen.queryByRole("link", { name: /풀이 렌즈 열기/ });

it.each(["returned", "archived"] as const)("keeps a %s response readable with no editing, insertion, or save actions", status => {
    const p = props();
    p.feedback.status = status;
    const view = render(<HandwritingPanel {...p} />);
    expect(screen.getByText(status === "returned" ? "반환됨" : "보관됨")).toBeTruthy();
    expect(screen.getByText("부호 확인")).toBeTruthy();
    expect(screen.queryByText("교사용 문구")).toBeNull();
    expect(input().readOnly).toBe(true);
    expect(input().value).toBe("기존 메모");
    expect(screen.getAllByRole("checkbox").every(el => el.matches(":disabled"))).toBe(true);
    expect(screen.getByLabelText("다운로드 만료일").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환|피드백에 넣기/ })).toBeNull();
    fireEvent.click(button("19번 영역 첫 획"));
    expect((screen.getByRole("slider") as HTMLInputElement).value).toBe("1");
    fireEvent.click(button("필기 원본 파일 저장"));
    expect(p.onDownloadHandwriting).toHaveBeenCalledOnce();
    view.rerender(<HandwritingPanel {...p} feedbackViewMode="markup" />);
    expect(viewer().dataset.edit).toBe("false");
    expect(viewer().dataset.readOnly).toBe("true");
    expect(screen.queryByRole("button", { name: "첨삭하기" })).toBeNull();
    expect(p.onFeedbackSummaryChange).not.toHaveBeenCalled();
    expect(p.onFeedbackPolicyChange).not.toHaveBeenCalled();
});

it.each([{ guestId: "anonymous" }, { studentId: "guest:anonymous" }])("keeps a guest draft read-only (%o)", identity => {
    const p = props({ ...original, ...identity });
    const view = render(<HandwritingPanel {...p} />);
    expect(screen.getByText(/게스트 응시/)).toBeTruthy();
    expect(input().readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환|피드백에 넣기/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(button("필기 재생")).toBeTruthy();
    expect(lens()).toBeTruthy();
    view.rerender(<HandwritingPanel {...p} feedbackViewMode="markup" />);
    expect(viewer().dataset.edit).toBe("false");
    expect(screen.queryByRole("button", { name: "첨삭하기" })).toBeNull();
});

it("does not show or edit a stale draft after an attempt switch", () => {
    const p = props();
    render(<HandwritingPanel {...p} feedback={{ ...p.feedback, attemptId: "other" }} />);
    expect(screen.queryByText("부호 확인")).toBeNull();
    expect(input().value).toBe("");
    expect(input().readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환|피드백에 넣기/ })).toBeNull();
});

it("keeps returned work readable after a downgrade while retaining premium download limits", () => {
    const p = props();
    p.feedback.status = "returned";
    render(<HandwritingPanel {...p} handwritingArchiveEnabled={false} feedbackMarkupEnabled={false} replayResults={undefined} />);
    expect(viewer().dataset.readOnly).toBe("true");
    expect(input().value).toBe("기존 메모");
    expect(screen.getByText("부호 확인")).toBeTruthy();
    expect(lens()).toBeNull();
    expect(screen.queryByRole("button", { name: /필기 원본 파일 저장|학생에게 반환/ })).toBeNull();
});

it("allows free-plan text feedback while leaving markup locked", () => {
    const p = props();
    render(<HandwritingPanel {...p} handwritingArchiveEnabled={false} feedbackMarkupEnabled={false} replayResults={undefined} />);
    expect(input().readOnly).toBe(false);
    fireEvent.change(input(), { target: { value: "과정을 적어 보세요." } });
    expect(p.onFeedbackSummaryChange).toHaveBeenCalledWith("과정을 적어 보세요.");
    expect(screen.getByLabelText("첨삭/필기 파일 다운로드 허용").matches(":disabled")).toBe(true);
    fireEvent.click(screen.getByLabelText("학생 다운로드 허용"));
    expect(p.onFeedbackPolicyChange).toHaveBeenCalledWith({ allowStudentDownload: true });
    fireEvent.click(button("초안 저장"));
    fireEvent.click(button("학생에게 반환"));
    expect(p.onSaveFeedback.mock.calls).toEqual([[false], [true]]);
});

it("prevents a save or return while lens edits are pending but leaves the summary editable", () => {
    const p = props();
    const view = render(<HandwritingPanel {...p} saveBlocked />);
    for (const name of ["초안 저장", "학생에게 반환"]) {
        expect(button(name).matches(":disabled")).toBe(true);
        fireEvent.click(button(name));
    }
    expect(p.onSaveFeedback).not.toHaveBeenCalled();
    expect(input().readOnly).toBe(false);
    view.rerender(<HandwritingPanel {...p} saveBlocked={false} />);
    fireEvent.click(button("초안 저장"));
    expect(p.onSaveFeedback).toHaveBeenCalledWith(false);
});

it("permits replay insertion and PDF edits only for editable drafts", () => {
    const p = props();
    const view = render(<HandwritingPanel {...p} />);
    fireEvent.click(button("이 지점을 피드백에 넣기"));
    expect(p.onFeedbackSummaryChange).toHaveBeenCalledWith("기존 메모\n[2쪽 2번째 획] ");
    view.rerender(<HandwritingPanel {...p} feedbackSaving />);
    expect(screen.queryByText(/피드백에 넣기|위치를 피드백에 넣었습니다/)).toBeNull();
    expect(input().readOnly).toBe(true);
    expect((button("학생에게 반환") as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<HandwritingPanel {...p} feedbackViewMode="markup" />);
    expect(viewer().dataset.edit).toBe("true");
    fireEvent.click(button("첨삭하기"));
    expect(p.onTeacherMarkupChange).toHaveBeenCalledWith(2, ["new"]);
    view.rerender(<HandwritingPanel {...p} feedbackViewMode="markup" feedbackSaving />);
    expect(viewer().dataset.edit).toBe("false");
});

it("opens the requested missed question or a correct retake without redirecting to a different miss", () => {
    const view = render(<HandwritingPanel {...props()} />);
    expect(lens()?.getAttribute("href")).toBe("/teacher/attempt/record?view=report&question=19");
    view.rerender(<HandwritingPanel {...props(corrected)} />);
    expect(lens()?.getAttribute("href")).toBe("/teacher/attempt/second?view=report&question=19");
    view.rerender(<HandwritingPanel {...props(corrected)} requestedQuestionNumber={15} />);
    expect(lens()?.getAttribute("href")).toBe("/teacher/attempt/second?view=report&question=15");
    view.rerender(<HandwritingPanel {...props(corrected)} requestedQuestionNumber={86} />);
    expect(lens()).toBeNull();
    view.rerender(<HandwritingPanel {...props({ ...original, answers: corrected.answers })} />);
    expect(lens()).toBeNull();
});

it("does not jump to a page or lens for an ambiguous printed number, even with a hidden correct row", () => {
    const p = props();
    const [first, second] = p.replayResults;
    const duplicate = { ...first, questionId: 22, questionNumber: 19, status: "correct" as const };
    const rows = [second, duplicate, first];
    const view = render(<HandwritingPanel {...p} replayResults={rows} />);
    expect(viewer().dataset.page).toBe("1");
    expect(lens()).toBeNull();
    expect(screen.queryByRole("button", { name: /영역 첫 획/ })).toBeNull();
    expect(button("필기 재생")).toBeTruthy();
    view.rerender(<HandwritingPanel {...p} replayResults={rows} requestedQuestionNumber={null} />);
    expect(lens()?.getAttribute("href")).toBe("/teacher/attempt/record?view=report&question=15");
});

it("defaults to a corrected question for a fully correct retake, with no inferred first stroke for sparse markers", () => {
    const p = props({ ...corrected, retake: { ...corrected.retake!, questionIds: [7] } });
    const view = render(<HandwritingPanel {...p} requestedQuestionNumber={null} />);
    expect(lens()?.getAttribute("href")).toBe("/teacher/attempt/second?view=report&question=19");
    const row = p.replayResults.find(item => item.questionId === 7)!;
    view.rerender(<HandwritingPanel {...p}
        replayResults={[{ ...row, pdfRegion: undefined, pdfLocation: { page: 2, x: .1, y: .2 } }]} />);
    expect(viewer().dataset.page).toBe("2");
    expect(screen.queryByRole("button", { name: /영역 첫 획/ })).toBeNull();
    expect(button("필기 재생")).toBeTruthy();
});
