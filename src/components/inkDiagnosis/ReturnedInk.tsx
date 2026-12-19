"use client";

import { useMemo, useState } from "react";
import type { PdfDrawings, QuestionFeedbackComment } from "@/types/omr";
import type { StudentAttemptQuestionResult } from "@/lib/studentAttemptHistoryContract";
import { anchorStep } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence, resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import InkLens from "./InkLens";

export default function ReturnedInk({ comment, drawings, results, retakeSourceId }: {
    comment: QuestionFeedbackComment;
    drawings: PdfDrawings;
    results: StudentAttemptQuestionResult[];
    retakeSourceId?: string;
}) {
    const [selected, setSelected] = useState<number | null>(null);
    const target = useMemo(() => {
        const scoped = retakeSourceId ? results.map(r => ({ ...r, retakeSourceAttemptId: retakeSourceId })) : results;
        const row = scoped.find(r => r.questionId === comment.questionId && r.questionNumber === comment.questionNumber);
        if (!row || row.status !== "wrong" && row.status !== "unanswered" && row.status !== "correct") return;
        const region = resolveInkRegion(row, scoped);
        if (!region) return;
        const evidence = extractInkEvidence(drawings, region);
        const step = anchorStep(comment, evidence);
        return step ? { evidence, step } : undefined;
    }, [comment, drawings, results, retakeSourceId]);
    if (!target) return <small>저장된 원본에서 이 지점을 확인할 수 없습니다. 선생님이 남긴 글을 참고하세요.</small>;
    return <InkLens evidence={target.evidence} selectedStepId={selected ?? target.step}
        onSelectStep={setSelected} focusStepId={target.step} />;
}
