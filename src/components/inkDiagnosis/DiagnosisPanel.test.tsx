// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildInkFixtures } from "../../../scripts/ink-diagnosis-fixtures/index.mjs";
import type { InkPreview } from "@/lib/inkDiagnosis/contract";
import { inkEvidenceId } from "@/lib/inkDiagnosis/evidenceId";
import { anchorStep, hasPriorAnchor, inkComment, linkInkComment, priorAnchorStep } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import type { InkDiagnosis } from "@/lib/inkDiagnosis/vision.server";
import type { Attempt, QuestionResult } from "@/types/omr";
import DiagnosisPanel, { type DiagnosisProps } from "./DiagnosisPanel";

const api = vi.hoisted(() => ({ preview: vi.fn(), request: vi.fn() }));
vi.mock("@/app/actions/inkDiagnosis", () => ({
    previewInkDiagnosis: api.preview, requestInkDiagnosis: api.request,
}));

const original = buildInkFixtures()[0];
const row = {
    questionNumber: 9, questionId: 17, subject: "수학", status: "wrong", answerType: "numeric",
    selectedAnswer: 6, correctAnswer: 10, pdfRegion: original.region,
} as QuestionResult;
const attempt = {
    id: "attempt-a", studentProfileId: "student-a", organizationId: "class-a", examTitle: "수학",
    handwritingArchived: true, drawings: original.drawings, questionResults: [row],
} as Attempt;
const props: DiagnosisProps = { row, rows: [row], attempt, peers: [], loadSitting: vi.fn() };
const retake: DiagnosisProps = {
    ...props, attempt: { ...attempt, retake: { mode: "wrong", sourceAttemptId: "attempt-1", questionIds: [17] } } as Attempt,
};
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1sAAAAASUVORK5CYII=";
const preview: InkPreview = {
    status: "ready", evidenceId: inkEvidenceId(extractInkEvidence(original.drawings, original.region)),
    previewId: "c".repeat(64), questionNumber: 9, subject: "math", answerType: "numeric",
    selectedAnswer: 6, correctAnswer: 10, inkPng: png, problemPng: png, sitting: "original",
};
const dual: InkPreview = {
    ...preview, sitting: "retake", previous: { sitting: "original", selectedAnswer: 8, inkPng: png, stepIds: [1, 2, 3] },
};
const diagnosis: InkDiagnosis = {
    kind: "reasoning", stepId: 2, confidence: "high", observed: "3x=24-6",
    explanation: "등식의 양변에 한 연산이 달라요.", hint: "어떤 수를 더했나요?", retry: "구한 값을 대입해 보세요.",
};
const comparison = {
    priorStepId: 3, change: "different" as const, observed: "3x=24", explanation: "앞선 계산과 다른 부호를 썼습니다.",
};
const button = (name: string) => screen.getByRole("button", { name });
const agree = () => screen.getByRole("checkbox", { name: /필기를 외부 AI/ });
const pair = () => screen.getByRole("checkbox", { name: /이전 응시의 같은 문항/ });
const red = () => screen.queryByRole("button", { name: /^확인 지점/ });

beforeEach(() => {
    vi.resetAllMocks();
    api.preview.mockResolvedValue(preview);
    api.request.mockResolvedValue({ status: "ok", diagnosis });
});
afterEach(cleanup);

function loadPreviewImages() {
    for (const image of screen.getAllByRole("img", { name: /전송 미리보기/ })) fireEvent.load(image);
}

async function confirm(label = "AI 분석 자료 확인") {
    fireEvent.click(button(label));
    await screen.findByText("Claude에 보낼 자료를 확인하세요");
    loadPreviewImages();
    fireEvent.click(agree());
    fireEvent.click(button("확인한 자료로 분석"));
}

describe("teacher-only consent and review", () => {
    it("blocks approval of an unreadable sheet and zooms in place without changing any bytes", async () => {
        render(<DiagnosisPanel {...props} />);
        fireEvent.click(button("AI 분석 자료 확인"));
        const problem = await screen.findByRole("img", { name: "문제 전송 미리보기" });
        fireEvent.load(problem);
        fireEvent.load(problem);
        expect(agree()).toBeDisabled();
        const zoom = button("문제 확대");
        fireEvent.click(zoom);
        expect(zoom).toHaveAttribute("aria-pressed", "true");
        expect(problem).toHaveAttribute("src", "data:image/png;base64," + png);
        loadPreviewImages();
        fireEvent.click(agree());
        expect(button("확인한 자료로 분석")).toBeEnabled();
        fireEvent.error(screen.getByRole("img", { name: "단계별 필기 전송 미리보기" }));
        expect(screen.getByRole("alert")).toHaveTextContent("전송을 막았습니다");
        expect(agree()).not.toBeChecked();
        expect(button("확인한 자료로 분석")).toBeDisabled();
        expect(api.request).not.toHaveBeenCalled();
    });

    it.each([2, 4])("retains both checked steps only for a text edit at the original location (%i)", stepId => {
        const evidence = extractInkEvidence(original.drawings, original.region);
        const linked = linkInkComment({ ...inkComment(row, evidence, 2, "부호를 확인해 봐요.")!, inkFocus: "math.sign" },
            "attempt-1", evidence, 3)!;
        const pending = {
            questionId: row.questionId, questionNumber: row.questionNumber, stepId,
            text: "원래 식에 넣어서 확인해 보세요.", evidenceId: inkEvidenceId(evidence),
        };
        const controls = {
            comments: [linked], pending: [pending], edit: vi.fn(), update: vi.fn(), busy: false, notice: "", save: vi.fn(),
        };
        const loadSitting = vi.fn();
        render(<DiagnosisPanel {...retake} loadSitting={loadSitting} controls={controls} />);
        if (stepId !== 2) {
            fireEvent.click(screen.getByRole("radio", { name: "4단계" }));
            expect(screen.getByText(/본시험과 연결한 표시가 해제/)).toBeInTheDocument();
        }
        fireEvent.click(button("내용·위치 반영"));
        const changed = controls.update.mock.calls[0][1];
        expect(changed.body).toBe(pending.text);
        expect(anchorStep(changed, evidence)).toBe(stepId);
        expect(hasPriorAnchor(changed)).toBe(stepId === 2);
        expect(changed.inkFocus).toBe(stepId === 2 ? "math.sign" : undefined);
        expect(priorAnchorStep(changed, "attempt-1", evidence)).toBe(stepId === 2 ? 3 : null);
        expect(loadSitting).not.toHaveBeenCalled();
        expect(controls.save).not.toHaveBeenCalled();
        expect(api.request).not.toHaveBeenCalled();
    });

    it("opens only the cited passage with a line marker and makes no new request", async () => {
        api.preview.mockResolvedValueOnce({ ...preview, subject: "english", passagePngs: [png, png] });
        api.request.mockResolvedValueOnce({ status: "ok", diagnosis, printEvidence: {
            status: "verified", image: 2, quote: "only in winter", boxes: [{ x: .1, y: .4, width: .6, height: .03 }],
        } });
        const english = { ...row, subject: "영어" };
        render(<DiagnosisPanel {...props} row={english} rows={[english]} />);
        await confirm();
        const open = await screen.findByRole("button", { name: "인용한 줄 보기" });
        expect(screen.queryByRole("img", { name: /인용 구절/ })).toBeNull();
        fireEvent.click(open);
        const image = screen.getByRole("img", { name: "공통 지문 2 인용 구절이 있는 줄" });
        expect(image.nextElementSibling).toHaveStyle({ top: "40%", left: "10%", width: "60%", height: "3%" });
        expect(screen.queryByRole("region", { name: "공통 지문 1 원문" })).toBeNull();
        fireEvent.click(button("원문 접기"));
        expect(image).not.toBeInTheDocument();
        expect(api.request).toHaveBeenCalledTimes(1);
        expect(api.preview).toHaveBeenCalledTimes(1);
    });

    it("allows manual visual review without a red error marker when the printed quote cannot be located", async () => {
        api.preview.mockResolvedValueOnce({ ...preview, subject: "korean", passagePngs: [png] });
        api.request.mockResolvedValueOnce({ status: "ok", diagnosis, printEvidence: { status: "unverified" } });
        const korean = { ...row, subject: "국어" };
        render(<DiagnosisPanel {...props} row={korean} rows={[korean]} />);
        await confirm();
        fireEvent.click(await screen.findByRole("button", { name: "원문 직접 확인" }));
        expect(screen.getByRole("region", { name: "문제 원문" })).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "공통 지문 1 원문" })).toBeInTheDocument();
        expect(screen.queryByRole("img", { name: /인용 구절/ })).toBeNull();
        expect(red()).toBeNull();
    });

    it("requires explicit review after each cancel and sends only references for the approved target", async () => {
        render(<DiagnosisPanel {...props} />);
        expect(screen.queryByRole("checkbox", { name: /이전 응시/ })).toBeNull();
        expect(red()).toBeNull();
        expect(api.preview).not.toHaveBeenCalled();
        fireEvent.click(button("AI 분석 자료 확인"));
        await screen.findByText("Claude에 보낼 자료를 확인하세요");
        expect(screen.getByText(/미리보기는 무료/)).toHaveTextContent(/판단 보류.*공용 AI 사용량에 1회.*자동으로 다시 보내지 않습니다/);
        expect(api.request).not.toHaveBeenCalled();
        expect(button("확인한 자료로 분석")).toBeDisabled();
        expect(screen.getByRole("img", { name: "문제 전송 미리보기" })).toHaveAttribute("src", "data:image/png;base64," + png);
        loadPreviewImages();
        fireEvent.click(agree());
        fireEvent.click(button("취소"));
        expect(api.request).not.toHaveBeenCalled();
        fireEvent.click(button("AI 분석 자료 확인"));
        await screen.findByText("Claude에 보낼 자료를 확인하세요");
        loadPreviewImages();
        expect(agree()).not.toBeChecked();
        fireEvent.click(agree());
        fireEvent.click(button("확인한 자료로 분석"));
        await screen.findByText("처음 다시 볼 지점");
        expect(api.request).toHaveBeenCalledExactlyOnceWith({
            attemptId: attempt.id, questionId: 17, includeProblem: true, includePrevious: false,
            previewId: preview.previewId, confirmed: true,
        });
        expect(red()).toHaveTextContent("확인 지점 2");
        fireEvent.click(button("분석 초안 닫기"));
        expect(red()).toBeNull();
        expect(button("AI 분석 자료 확인")).toBeEnabled();
    });

    it("only includes a verified previous answer when requested, keeping each step number distinct", async () => {
        api.preview.mockResolvedValueOnce(dual);
        api.request.mockResolvedValueOnce({ status: "ok", diagnosis: { ...diagnosis, comparison } });
        render(<DiagnosisPanel {...retake} />);
        expect(pair()).not.toBeChecked();
        fireEvent.click(pair());
        await confirm();
        expect(api.preview).toHaveBeenCalledExactlyOnceWith({
            attemptId: attempt.id, questionId: 17, includeProblem: true, includePrevious: true,
        });
        await screen.findByRole("region", { name: "이전 풀이와 재시험 비교" });
        expect(screen.getByText("본시험 3단계")).toBeVisible();
        expect(screen.getByText("이번 재시험 2단계")).toBeVisible();
        fireEvent.click(button("이전 필기 보기"));
        expect(screen.getByRole("img", { name: /본시험 단계별 필기/ })).toBeVisible();
        fireEvent.click(screen.getByRole("radio", { name: "1단계" }));
        fireEvent.click(button("이번 2단계 보기"));
        expect(screen.getByRole("radio", { name: /2단계 · 확인/ })).toBeChecked();
    });

    it("does not relabel a standalone finding as a comparison when either anchor is insufficient", async () => {
        api.preview.mockResolvedValueOnce(dual);
        render(<DiagnosisPanel {...retake} />);
        fireEvent.click(pair());
        await confirm();
        await screen.findByText(/이번 풀이만 표시/);
        expect(screen.queryByRole("region", { name: "이전 풀이와 재시험 비교" })).toBeNull();
        expect(red()).toBeInTheDocument();
    });

    it.each([
        { evidenceId: "different" }, { selectedAnswer: 5 }, { correctAnswer: 1 }, { questionNumber: 22 },
        { previous: dual.previous }, { subject: "english" }, { sitting: "retake" }, { answerType: "choice" },
    ])("does not ask for consent to stale or unrequested material %#", async changes => {
        api.preview.mockResolvedValueOnce({ ...preview, ...changes });
        render(<DiagnosisPanel {...props} />);
        fireEvent.click(button("AI 분석 자료 확인"));
        expect(await screen.findByRole("alert")).toHaveTextContent("원본이 달라");
        expect(api.request).not.toHaveBeenCalled();
    });

    it("prevents unexpected printed images in handwriting-only analysis", async () => {
        render(<DiagnosisPanel {...props} />);
        fireEvent.click(screen.getByRole("checkbox", { name: /문제와 연결된 지문 포함/ }));
        fireEvent.click(button("AI 분석 자료 확인"));
        expect(await screen.findByRole("alert")).toHaveTextContent("원본이 달라");
        expect(api.request).not.toHaveBeenCalled();
    });

    it("keeps paired refusal explicit and reopens a single sitting by teacher choice", async () => {
        api.preview.mockResolvedValueOnce({ status: "no_evidence" }).mockResolvedValueOnce({ ...preview, sitting: "retake" });
        render(<DiagnosisPanel {...retake} />);
        fireEvent.click(pair());
        fireEvent.click(button("AI 분석 자료 확인"));
        expect(await screen.findByRole("alert")).toHaveTextContent("이전 응시 대조를 해제하면");
        expect(api.request).not.toHaveBeenCalled();
        fireEvent.click(pair());
        await confirm();
        await screen.findByText("처음 다시 볼 지점");
        expect(api.request.mock.calls[0][0].includePrevious).toBe(false);
    });

    it.each([
        ["transfer", "high", "필기와 제출 답안이 달라요"],
        ["abstain", "low", "판단 보류"],
        ["reasoning", "medium", "근거 재확인 필요"],
    ])("does not put a red marker on %s / %s", async (kind, confidence, title) => {
        api.request.mockResolvedValue({ status: "ok", diagnosis: {
            ...diagnosis, kind, confidence, stepId: kind === "abstain" ? null : 3,
        } });
        render(<DiagnosisPanel {...props} />);
        await confirm();
        expect(await screen.findByRole("region", { name: "AI 분석 초안" })).toHaveTextContent(title);
        expect(red()).toBeNull();
    });

    it("labels a different step's practice as generic without assuming a correct retake fixed the reasoning", async () => {
        const correct = { ...row, selectedAnswer: 10, status: "correct" as const };
        api.preview.mockResolvedValue({ ...preview, selectedAnswer: 10, sitting: "retake" });
        const controls = {
            comments: [], pending: [], edit: vi.fn(), update: vi.fn(), busy: false, notice: "", save: vi.fn(),
        };
        render(<DiagnosisPanel {...retake} row={correct} rows={[correct]} controls={controls} />);
        await confirm("정답 근거 분석 자료 확인");
        expect(await screen.findByText("정답을 맞혔어도 다시 볼 지점")).toBeVisible();
        fireEvent.click(screen.getByRole("radio", { name: "4단계" }));
        fireEvent.click(button("과목별 기본 질문 넣기"));
        const [location, text] = controls.edit.mock.calls[0];
        expect(location.stepId).toBe(4);
        expect(text).toContain("양변에 어떤 연산");
        expect(text).not.toContain(diagnosis.hint);
        expect(text).not.toContain("달라진");
        expect(controls.update).not.toHaveBeenCalled();
    });

    it("supports a correct retake without treating the supporting line as an error", async () => {
        const correct = { ...row, selectedAnswer: 10, status: "correct" as const };
        api.preview.mockResolvedValue({ ...preview, selectedAnswer: 10, sitting: "retake" });
        api.request.mockResolvedValue({ status: "ok", diagnosis: { ...diagnosis, kind: "supported", observed: "3x=24+6" } });
        render(<DiagnosisPanel {...retake} row={correct} rows={[correct]} />);
        await confirm("정답 근거 분석 자료 확인");
        expect(await screen.findByText("정답을 뒷받침하는 근거")).toBeVisible();
        expect(red()).toBeNull();
    });

    it("retains the text once per question, discards consent and resets on changed answers", async () => {
        const view = render(<DiagnosisPanel {...props} />);
        await confirm();
        await screen.findByText("처음 다시 볼 지점");
        const other = { ...row, questionId: 18, questionNumber: 10 };
        view.rerender(<DiagnosisPanel {...props} row={other} rows={[other]} />);
        expect(red()).toBeNull();
        view.rerender(<DiagnosisPanel {...props} />);
        expect(red()).toBeInTheDocument();
        expect(api.request).toHaveBeenCalledOnce();
        view.rerender(<DiagnosisPanel {...props} row={{ ...row, selectedAnswer: 9 }} />);
        expect(red()).toBeNull();
        expect(button("AI 분석 자료 확인")).toBeEnabled();
    });

    it("does not retry a timeout, and starts with consent off when reopened", async () => {
        api.request.mockResolvedValue({ status: "timeout" });
        render(<DiagnosisPanel {...props} />);
        await confirm();
        expect(await screen.findByRole("alert")).toHaveTextContent("자동으로 다시 보내지 않습니다");
        expect(api.request).toHaveBeenCalledOnce();
        expect(red()).toBeNull();
        fireEvent.click(button("AI 분석 자료 확인"));
        await screen.findByText("Claude에 보낼 자료를 확인하세요");
        expect(agree()).not.toBeChecked();
    });
});
