// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TeacherAttemptPage from "@/app/teacher/attempt/[attemptId]/page";
import type PDFViewer from "@/components/PDFViewer";
import { createAttemptFeedbackDraft } from "@/lib/feedbackPersistence";
import { inkComment } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import type { Attempt, AttemptFeedback, Exam } from "@/types/omr";

// Exercise the route, feedback form, client mutation handling and draft state.
// Stub the server actions, local storage and the PDF canvas at their boundaries.
const api = vi.hoisted(() => ({
    detail: vi.fn(), load: vi.fn(), save: vi.fn(), deliver: vi.fn(), restore: vi.fn(),
    cache: vi.fn(async ({ feedback }: { feedback: AttemptFeedback }) => feedback),
}));
vi.mock("next/navigation", () => ({
    useParams: () => ({ attemptId: "attempt" }),
    useRouter: () => ({}),
    useSearchParams: () => new URLSearchParams("view=handwriting&question=7"),
}));
vi.mock("@/lib/teacherSession", () => ({ hasTeacherSession: () => true, readTeacherSession: () => ({}) }));
vi.mock("@/lib/workspaceContext", () => ({ readActiveWorkspaceContext: () => ({ organizationId: "school" }) }));
vi.mock("@/lib/useServerPlan", () => ({ useServerPlan: () => ({ plan: "academy" }) }));
vi.mock("@/lib/demoData", () => ({ resolveDemoAttemptDetail: () => null }));
vi.mock("@/lib/teacherAttemptClient", () => ({
    loadTeacherAttemptDetail: api.detail, loadTeacherAttempts: async () => ({ items: [attempt] }),
}));
vi.mock("@/lib/teacherExamClient", () => ({ loadTeacherExam: async () => exam }));
vi.mock("@/lib/teacherRosterClient", () => ({}));
vi.mock("@/app/actions/remoteAssets", () => ({}));
vi.mock("@/app/actions/feedback", () => ({
    loadTeacherCanonicalFeedback: api.load,
    saveTeacherCanonicalFeedback: api.save,
    returnTeacherCanonicalFeedback: api.deliver,
}));
vi.mock("@/lib/feedbackClientCache", () => ({ cacheFeedbackEnvelope: api.cache }));
vi.mock("@/utils/blobStore", () => ({
    loadJsonRecord: api.restore, storedDataUrlToFile: async () => new File([], "exam.pdf"),
}));
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/components/PDFViewer", () => ({
    default: ({ onDrawingsChange }: ComponentProps<typeof PDFViewer>) => <section aria-label="시험지">
        {onDrawingsChange && <button onClick={() => onDrawingsChange(1, ["updated"])}>첨삭 추가</button>}
    </section>,
}));

const region = { page: 1, x: .1, y: .2, width: .3, height: .3 };
const exam: Exam = {
    id: "exam", title: "수학", createdAt: "2026-01-01T00:00:00Z",
    questions: [{ id: 17, number: 7, answer: 3, score: 3, pdfRegion: region }],
};
const drawings = { 1: [JSON.stringify({ points: [{ x: .12, y: .26 }, { x: .37, y: .26 }] })] };
const attempt: Attempt = {
    id: "attempt", examId: exam.id, examTitle: exam.title, organizationId: "school",
    studentId: "student", studentProfileId: "student", studentName: "학생", status: "completed",
    startedAt: "2026-01-01T01:00:00Z", finishedAt: "2026-01-01T01:30:00Z",
    answers: { 17: 1 }, score: 0, totalScore: 3, handwritingArchived: true, drawings,
};
const draft: AttemptFeedback = {
    ...createAttemptFeedbackDraft(attempt, attempt.finishedAt), revision: 3, summary: "기존 메모",
    questionComments: [inkComment({ questionId: 17, questionNumber: 7 },
        extractInkEvidence(drawings, region), 1, "부호를 확인하세요.")!],
    markup: {
        schemaVersion: 1, storage: "indexeddb", strokeCount: 1, pageCount: 1,
        strokesRef: { store: "indexeddb", key: "saved-markup" },
    },
};
const loaded = (feedback: AttemptFeedback) => ({ status: "loaded", item: { feedback } });
const saved = (feedback: AttemptFeedback) => ({ status: "saved", item: { feedback } });
const summary = () => screen.getByRole("textbox", { name: "전체 피드백" });
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network")));
    api.detail.mockResolvedValue({ status: "loaded", attempt });
    api.load.mockResolvedValueOnce(loaded(draft));
    api.restore.mockResolvedValue({ 1: ["original"] });
});
afterEach(() => {
    cleanup();
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
});

it("retries a failed delivery from the durable server revision without resubmitting the saved markup", async () => {
    const first = { ...draft, revision: 4, summary: "풀이를 설명해 보세요." };
    const retry = { ...first, revision: 5, summary: "다시 설명해 보세요." };
    const returned: AttemptFeedback = { ...retry, revision: 6, status: "returned" };
    api.load.mockResolvedValueOnce(loaded(first)).mockResolvedValueOnce(loaded(retry)).mockResolvedValueOnce(loaded(returned));
    api.save.mockResolvedValueOnce(saved(first)).mockResolvedValueOnce(saved(retry));
    api.deliver.mockResolvedValueOnce({ status: "service_unavailable", error: "반환에 실패했습니다." })
        .mockResolvedValueOnce({ status: "returned", item: { feedback: returned } });

    render(<TeacherAttemptPage />);
    await screen.findByRole("region", { name: "시험지" });
    fireEvent.click(button("교사 첨삭"));
    fireEvent.click(button("첨삭 추가"));
    fireEvent.change(summary(), { target: { value: first.summary } });
    fireEvent.click(button("학생에게 반환"));
    await screen.findByText("반환에 실패했습니다.");
    expect(api.save).toHaveBeenCalledExactlyOnceWith({ ...draft, summary: first.summary }, { 1: ["updated"] });
    expect(api.deliver).toHaveBeenCalledExactlyOnceWith(first);
    expect(summary()).toHaveValue(first.summary);
    expect(button("학생에게 반환")).toBeEnabled();

    fireEvent.change(summary(), { target: { value: retry.summary } });
    fireEvent.click(button("학생에게 반환"));
    await screen.findByText("학생에게 피드백을 반환했습니다.");
    expect(api.save).toHaveBeenNthCalledWith(2, { ...first, summary: retry.summary }, undefined);
    expect(api.deliver).toHaveBeenNthCalledWith(2, retry);
    expect(api.load.mock.calls).toEqual(Array.from({ length: 4 }, () => [attempt.id]));
    expect(summary()).toHaveValue(retry.summary);
    expect(summary()).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환|첨삭 추가/ })).toBeNull();
});

it("preserves the existing markup and anchored comment on a text-only save when hydration failed", async () => {
    const next = { ...draft, revision: 4, summary: "글만 변경했습니다." };
    api.restore.mockResolvedValue(null);
    api.save.mockResolvedValueOnce(saved(next));
    api.load.mockResolvedValueOnce(loaded(next));
    render(<TeacherAttemptPage />);
    await screen.findByText(/기존 첨삭을 불러오지 못했습니다/);
    expect(api.restore).toHaveBeenCalledWith(draft.markup!.strokesRef);
    fireEvent.click(button("교사 첨삭"));
    expect(screen.queryByRole("button", { name: "첨삭 추가" })).toBeNull();
    fireEvent.change(summary(), { target: { value: "  " + next.summary + "  " } });
    fireEvent.click(button("초안 저장"));
    await screen.findByText("피드백 초안을 저장했습니다.");
    expect(api.save).toHaveBeenCalledExactlyOnceWith({ ...draft, summary: next.summary }, undefined);
    expect(api.deliver).not.toHaveBeenCalled();
    expect(summary()).toHaveValue(next.summary);
    expect(screen.getByText("부호를 확인하세요.")).toBeInTheDocument();
});

it.each([{ revision: 5 }, { id: "another-draft" }, { status: "returned" as const }])(
    "withholds delivery after a conflicting post-save reload (%o)", async change => {
        const next = { ...draft, revision: 4 };
        api.save.mockResolvedValueOnce(saved(next));
        api.load.mockResolvedValueOnce(loaded({ ...next, ...change, summary: "다른 수정본" }));
        render(<TeacherAttemptPage />);
        await screen.findByRole("region", { name: "시험지" });
        fireEvent.click(button("학생에게 반환"));
        await screen.findByText(/다른 곳에서 피드백을 수정했습니다/);
        expect(api.deliver).not.toHaveBeenCalled();
        expect(summary()).toHaveValue(draft.summary);
    },
);

it.each([
    { status: "unauthorized" },
    { status: "loaded", attempt: { ...attempt, organizationId: "another-school" } },
])("never opens feedback for an unauthorized attempt (%#)", async detail => {
    api.detail.mockResolvedValueOnce(detail);
    render(<TeacherAttemptPage />);
    await screen.findByRole("heading", { name: "선생님 로그인이 필요합니다." });
    expect(api.load).not.toHaveBeenCalled();
    expect(api.restore).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환/ })).toBeNull();
});

it.each([
    { status: "unauthorized" }, { status: "service_unavailable" },
    loaded({ ...draft, attemptId: "elsewhere" }), loaded({ ...draft, examId: "elsewhere" }),
    loaded({ ...draft, organizationId: "elsewhere" }), loaded({ ...draft, studentProfileId: "elsewhere" }),
])("keeps an inaccessible or mismatched feedback record read-only until a successful retry (%#)", async failure => {
    api.load.mockReset().mockResolvedValueOnce(failure).mockResolvedValueOnce(loaded(draft));
    render(<TeacherAttemptPage />);
    const retry = await screen.findByRole("button", { name: "피드백 다시 불러오기" });
    expect(screen.getByRole("alert")).toHaveTextContent("기존 피드백을 불러오지 못했습니다.");
    expect(summary()).toHaveAttribute("readonly");
    expect(summary()).toHaveValue("");
    expect(screen.queryByText("부호를 확인하세요.")).toBeNull();
    expect(screen.queryByRole("button", { name: /초안 저장|학생에게 반환/ })).toBeNull();
    expect(api.cache).not.toHaveBeenCalled();
    fireEvent.click(retry);
    await screen.findByDisplayValue(draft.summary!);
    expect(summary()).not.toHaveAttribute("readonly");
    expect(button("학생에게 반환")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "피드백 다시 불러오기" })).toBeNull();
    expect(api.load.mock.calls).toEqual([[attempt.id], [attempt.id]]);
    expect(api.cache).toHaveBeenCalledExactlyOnceWith({ feedback: draft });
    expect(api.save).not.toHaveBeenCalled();
    expect(api.deliver).not.toHaveBeenCalled();
});

it.each(["save", "save reload", "return", "return reload"])(
    "never caches or exposes a mismatched student at the %s boundary", async phase => {
        const next = { ...draft, revision: 4 };
        const returned: AttemptFeedback = { ...next, status: "returned", revision: 5 };
        const record = (stage: string, feedback: AttemptFeedback) => stage === phase
            ? { ...feedback, studentProfileId: "someone-else", summary: "다른 학생의 피드백" } : feedback;
        api.save.mockResolvedValueOnce(saved(record("save", next)));
        api.load.mockResolvedValueOnce(loaded(record("save reload", next)))
            .mockResolvedValueOnce(loaded(record("return reload", returned)));
        api.deliver.mockResolvedValueOnce({ status: "returned", item: { feedback: record("return", returned) } });
        render(<TeacherAttemptPage />);
        await screen.findByRole("region", { name: "시험지" });
        fireEvent.click(button("학생에게 반환"));
        await screen.findByText("피드백 저장 중 오류가 발생했습니다.");
        expect(api.cache.mock.calls.map(([{ feedback }]) => feedback.studentProfileId)).not.toContain("someone-else");
        expect(api.deliver).toHaveBeenCalledTimes(phase.startsWith("save") ? 0 : 1);
        expect(screen.queryByText("학생에게 피드백을 반환했습니다.")).toBeNull();
        expect(summary()).toHaveValue(draft.summary);
    },
);

it("offers a new draft when the server confirms the attempt has no feedback yet", async () => {
    api.load.mockReset().mockResolvedValueOnce({ status: "not_found" });
    render(<TeacherAttemptPage />);
    expect(await screen.findByRole("button", { name: "초안 저장" })).toBeEnabled();
    expect(summary()).toHaveValue("");
    expect(summary()).not.toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "피드백 다시 불러오기" })).toBeNull();
});

it.each([{ revision: 6 }, { id: "someone-else" }, { status: "draft" as const }])(
    "does not claim delivery when the confirmed record differs from the expected receipt (%o)", async change => {
        const next = { ...draft, revision: 4 };
        const returned: AttemptFeedback = { ...next, status: "returned", revision: 5 };
        api.save.mockResolvedValueOnce(saved(next));
        api.deliver.mockResolvedValueOnce({ status: "returned", item: { feedback: returned } });
        api.load.mockResolvedValueOnce(loaded(next))
            .mockResolvedValueOnce(loaded({ ...returned, ...change, summary: "다른 응답" }));
        render(<TeacherAttemptPage />);
        await screen.findByRole("region", { name: "시험지" });
        fireEvent.click(button("학생에게 반환"));
        await screen.findByText(/반환 처리 결과를 확인하지 못했습니다/);
        expect(api.deliver).toHaveBeenCalledExactlyOnceWith(next);
        expect(screen.queryByText("학생에게 피드백을 반환했습니다.")).toBeNull();
        expect(summary()).toHaveValue(next.summary);
    },
);
