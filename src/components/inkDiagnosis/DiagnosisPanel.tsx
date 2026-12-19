"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileSearch, PencilLine, ScanLine, Sparkles, ZoomIn, ZoomOut } from "lucide-react";
import { previewInkDiagnosis, requestInkDiagnosis } from "@/app/actions/inkDiagnosis";
import { resolveInkSubject } from "@/lib/inkDiagnosis/resolveSubject";
import { subjectGuide } from "@/lib/inkDiagnosis/coaching";
import type { InkFailure, InkPreview, InkReview } from "@/lib/inkDiagnosis/contract";
import { anchorStep, answerChangeObservation, hasPriorAnchor, inkComment, isInkComment, MAX_INK_COMMENT } from "@/lib/inkDiagnosis/feedback";
import { sameLocation, type PendingInkNote } from "@/lib/inkDiagnosis/drafts";
import { inkEvidenceId } from "@/lib/inkDiagnosis/evidenceId";
import { extractInkEvidence, hasSubstantiveInk, resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import type { InkEvidence } from "@/lib/inkDiagnosis/types";
import type { InkDiagnosis } from "@/lib/inkDiagnosis/vision.server";
import type { Attempt, AttemptFeedback, PdfDrawings, QuestionFeedbackComment, QuestionResult } from "@/types/omr";
import InkLens from "./InkLens";
import styles from "./DiagnosisPanel.module.css";

const LinkedFinding = dynamic(() => import("./LinkedFinding"));
const CompareInk = dynamic(() => import("./CompareInk"));
const PrintedProof = dynamic(() => import("./PrintedProof"));
const PriorStepPicker = dynamic(() => import("./PriorStepPicker"));
const InkFocusHistory = dynamic(() => import("./InkFocusHistory"));

export type LoadSitting = (attemptId: string) => Promise<{ attempt: Attempt; drawings?: PdfDrawings; feedback?: AttemptFeedback } | null>;
export interface DiagnosisControls {
    currentFeedback?: AttemptFeedback;
    comments: QuestionFeedbackComment[];
    pending: PendingInkNote[];
    edit(location: Omit<PendingInkNote, "text">, text?: string): void;
    update(questionId: number, comment: QuestionFeedbackComment | null): void;
    busy: boolean;
    readOnly?: boolean;
    notice: string;
    save(returnToStudent: boolean): Promise<void>;
}

export interface DiagnosisProps {
    attempt: Attempt;
    row: QuestionResult;
    rows: QuestionResult[];
    peers: Attempt[];
    history?: readonly Attempt[];
    loadSitting: LoadSitting;
    controls?: DiagnosisControls;
}

const messages: Record<InkFailure["status"], string> = {
    invalid_request: "문항 정보를 다시 확인해 주세요.",
    forbidden: "현재 학원에서 이 분석을 사용할 수 없습니다. 계정 권한과 Academy 이용 상태를 확인하세요.",
    unauthorized: "교사 로그인 상태를 확인한 뒤 다시 열어 주세요.",
    unavailable: "필기 분석에 연결하지 못했습니다. 원본 필기와 선생님 메모는 계속 볼 수 있습니다.",
    unconfigured: "현재 서버에 Claude가 설정되지 않았습니다. 필기를 직접 짚어 피드백을 남길 수 있습니다.",
    no_evidence: "제출 당시 문항과 필기 원본을 일치시킬 수 없어 분석을 보류했습니다.",
    too_complex: "이 문항의 필기가 너무 길거나 이미지가 커서 안전하게 분석할 수 없습니다.",
    changed: "확인한 자료와 원본이 달라 전송하지 않았습니다. 미리보기를 다시 확인하세요.",
    rate_limited: "짧은 시간에 요청이 많았습니다. 잠시 후 다시 시도하세요.",
    quota: "학원 AI 사용 권한과 이용 한도를 확인하세요.",
    timeout: "응답 시간이 길어 분석을 중단했습니다. 자동으로 다시 보내지 않습니다.",
    invalid: "필기 위치와 분석 결과를 대조할 수 없어 표시하지 않았습니다.",
};

const picture = (value: string) => "data:image/png;base64," + value;

function SendPreview({ preview, busy, onCancel, onSend }: {
    preview: InkPreview; busy: boolean; onCancel(): void; onSend(): void;
}) {
    const [checked, setChecked] = useState(false);
    const [loaded, setLoaded] = useState<string[]>([]);
    const [failed, setFailed] = useState(false);
    const [expanded, setExpanded] = useState("");
    const paper = (preview.passagePngs ?? []).map((png, i, group) => ({
        png, title: group.length === 1 ? "공통 지문" : `공통 지문 ${i + 1}/${group.length}`,
    }));
    if (preview.problemPng) paper.push({ png: preview.problemPng, title: "문제" });
    const ink = [{ png: preview.inkPng, title: preview.previous ? "이번 재시험 필기" : "단계별 필기" }];
    if (preview.previous) ink.unshift({ png: preview.previous.inkPng,
        title: preview.previous.sitting === "original" ? "본시험 필기" : "이전 재시험 필기" });
    const groups = paper.length >= 2 ? [paper, ink] : [[...paper, ...ink]];
    const ready = !failed && loaded.length === paper.length + ink.length;
    return <div className={styles.confirm}>
        <strong>Claude에 보낼 자료를 확인하세요</strong>
        <p>아래 이미지와 문항 유형, 과목, 응시 구분, 단계 번호, 제출 답안 및 정답을 보냅니다.
            {preview.previous ? " 이전 응시에서 같은 문항에 남긴 필기와 제출 답안도 포함합니다." : " 이전 응시 자료는 포함하지 않습니다."}
            {" "}이름·학번은 별도 항목으로 보내지 않습니다.</p>
        {groups.map(group => <div className={styles.images} key={group[0].title}>
            {group.map(({ png, title }) => {
                const open = title === expanded;
                return <figure key={title} data-expanded={open}>
                    <figcaption>{title}
                        <button type="button" className={styles.subtle} aria-pressed={open} aria-label={title + " 확대"}
                            onClick={() => setExpanded(open ? "" : title)}>
                            {open ? <ZoomOut size={16} aria-hidden /> : <ZoomIn size={16} aria-hidden />}
                            {open ? "축소" : "확대"}
                        </button>
                    </figcaption>
                    <div tabIndex={open ? 0 : undefined} className={styles.sheet}>
                        {/* Keep the approved bytes local, including when magnified. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={picture(png)} alt={title + " 전송 미리보기"}
                            onLoad={() => setLoaded(items => items.includes(title) ? items : [...items, title])}
                            onError={() => { setFailed(true); setChecked(false); }} />
                    </div>
                </figure>;
            })}
        </div>)}
        {failed && <p role="alert">이미지를 표시하지 못해 전송을 막았습니다. 취소한 뒤 자료를 다시 열어 주세요.</p>}
        {!preview.problemPng && <p>제출 당시 문제를 확인할 수 없거나 제외했습니다. 필기 자체에서 확인되는 내용만 분석합니다.</p>}
        {(preview.subject === "korean" || preview.subject === "english") && !preview.passagePngs && preview.problemPng &&
            <p>별도의 공통 지문이 포함되지 않았습니다. 필요한 지문이 이미지 안에 있는지 확인하세요.</p>}
        <small>{subjectGuide(preview.subject).name} · {preview.sitting === "retake" ? "재시험" : "본시험"} · {preview.questionNumber}번 · {preview.answerType === "choice" ? "객관식" : "단답형"} · 제출 {preview.selectedAnswer ?? "미응답"} · 정답 {preview.correctAnswer}</small>
        {preview.previous && <small>이전 제출 답안 {preview.previous.selectedAnswer ?? "미응답"}</small>}
        <small>미리보기는 무료입니다. 분석이 끝나면 결과가 ‘판단 보류’여도 공용 AI 사용량에 1회로 기록됩니다. 자동으로 다시 보내지 않습니다.</small>
        <label className={styles.check}>
            <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} disabled={busy || !ready} />
            이미지에 이름·연락처·다른 문항이 없고, 이 필기를 외부 AI로 분석하는 데 필요한 동의와 권한이 있음을 확인했습니다.
        </label>
        <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>취소</button>
            <button type="button" className="btn btn-primary" disabled={busy || !ready || !checked} onClick={onSend}>
                <Sparkles size={16} aria-hidden /> {busy ? "필기 대조 중…" : "확인한 자료로 분석"}
            </button>
        </div>
    </div>;
}

function Finding({ result, correct, onSelect, children }: {
    result: InkDiagnosis; correct: boolean; onSelect(id: number): void; children?: React.ReactNode;
}) {
    const { kind, stepId, observed, explanation, hint, retry } = result;
    const title = {
        abstain: "판단 보류", transfer: "필기와 제출 답안이 달라요",
        supported: "정답을 뒷받침하는 근거",
        reasoning: correct ? "정답을 맞혔어도 다시 볼 지점" : "처음 다시 볼 지점",
    }[kind];
    return <section className={styles.finding} data-kind={kind} aria-label="AI 분석 초안">
        <small>AI 분석 초안 · {result.confidence === "medium" ? "근거 재확인 필요" : "교사 검토 전"}</small>
        <h4>{title}</h4>
        {stepId && <button type="button" className={styles.evidence} onClick={() => onSelect(stepId)}>
            <ScanLine size={17} aria-hidden /> {stepId}단계　{observed}
        </button>}
        <p>{explanation}</p>
        {children}
        <strong>학생에게 물어보기</strong><p>{hint}</p>
        <strong>다시 풀 때</strong><p>{retry}</p>
        <small>필기 원본과 대조해 주세요. 이 분석은 채점 결과를 바꾸지 않습니다.</small>
    </section>;
}

function CommentEditor({ attempt, loadSitting, row, controls, evidence, evidenceId, stepId, finding, onSelect, guide, previousEvidenceId, history }: {
    attempt: Attempt; loadSitting: LoadSitting; previousEvidenceId?: string;
    history?: readonly Attempt[];
    row: QuestionResult; controls: DiagnosisControls; evidence: InkEvidence; stepId: number; finding?: InkDiagnosis;
    evidenceId: string; onSelect(id: number): void; guide: ReturnType<typeof subjectGuide>;
}) {
    const saved = controls.comments.find(c => isInkComment(c) && c.questionId === row.questionId);
    const location = { questionId: row.questionId, questionNumber: row.questionNumber, evidenceId, stepId };
    const pending = controls.pending.find(item => sameLocation(item, location));
    const blocked = controls.pending.length > 0;
    const [applied, setApplied] = useState(false);
    const savedAt = saved ? anchorStep(saved, evidence) : null;
    const initial = savedAt === stepId ? saved?.body ?? "" : "";
    const draft = pending?.text ?? initial;
    function setDraft(text: string) {
        controls.edit(location, text === initial ? undefined : text);
        setApplied(false);
    }
    const next = inkComment(row, evidence, stepId, draft);
    // A text edit preserves the teacher's paired mark. Moving the current
    // highlight invalidates the link and requires choosing the prior step again.
    const prepared = next && saved && savedAt === stepId && saved.questionNumber === row.questionNumber
        ? { ...next, id: saved.id, ...(saved.inkFocus && { inkFocus: saved.inkFocus }) } : next;
    const active = !!prepared && saved?.id === prepared.id && saved.body === prepared.body;
    const useFinding = finding?.stepId === stepId || finding?.kind === "abstain";
    const suggested = useFinding
        ? [finding.hint, finding.retry].join("\n")
        : row.status === "correct" && !finding ? guide.recovered : [guide.check, guide.retry].join("\n");
    const focusHistory = attempt.identityType === "registered" && !!attempt.studentProfileId && !attempt.guestId
        && resolveInkSubject(row, attempt.examTitle) !== "other" && <InkFocusHistory
            attempt={attempt} row={row} history={history ?? []}
            comment={active || (controls.readOnly && savedAt) ? saved : undefined}
            readOnly={controls.readOnly} disabled={controls.busy || blocked}
            onChange={comment => {
                if (active && !controls.busy && !blocked && !controls.readOnly) controls.update(row.questionId, comment);
            }} />;
    if (controls.readOnly) return <section className={styles.editor} aria-label="반환한 필기 피드백">
        <strong>학생에게 반환한 피드백{savedAt && " · " + savedAt + "단계"}</strong>
        <p style={{ whiteSpace: "pre-wrap" }}>{saved?.body ?? "이 문항에는 따로 남긴 필기 메모가 없습니다."}</p>
        {focusHistory}
        <div role="status">{controls.notice}</div>
    </section>;
    return <section className={styles.editor} aria-label="필기 피드백 작성">
        <div className={styles.between}>
            <strong><PencilLine size={16} aria-hidden /> {row.questionNumber}번 · {stepId}단계에 남길 말</strong>
            <button type="button" className={styles.subtle} disabled={controls.busy || draft.includes(suggested)
                || draft.length + suggested.length + (draft ? 1 : 0) > MAX_INK_COMMENT}
                onClick={() => setDraft(draft ? draft + "\n" + suggested : suggested)}>
                {finding && !useFinding ? "과목별 기본 질문 넣기" : "질문과 연습 제안 넣기"}
            </button>
        </div>
        <textarea value={draft} rows={3} maxLength={MAX_INK_COMMENT} disabled={controls.busy}
            aria-label="학생에게 남길 필기 피드백" placeholder="직접 확인한 부분과 다시 풀 때의 힌트를 적어 주세요."
            onChange={e => setDraft(e.target.value)} />
        <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" disabled={controls.busy || !prepared || active && !pending}
                onClick={() => {
                    if (!prepared) return;
                    controls.edit(location);
                    controls.update(row.questionId, prepared);
                    setApplied(true);
                }}><Check size={16} aria-hidden /> {saved ? "내용·위치 반영" : "피드백에 추가"}</button>
            {pending && <button type="button" className={styles.subtle} disabled={controls.busy}
                onClick={() => controls.edit(location)}>이 단계 편집 취소</button>}
            {saved && <button type="button" className={styles.subtle} disabled={controls.busy || blocked} onClick={() => {
                controls.update(row.questionId, null); setApplied(true);
            }}>표시 삭제</button>}
            <small>{draft.length}/{MAX_INK_COMMENT}</small>
        </div>
        {saved && !active && <small>문항마다 한 지점을 지정합니다. {savedAt ? savedAt + "단계에 남긴 피드백" : "이전에 남긴 피드백"}은 새 내용을 반영하면 교체됩니다.</small>}
        {saved && hasPriorAnchor(saved) && savedAt !== stepId &&
            <small>다른 단계에 반영하면 본시험과 연결한 표시가 해제됩니다.</small>}
        {saved?.inkFocus && savedAt !== stepId && <small>다른 단계에 반영하면 확인할 기준도 다시 선택해야 합니다.</small>}
        {saved && active && attempt.retake?.mode === "wrong" && attempt.identityType === "registered"
            && !!attempt.studentProfileId && !attempt.guestId && <PriorStepPicker
                key={JSON.stringify([attempt.id, attempt.retake.sourceAttemptId, evidenceId, saved.id])}
                attempt={attempt} row={row} loadSitting={loadSitting} comment={saved}
                disabled={controls.busy || blocked} suggestedEvidenceId={previousEvidenceId}
                suggestedStepId={finding?.stepId === stepId ? finding.comparison?.priorStepId : undefined}
                onChange={comment => controls.update(row.questionId, comment)} />}
        {focusHistory}
        {blocked && <div className={styles.pending}>
            <small>작성 중인 메모를 반영하거나 편집을 취소한 뒤 저장·반환할 수 있습니다.</small>
            <div className={styles.actions}>
                {controls.pending.map(item => {
                    const label = item.questionNumber + "번 " + item.stepId + "단계";
                    const key = item.questionId + ":" + item.stepId + ":" + item.evidenceId;
                    return item.questionId === row.questionId && item.evidenceId === evidenceId
                        ? <button type="button" key={key} className={styles.subtle}
                            onClick={() => onSelect(item.stepId)}>{label} 편집 중</button>
                        : <small key={key}>{label} 편집 중</small>;
                })}
            </div>
        </div>}
        {(saved || applied) && <>
            <div className={styles.actions}>
                <button type="button" className="btn btn-secondary" disabled={controls.busy || blocked}
                    onClick={() => void controls.save(false)}>초안 저장</button>
                <button type="button" className="btn btn-primary" disabled={controls.busy || blocked || !active}
                    onClick={() => void controls.save(true)}>학생에게 반환</button>
            </div>
            <small>저장과 반환은 이 응시의 전체 피드백에 적용됩니다. 반환해야 학생이 글과 표시를 볼 수 있습니다.</small>
        </>}
        <div role="status">{controls.notice}</div>
    </section>;
}

type ReviewState = InkReview | { status: "pending" };
type Session = {
    reviews: Record<string, ReviewState | undefined>;
    put(key: string, value: ReviewState | undefined): void;
};

function Workbench({ local, attempt, row, controls, session, loadSitting, history }: {
    local: InkEvidence; attempt: Attempt; row: QuestionResult; controls?: DiagnosisControls; session: Session;
    history?: readonly Attempt[];
    loadSitting: LoadSitting;
}) {
    const [preview, setPreview] = useState<InkPreview>();
    const evidenceId = useMemo(() => inkEvidenceId(local), [local]);
    const reviewKey = JSON.stringify([attempt.organizationId, attempt.id, attempt.questionResultsFullEvidenceHash,
        attempt.retake?.sourceAttemptId, row.questionId, row.questionNumber, row.selectedAnswer, row.correctAnswer,
        row.answerType, resolveInkSubject(row, attempt.examTitle), evidenceId]);
    const review = session.reviews[reviewKey];
    const setReview = (value?: ReviewState) => session.put(reviewKey, value);
    const [includeProblem, setIncludeProblem] = useState(true);
    const [includePrevious, setIncludePrevious] = useState(false);
    const canPair = attempt.retake?.mode === "wrong" && !!attempt.studentProfileId
        && !attempt.guestId && attempt.identityType !== "guest";
    const [preparing, setPreparing] = useState(false);
    const busy = preparing || review?.status === "pending";
    const [stepId, setStepId] = useState<number | null>(null);
    const evidence = local;
    const saved = controls?.comments.find(c => isInkComment(c) && c.questionId === row.questionId);
    const annotated = saved ? anchorStep(saved, evidence) : null;
    const finding = review?.status === "ok" ? review.diagnosis : undefined;
    const printEvidence = review?.status === "ok" ? review.printEvidence : undefined;
    const focus = annotated ?? (finding?.kind === "reasoning" && finding.confidence === "high"
        && printEvidence?.status !== "unverified" ? finding.stepId : null);
    const current = evidence.steps.find(s => s.id === (stepId ?? annotated ?? finding?.stepId)) ?? evidence.steps[0];
    const guide = subjectGuide(resolveInkSubject(row, attempt.examTitle));
    const lens = useRef<HTMLDivElement>(null);
    function showStep(id: number) {
        setStepId(id);
        const bounds = lens.current?.getBoundingClientRect();
        if (bounds && (bounds.top < 0 || bounds.top >= window.innerHeight)) {
            lens.current?.scrollIntoView({ block: "start" });
        }
    }
    const timing = attempt.questionTimings?.find(t => t.questionId === row.questionId && t.questionNumber === row.questionNumber);
    const observation = answerChangeObservation(timing?.events, row, current);
    const target = { attemptId: attempt.id, questionId: row.questionId, includeProblem, includePrevious: canPair && includePrevious };
    const substantive = useMemo(() => hasSubstantiveInk(evidence), [evidence]);
    async function inspect() {
        if (busy) return;
        setPreparing(true);
        setReview(undefined);
        try {
            const prepared = await previewInkDiagnosis(target);
            if (prepared.status !== "ready") return setReview(prepared);
            if (!!prepared.previous !== target.includePrevious || (!target.includeProblem && (prepared.problemPng || prepared.passagePngs))
                || (prepared.passagePngs && !prepared.problemPng)
                || prepared.questionNumber !== row.questionNumber || prepared.correctAnswer !== row.correctAnswer
                || prepared.selectedAnswer !== (row.selectedAnswer ?? null)
                || prepared.subject !== resolveInkSubject(row, attempt.examTitle) || prepared.evidenceId !== evidenceId
                || prepared.answerType !== (row.answerType ?? "choice") || prepared.sitting !== (attempt.retake ? "retake" : "original")) {
                return setReview({ status: "changed" });
            }
            setPreview(prepared);
        } catch { setReview({ status: "unavailable" }); }
        finally { setPreparing(false); }
    }
    async function analyze() {
        if (busy || !preview) return;
        setReview({ status: "pending" });
        try {
            const outcome = await requestInkDiagnosis({ ...target, previewId: preview.previewId, confirmed: true });
            setReview(outcome);
            if (outcome.status === "ok") setStepId(outcome.diagnosis.stepId);
            else setPreview(undefined);
        } catch { setReview({ status: "unavailable" }); setPreview(undefined); }

    }

    return <>
        <div className={styles.grid} ref={lens}>
            <InkLens evidence={evidence} selectedStepId={current.id} onSelectStep={setStepId} focusStepId={focus}
                backgroundUrl={preview?.problemPng ? picture(preview.problemPng) : undefined} pageAspectRatio={preview?.pageRatio} />
            <div className={styles.analysis}>
                {finding ? <>
                    <Finding result={finding} correct={row.status === "correct"} onSelect={showStep}>
                        {printEvidence && <PrintedProof evidence={printEvidence} preview={preview} />}
                    </Finding>
                    <button type="button" className={styles.subtle}
                        onClick={() => { setReview(); setPreview(undefined); }}>분석 초안 닫기</button>
                </> : <>
                    <small>{guide.focus}</small>
                    <h4>{row.status === "correct" ? "풀이 근거 확인하기" : "이 단계를 설명할 수 있나요?"}</h4>
                    <p>{row.status === "correct" ? guide.recovered : guide.check}</p>
                    {!substantive && <p>필기 양이 적거나 표시만 있어 풀이 판단을 보류합니다.</p>}
                    {substantive && !preview && review?.status !== "pending" && <>
                        <label className={styles.check}>
                            <input type="checkbox" checked={includeProblem} disabled={!!busy}
                                onChange={e => setIncludeProblem(e.target.checked)} />문제와 연결된 지문 포함
                        </label>
                        {canPair && <label className={styles.check}>
                            <input type="checkbox" checked={includePrevious} disabled={busy}
                                onChange={e => setIncludePrevious(e.target.checked)} />
                            이전 응시의 같은 문항 필기와 답안도 대조
                        </label>}
                        <button type="button" className="btn btn-primary" disabled={busy} onClick={inspect}>
                            <FileSearch aria-hidden size={16} />{busy ? "자료 준비 중…" : row.status === "correct" ? "정답 근거 분석 자료 확인" : "AI 분석 자료 확인"}
                        </button>
                        <small>미리보기만으로는 외부에 전송되지 않습니다.</small>
                    </>}
                </>}
                {review?.status === "pending" && <p role="status">필기와 제출값을 대조하고 있습니다.</p>}
                {review && review.status !== "pending" && review.status !== "ok" && <p role="alert">{messages[review.status]}
                    {review.status === "no_evidence" && includePrevious && " 이전 응시 대조를 해제하면 이번 필기만 확인할 수 있습니다."}</p>}
                {observation && <p className={styles.timeline}>{observation}</p>}
                {annotated && <small>선생님이 지정한 지점은 {annotated}단계입니다.</small>}
            </div>
        </div>
        {finding?.comparison && finding.stepId && <LinkedFinding comparison={finding.comparison} currentStepId={finding.stepId}
            onSelect={showStep} preview={preview} />}
        {preview?.previous && finding && !finding.comparison && <p>두 풀이에서 무엇이 달라졌는지 확인할 근거가 부족해 이번 풀이만 표시합니다.</p>}
        {preview && !finding && <SendPreview key={preview.previewId} preview={preview} onCancel={() => setPreview(undefined)}
            busy={!!busy} onSend={analyze} />}
        {controls && <CommentEditor row={row} evidence={evidence} evidenceId={evidenceId} controls={controls}
            attempt={attempt} loadSitting={loadSitting} history={history}
            previousEvidenceId={preview?.previous?.sitting === "original" ? preview.previousEvidenceId : undefined}
            stepId={current.id} finding={finding} onSelect={showStep} guide={guide} />}
    </>;
}

function CurrentInk({ attempt, row, rows, loadSitting, controls, session, history }: DiagnosisProps & { session: Session }) {
    const region = useMemo(() => resolveInkRegion(row, rows), [row, rows]);
    const [archived, setDrawings] = useState<PdfDrawings>();
    const drawings = attempt.drawings ?? archived;
    const [failed, setFailed] = useState(false);
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!region || drawings || !attempt.handwritingArchived) return;
        let stale = false;
        void loadSitting(attempt.id).then(value => {
            if (stale) return;
            if (value?.attempt.id === attempt.id && value.drawings) setDrawings(value.drawings);
            else setFailed(true);
        }).catch(() => { if (!stale) setFailed(true); });
        return () => { stale = true; };
    }, [attempt, drawings, loadSitting, region, retry]);
    const evidence = useMemo(() => region && drawings && extractInkEvidence(drawings, region), [drawings, region]);
    if (!attempt.handwritingArchived && !drawings) return <p>이 응시에는 보관된 필기 원본이 없습니다.</p>;
    if (!region) return <p>문항과 필기의 위치를 정확히 연결할 수 없습니다. 필기 원본에서 직접 확인해 주세요.</p>;
    if (failed) return <div role="alert">필기 원본을 불러오지 못했습니다. <button type="button" className="btn btn-secondary"
        onClick={() => { setFailed(false); setRetry(n => n + 1); }}>다시 시도</button></div>;
    if (!evidence) return <p role="status">제출한 필기를 불러오고 있습니다.</p>;
    if (!evidence.steps.length || evidence.truncated) return <p>{evidence.truncated ? messages.too_complex
        : "이 문항에서 남아 있는 풀이를 찾지 못했습니다. 지운 획과 형광펜은 제외합니다."}</p>;
    return <Workbench key={JSON.stringify([attempt.questionResultsFullEvidenceHash, row.questionNumber, row.selectedAnswer,
        row.correctAnswer, row.answerType, resolveInkSubject(row, attempt.examTitle)])} attempt={attempt}
        row={row} local={evidence} controls={controls} session={session} loadSitting={loadSitting} history={history} />;
}

export default function DiagnosisPanel(props: DiagnosisProps) {
    const { attempt, row, peers, loadSitting } = props;
    // Keep text-only drafts while moving between questions. Unmounting this
    // report drops the entire session, including unfinished requests.
    const [reviews, setReviews] = useState<Session["reviews"]>({});
    const session: Session = {
        reviews,
        put: (key, value) => setReviews(previous => ({ ...previous, [key]: value })),
    };
    const guide = subjectGuide(resolveInkSubject(row, attempt.examTitle));
    return <section aria-label="문항별 필기 분석" className={styles.root}>
        <div className={styles.between}>
            <h3><ScanLine size={18} aria-hidden /> 풀이 렌즈</h3>
            <small>{attempt.retake ? "재시험" : "본시험"} · {guide.name} {row.questionNumber}번</small>
        </div>
        <CurrentInk key={attempt.id + ":" + row.questionId} {...props} session={session} />
        {peers.length > 0 && <CompareInk attempt={attempt} row={row} peers={peers} loadSitting={loadSitting} currentFeedback={props.controls?.currentFeedback ?? null} />}
    </section>;
}
