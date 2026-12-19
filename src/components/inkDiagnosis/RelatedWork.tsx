"use client";

import { useEffect, useState } from "react";
import { loadTeacherAttemptDetail } from "@/lib/teacherAttemptClient";
import { loadTeacherAttemptFeedback } from "@/lib/teacherFeedbackClient";
import { resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import { verifyRelatedWork, type RelatedWorkRequest } from "@/lib/inkDiagnosis/relatedWork";
import type { Attempt, PdfDrawings } from "@/types/omr";
import type { LoadSitting } from "./DiagnosisPanel";
import { makeView, SittingView } from "./CompareInk";
import styles from "./CompareInk.module.css";

type Props = Omit<RelatedWorkRequest, "loaded"> & {
    loadSitting: LoadSitting;
    loadArchive(attempt: Attempt): Promise<PdfDrawings | undefined>;
};

type Pair = { previous: ReturnType<typeof makeView>; current?: ReturnType<typeof makeView> };

// Other exams are local teacher evidence only. No cross-exam media or prior
// feedback becomes AI input. Keep only the question crops while expanded.
export default function RelatedWork({ attempt, row, candidate, previousRow, loadArchive, loadSitting }: Props) {
    const [pair, setPair] = useState<Pair | null>();
    useEffect(() => {
        let stale = false;
        async function open(): Promise<Pair | null> {
            const result = await loadTeacherAttemptDetail(candidate.id);
            if (stale || result.status !== "loaded") return null;
            const loaded = result.attempt;
            const verified = verifyRelatedWork({ attempt, row, candidate, previousRow, loaded });
            if (!verified || !loaded.handwritingArchived) return null;
            const [drawings, note, current] = await Promise.all([
                loadArchive(loaded),
                loadTeacherAttemptFeedback(loaded.id, loaded).catch(() => null),
                attempt.handwritingArchived && resolveInkRegion(row, attempt.questionResults ?? [])
                    ? loadSitting(attempt.id).catch(() => null) : null,
            ]);
            if (stale || !drawings) return null;
            const previous = makeView({ attempt: loaded, row: verified }, {
                attempt: loaded, drawings, feedback: note?.status === "returned" ? note : null,
            });
            if (!previous.evidence?.steps.length || previous.evidence.truncated) return null;
            const other = current?.attempt.id === attempt.id && current.attempt.organizationId === attempt.organizationId
                && current.attempt.examId === attempt.examId && current.attempt.studentProfileId === attempt.studentProfileId
                && current.attempt.studentId === attempt.studentId ? makeView({ attempt, row }, current) : undefined;
            return { previous, current: other?.evidence?.steps.length && !other.evidence.truncated ? other : undefined };
        }
        void open().then(value => { if (!stale) setPair(value); }, () => { if (!stale) setPair(null); });
        return () => { stale = true; };
    }, [attempt, row, candidate, previousRow, loadArchive, loadSitting]);

    if (pair === undefined) return <p role="status">이전 시험의 문항과 필기를 확인하고 있습니다.</p>;
    if (!pair) return <p role="alert">보관한 필기를 이전 문항과 연결할 수 없습니다. 위의 시험에서 원본을 확인해 주세요.</p>;
    return <section aria-label="다른 시험의 관련 풀이" className={styles.compare}>
        <div className={styles.result}>
            <div className={styles.columns} data-overview={false}>
                <SittingView title={`이전 · ${candidate.examTitle} ${previousRow.questionNumber}번`} view={pair.previous} compact={false} />
                {pair.current && <SittingView title={`이번 · ${row.questionNumber}번`}
                    view={{ ...pair.current, report: null }} compact={false} />}
            </div>
            <p className={styles.prompt}>{pair.current
                ? "두 문항에서 처음 근거로 삼은 줄을 각각 골라 보세요. 같은 조건을 어떤 방식으로 확인했나요?"
                : "이전 풀이에서 먼저 확인한 조건을 찾아 이번 문제에 적용해 보세요."}</p>
            <small>다른 시험의 필기와 반환 메모는 이 화면에서만 대조하며 AI로 보내지 않습니다.</small>
        </div>
    </section>;
}
