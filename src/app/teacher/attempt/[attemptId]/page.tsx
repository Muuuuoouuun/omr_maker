"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import Link from "next/link";
import { downloadRemoteStudentHandwriting } from "@/lib/studentRemoteHandwritingClient";
import { editInkNote, type PendingInkNote } from "@/lib/inkDiagnosis/drafts";
import { updateInkComments } from "@/lib/inkDiagnosis/feedback";
import type { LoadSitting } from "@/components/inkDiagnosis/DiagnosisPanel";
import { buildPdfGradeMarks } from "@/lib/pdfGradeMarks";
import type { Attempt, AttemptFeedback, Exam, FeedbackDownloadPolicy, PdfDrawings } from "@/types/omr";
import { loadJsonRecord, storedDataUrlToFile } from "@/utils/blobStore";
import { getTeacherRemoteAssetUrl } from "@/app/actions/remoteAssets";
import { hasPlanEntitlement } from "@/utils/plans";
import { useServerPlan } from "@/lib/useServerPlan";
import { formatKoreanDateTime } from "@/lib/pure";
import { safeScorePercent } from "@/lib/scoreUtils";
import { awaySeverity } from "@/lib/examAwayTracker";
import { readActiveWorkspaceContext } from "@/lib/workspaceContext";
import {
    answerTeacherAttemptQuestion,
    loadTeacherAttemptDetail as loadTeacherAttemptRecord,
    loadTeacherAttempts,
    resolveTeacherCollectionGroupCompleteness,
    setTeacherAttemptSubquestionReview,
} from "@/lib/teacherAttemptClient";
import { loadTeacherExam, loadTeacherExams } from "@/lib/teacherExamClient";
import { loadTeacherRosterSnapshot } from "@/lib/teacherRosterClient";
import {
    rosterGroupMatchesStudent,
    type RosterGroup,
    type RosterStudent,
} from "@/lib/rosterStorage";
import { toast } from "@/components/Toast";
import type { AttemptGradingSource } from "@/lib/premiumAnalytics";
import { hasTeacherSession, readTeacherSession } from "@/lib/teacherSession";
import { resolveDemoAttemptDetail, shouldUseDemoData } from "@/lib/demoData";
import ThemeToggle from "@/components/ThemeToggle";
import {
    DEFAULT_FEEDBACK_DOWNLOAD_POLICY,
    createAttemptFeedbackDraft,
    loadFeedbackMarkupDrawings,
} from "@/lib/feedbackPersistence";
import {
    loadTeacherAttemptFeedback,
    returnTeacherAttemptFeedback,
    saveTeacherAttemptFeedbackDraft,
} from "@/lib/teacherFeedbackClient";
import {
    buildStudentAttemptSeries,
    buildStudentRetakeScoreDelta,
    buildCumulativeExamMap,
    filterCumulativeAttemptsForStudent,
    markUnresolvedGrowthAttempt,
    matchRosterStudentForAttempt,
    mergeSelectedAttemptIntoPeers,
    parseStudentResultView,
    parseStudentResultQuestionNumber,
    resolveStudentResultComparisonScore,
} from "@/lib/studentResultHub";
import StudentResultHeader from "@/components/teacher/student-results/StudentResultHeader";
import StudentResultTabs from "@/components/teacher/student-results/StudentResultTabs";
import AnalyticsPanel from "@/components/teacher/student-results/AnalyticsPanel";
import type { StudentGrowthReportState } from "@/components/teacher/student-results/StudentGrowthReport";
import styles from "@/components/teacher/student-results/StudentResultHub.module.css";

const SolutionTracking = dynamic(() => import("@/components/teacher/student-results/SolutionTracking"));
const HandwritingPanel = dynamic(() => import("@/components/teacher/student-results/HandwritingPanel"));
const ReportPanel = dynamic(() => import("@/components/teacher/student-results/ReportPanel"));
const AnswersPanel = dynamic(() => import("@/components/teacher/student-results/AnswersPanel"));

type AttemptDetailLoadStatus = "loading" | "ready" | "not_found" | "error";
type CumulativeLoadStatus = "idle" | "loading" | "ready" | "partial" | "stale" | "error";
type AttemptAnalyticsBuilders = {
    premium: typeof import("@/lib/premiumAnalytics");
    buildStudentProfileInsight: typeof import("@/lib/studentProfileAnalytics").buildStudentProfileInsight;
    buildStudentGrowthReport: typeof import("@/lib/studentGrowthReport").buildStudentGrowthReport;
    growthClassKeyForAttempt: typeof import("@/lib/studentGrowthReport").growthClassKeyForAttempt;
};

function hasTeacherAccess(): boolean {
    return hasTeacherSession();
}

function hasDrawings(drawings?: PdfDrawings): boolean {
    return !!drawings && Object.values(drawings).some(paths => paths.length > 0);
}

function enrichGrowthAttemptContext(
    source: Attempt,
    student: RosterStudent | null,
    groups: readonly RosterGroup[],
): Attempt | null {
    if (!student) {
        const hasStableStudentIdentity = !!source.studentProfileId?.trim() || !!source.studentId?.trim();
        const hasScopedClassIdentity = !!source.classId?.trim()
            || !!source.groupId?.trim()
            || (!!source.groupName?.trim() && (!!source.regionId?.trim() || !!source.regionName?.trim()));
        return hasStableStudentIdentity && hasScopedClassIdentity ? source : null;
    }
    const studentIdentity = !source.studentProfileId?.trim() && !source.studentId?.trim() && student.id?.trim()
        ? { studentProfileId: student.id.trim() }
        : {};
    if (source.classId?.trim() || source.groupId?.trim()) {
        return Object.keys(studentIdentity).length > 0 ? { ...source, ...studentIdentity } : source;
    }
    const rosterGroup = groups.find(group => rosterGroupMatchesStudent(group, student));
    const groupName = source.groupName?.trim() || rosterGroup?.name?.trim() || student.group?.trim();
    if (!groupName) return Object.keys(studentIdentity).length > 0 ? { ...source, ...studentIdentity } : source;
    const hasRegionSnapshot = !!source.regionId?.trim() || !!source.regionName?.trim();
    const rosterRegion = rosterGroup?.region?.trim() || student.region?.trim();
    return {
        ...source,
        ...studentIdentity,
        ...(rosterGroup?.id?.trim() ? { groupId: rosterGroup.id.trim() } : {}),
        groupName,
        ...(!hasRegionSnapshot && rosterRegion
            ? { regionName: rosterRegion }
            : {}),
    };
}

async function loadTeacherPdfFile(exam: Exam): Promise<File | null> {
    const pdfData = exam.pdfDataRef?.store === "remote"
        ? await getTeacherRemoteAssetUrl(exam.pdfDataRef)
            .then(result => result.status === "signed" ? result.signedUrl : undefined)
        : exam.pdfData;
    return storedDataUrlToFile("problem.pdf", pdfData, exam.pdfDataRef);
}

async function loadAttemptDrawings(attempt: Attempt): Promise<PdfDrawings | undefined> {
    if (hasDrawings(attempt.drawings)) return attempt.drawings;
    const ref = attempt.drawingsRef ?? attempt.handwriting?.strokesRef;
    if (!ref) return undefined;
    if (ref.store !== "remote") return (await loadJsonRecord<PdfDrawings>(ref)) || undefined;
    if (ref.kind !== "attempt_handwriting" || !attempt.organizationId || ref.organizationId !== attempt.organizationId
        || ref.attemptId !== attempt.id || (ref.examId && ref.examId !== attempt.examId)
        || (attempt.handwriting?.strokesRef && attempt.handwriting.strokesRef.key !== ref.key)) return undefined;
    const signed = await getTeacherRemoteAssetUrl(ref);
    if (signed.status !== "signed") return undefined;
    const result = await downloadRemoteStudentHandwriting(signed.signedUrl);
    if (!result) throw new Error("handwriting_download_failed");
    return result;
}

/** One successful archive per open attempt. Failed reads can be retried. */
function shareCurrentInk() {
    let current: ReturnType<LoadSitting> | undefined;
    return (load: () => ReturnType<LoadSitting>) => {
        if (!current) {
            current = load().catch(() => null).then(result => {
                if (!result?.drawings) current = undefined;
                return result;
            });
        }
        return current;
    };
}

export default function TeacherAttemptPage() {
    const params = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();
    const id = params?.attemptId as string;
    const activeView = parseStudentResultView(searchParams.get("view"));
    const requestedQuestionNumber = parseStudentResultQuestionNumber(searchParams.get("question"));
    const activeAttemptIdRef = useRef(id);
    const handwritingLoadingAttemptRef = useRef<string | null>(null);
    const handwritingReadyAttemptIdRef = useRef<string | null>(null);
    const cumulativeLoadingAttemptRef = useRef<string | null>(null);
    const cumulativeSettledAttemptIdRef = useRef<string | null>(null);
    const cumulativeLoadGenerationRef = useRef(0);
    useLayoutEffect(() => {
        activeAttemptIdRef.current = id;
    }, [id]);

    const [attempt, setAttempt] = useState<Attempt | null>(null);
    const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(null);
    const [demoAttemptId, setDemoAttemptId] = useState<string>();
    const demoSnapshot = useRef<ReturnType<typeof resolveDemoAttemptDetail>>(null);
    const [peerAttempts, setPeerAttempts] = useState<Attempt[]>([]);
    const peerScope = useRef<string | null>(null);
    const [exam, setExam] = useState<Exam | null>(null);
    const [drawings, setDrawings] = useState<PdfDrawings | undefined>(undefined);
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const [handwritingStatus, setHandwritingStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
    const [accessDenied, setAccessDenied] = useState(false);
    const { plan: currentPlan } = useServerPlan();
    const [feedback, setFeedback] = useState<AttemptFeedback | null>(null);
    const [feedbackSummary, setFeedbackSummary] = useState("");
    const [feedbackPolicy, setFeedbackPolicy] = useState<FeedbackDownloadPolicy>(DEFAULT_FEEDBACK_DOWNLOAD_POLICY);
    const [teacherMarkupDrawings, setTeacherMarkupDrawings] = useState<PdfDrawings>({});
    const [feedbackViewMode, setFeedbackViewMode] = useState<"student" | "markup" | "combined">("student");
    const [feedbackNotice, setFeedbackNotice] = useState("");
    const [feedbackLoadFailed, setFeedbackLoadFailed] = useState(false);
    const [feedbackSaving, setFeedbackSaving] = useState(false);
    const [pendingNotes, setPendingNotes] = useState<PendingInkNote[]>([]);
    const [editedFeedback, setEditedFeedback] = useState(false);
    const markupEdited = useRef(false);
    const unsaved = editedFeedback || pendingNotes.length > 0;
    useEffect(() => {
        if (!unsaved) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = true;
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [unsaved]);
    const [printPdfBusy, setPrintPdfBusy] = useState(false);
    const [detailLoadStatus, setDetailLoadStatus] = useState<AttemptDetailLoadStatus>("loading");
    const [detailLoadRequest, setDetailLoadRequest] = useState(0);
    const [answerDrafts, setAnswerDrafts] = useState<Record<number, string>>({});
    const [savingAnswerFor, setSavingAnswerFor] = useState<number | null>(null);
    const [cumulativeAttempts, setCumulativeAttempts] = useState<Attempt[]>([]);
    const [cumulativeExams, setCumulativeExams] = useState<Exam[]>([]);
    const [cumulativeRoster, setCumulativeRoster] = useState<{
        students: RosterStudent[];
        groups: RosterGroup[];
    }>({ students: [], groups: [] });
    const [rosterStudent, setRosterStudent] = useState<RosterStudent | null>(null);
    const [cumulativeStatus, setCumulativeStatus] = useState<CumulativeLoadStatus>("idle");
    const [cumulativeError, setCumulativeError] = useState("");
    const [cumulativeAttemptId, setCumulativeAttemptId] = useState<string | null>(null);
    const [cumulativeLoadRequest, setCumulativeLoadRequest] = useState(0);
    const [subQuestionFilter, setSubQuestionFilter] = useState<'needs_review' | 'all'>('needs_review');
    const [savingSubQuestionKey, setSavingSubQuestionKey] = useState<string | null>(null);
    const trackingEnabled = hasPlanEntitlement(currentPlan, "solutionTracking");
    const pdfExportEnabled = hasPlanEntitlement(currentPlan, "pdfExport");
    const handwritingArchiveEnabled = hasPlanEntitlement(currentPlan, "handwritingArchive");
    const feedbackMarkupEnabled = hasPlanEntitlement(currentPlan, "feedbackMarkup");
    const studentGrowthReportsEnabled = hasPlanEntitlement(currentPlan, "studentGrowthReports");
    const [analyticsBuilders, setAnalyticsBuilders] = useState<AttemptAnalyticsBuilders | null>(null);
    useEffect(() => {
        if (!attempt || (!exam && !trackingEnabled)) return;
        let current = true;
        void Promise.all([
            import("@/lib/premiumAnalytics"),
            import("@/lib/studentProfileAnalytics"),
            import("@/lib/studentGrowthReport"),
        ]).then(([premium, profile, growth]) => {
            if (current) setAnalyticsBuilders({
                premium,
                buildStudentProfileInsight: profile.buildStudentProfileInsight,
                buildStudentGrowthReport: growth.buildStudentGrowthReport,
                growthClassKeyForAttempt: growth.growthClassKeyForAttempt,
            });
        });
        return () => { current = false; };
    }, [attempt, exam, trackingEnabled]);

    useEffect(() => {
        let cancelled = false;
        const loadTeacherAttempt = async () => {
            cumulativeLoadGenerationRef.current += 1;
            setDetailLoadStatus("loading");
            setAccessDenied(false);
            setDemoAttemptId(undefined);
            setAttempt(null);
            setActiveOrganizationId(null);
            setExam(null);
            setDrawings(undefined);
            setPdfFile(null);
            setHandwritingStatus("idle");
            handwritingLoadingAttemptRef.current = null;
            handwritingReadyAttemptIdRef.current = null;
            setFeedback(null);
            setFeedbackLoadFailed(false);
            setPendingNotes([]);
            setEditedFeedback(false);
            markupEdited.current = false;
            setFeedbackSummary("");
            setFeedbackPolicy(DEFAULT_FEEDBACK_DOWNLOAD_POLICY);
            setTeacherMarkupDrawings({});
            setFeedbackViewMode("student");
            setFeedbackNotice("");
            setFeedbackSaving(false);
            setPrintPdfBusy(false);
            setAnswerDrafts({});
            setSavingAnswerFor(null);
            setCumulativeAttempts([]);
            setCumulativeExams([]);
            setCumulativeRoster({ students: [], groups: [] });
            setRosterStudent(null);
            setCumulativeStatus("idle");
            setCumulativeError("");
            setCumulativeAttemptId(null);
            setCumulativeLoadRequest(0);
            cumulativeLoadingAttemptRef.current = null;
            cumulativeSettledAttemptIdRef.current = null;
            setSubQuestionFilter('needs_review');
            setSavingSubQuestionKey(null);

            if (!hasTeacherAccess()) {
                demoSnapshot.current = null;
                setAccessDenied(true);
                setDetailLoadStatus("ready");
                return;
            }

            const workspaceOrganizationId = readActiveWorkspaceContext().organizationId?.trim();
            setActiveOrganizationId(workspaceOrganizationId || null);

            let attemptResolved = false;
            try {
                const demoDetail = demoSnapshot.current?.attempt.id === id && shouldUseDemoData(readTeacherSession())
                    ? demoSnapshot.current : resolveDemoAttemptDetail(readTeacherSession(), id);
                demoSnapshot.current = demoDetail;
                if (demoDetail) {
                    peerScope.current = null;
                    setDemoAttemptId(demoDetail.attempt.id);
                    setAttempt(demoDetail.attempt);
                    setPeerAttempts(demoDetail.peerAttempts);
                    setExam(demoDetail.exam);
                    const nextFeedback = createAttemptFeedbackDraft(demoDetail.attempt);
                    setFeedback(nextFeedback);
                    setFeedbackSummary(nextFeedback.summary || "");
                    setFeedbackPolicy(nextFeedback.downloadPolicy);
                    setDetailLoadStatus("ready");
                    return;
                }

                const detailResult = await loadTeacherAttemptRecord(id);
                if (cancelled) return;
                if (detailResult.status === "not_found") {
                    setDetailLoadStatus("not_found");
                    return;
                }
                if (detailResult.status === "unauthorized") {
                    setAccessDenied(true);
                    setDetailLoadStatus("ready");
                    return;
                }
                if (detailResult.status === "service_unavailable") {
                    setDetailLoadStatus("error");
                    return;
                }
                const found = detailResult.attempt;
                attemptResolved = true;

                // Keep a client-side defense in depth on top of the canonical,
                // organization-scoped teacher gateway. Legacy rows without an
                // organizationId remain readable during migration.
                const attemptOrganizationId = found.organizationId?.trim();
                if (attemptOrganizationId && workspaceOrganizationId && attemptOrganizationId !== workspaceOrganizationId) {
                    setAccessDenied(true);
                    setDetailLoadStatus("ready");
                    return;
                }

                // A failed reload may keep a previously fetched series only for
                // this teacher session, organization, exam and student.
                const session = readTeacherSession();
                const scope = session?.teacherId && attemptOrganizationId && (found.studentProfileId || found.studentId || found.guestId)
                    ? JSON.stringify([session.teacherId, session.issuedAt, session.accountSessionGeneration, session.memberRole,
                        attemptOrganizationId, found.examId, found.identityType, found.studentProfileId, found.studentId, found.guestId])
                    : null;
                const reusePeers = scope !== null && peerScope.current === scope;
                peerScope.current = scope;
                setPeerAttempts(previous => reusePeers ? previous : []);
                setAttempt(found);
                void loadTeacherAttempts(found.examId)
                    .then(result => {
                        if (!cancelled) setPeerAttempts(result.items);
                    })
                    .catch(() => undefined);

                try {
                    const existingFeedback = await loadTeacherAttemptFeedback(found.id, found);
                    if (cancelled) return;
                    const nextFeedback = existingFeedback || createAttemptFeedbackDraft(found);
                    setFeedback(nextFeedback);
                    setFeedbackSummary(nextFeedback.summary || "");
                    setFeedbackPolicy(nextFeedback.downloadPolicy);
                } catch {
                    if (!cancelled) setFeedbackLoadFailed(true);
                }
                if (cancelled) return;

                const parsedExam = await loadTeacherExam(found.examId);
                if (cancelled) return;
                if (parsedExam) setExam(parsedExam);
                setDetailLoadStatus("ready");
            } catch {
                if (!cancelled) setDetailLoadStatus(attemptResolved ? "ready" : "error");
            }
        };

        void loadTeacherAttempt();

        return () => { cancelled = true; };
    }, [detailLoadRequest, id]);

    // Keep at most the current handwriting in memory while switching questions.
    // Retake archives are loaded on demand and Comparison keeps only the relevant crops.
    const readSitting = useMemo<LoadSitting>(() => {
        const current = shareCurrentInk();
        return async targetId => {
            if (!attempt || !trackingEnabled || attempt.id !== activeAttemptIdRef.current) return null;
            const selected = attempt;
            const read = async () => {
                let sitting = selected;
                if (targetId !== selected.id) {
                    const result = await loadTeacherAttemptRecord(targetId);
                    if (result.status !== "loaded") return null;
                    sitting = result.attempt;
                    if (sitting.id !== targetId || sitting.organizationId !== selected.organizationId
                        || !sitting.organizationId || sitting.examId !== selected.examId
                        || !(selected.studentProfileId || selected.studentId)
                        || (sitting.studentProfileId || sitting.studentId) !== (selected.studentProfileId || selected.studentId)
                        || sitting.guestId !== selected.guestId || activeAttemptIdRef.current !== selected.id) return null;
                }
                const [ink, peerFeedback] = await Promise.all([
                    sitting.handwritingArchived ? loadAttemptDrawings(sitting) : undefined,
                    targetId !== selected.id ? loadTeacherAttemptFeedback(targetId, sitting).catch(() => null) : null,
                ]);
                if (activeAttemptIdRef.current !== selected.id) return null;
                return { attempt: sitting, drawings: ink, feedback: peerFeedback ?? undefined };
            };
            if (targetId !== selected.id) return read();
            if (drawings) return { attempt: selected, drawings };
            return current(read);
        };
    }, [attempt, drawings, trackingEnabled]);

    const loadSitting = useCallback<LoadSitting>(async targetId => {
        const result = await readSitting(targetId);
        return result && targetId === attempt?.id && targetId === feedback?.attemptId
            ? { ...result, feedback } : result;
    }, [attempt?.id, feedback, readSitting]);

    const loadHandwritingResources = useCallback(async () => {
        if (!attempt || handwritingStatus === "loading" || handwritingStatus === "ready") return;
        const targetAttemptId = attempt.id;
        if (activeAttemptIdRef.current !== targetAttemptId) return;
        if (handwritingLoadingAttemptRef.current === targetAttemptId) return;
        handwritingLoadingAttemptRef.current = targetAttemptId;
        handwritingReadyAttemptIdRef.current = null;
        setHandwritingStatus("loading");
        try {
            const loadedExam = exam || await loadTeacherExam(attempt.examId);
            if (activeAttemptIdRef.current !== targetAttemptId) return;
            if (loadedExam && !exam) setExam(loadedExam);

            const [file, restored, markupDrawings] = await Promise.all([
                loadedExam ? loadTeacherPdfFile(loadedExam) : Promise.resolve(null),
                loadAttemptDrawings(attempt),
                feedback ? loadFeedbackMarkupDrawings(feedback) : Promise.resolve(null),
            ]);
            if (activeAttemptIdRef.current !== targetAttemptId) return;

            setPdfFile(file);
            setDrawings(restored);
            if (markupDrawings) setTeacherMarkupDrawings(markupDrawings);
            const missingMarkup = !!feedback?.markup?.strokeCount && !hasDrawings(markupDrawings ?? undefined);
            if (missingMarkup) setFeedbackNotice("기존 첨삭을 불러오지 못했습니다. 첨삭은 그대로 두고 글만 저장할 수 있습니다.");
            const drawingsReady = restored !== undefined && !missingMarkup;
            if (file && drawingsReady) {
                handwritingReadyAttemptIdRef.current = targetAttemptId;
                setHandwritingStatus("ready");
            } else {
                handwritingReadyAttemptIdRef.current = null;
                setHandwritingStatus("error");
            }
        } catch {
            if (activeAttemptIdRef.current === targetAttemptId) {
                handwritingReadyAttemptIdRef.current = null;
                setHandwritingStatus("error");
            }
        } finally {
            if (handwritingLoadingAttemptRef.current === targetAttemptId) {
                handwritingLoadingAttemptRef.current = null;
            }
        }
    }, [attempt, exam, feedback, handwritingStatus]);

    useEffect(() => {
        if (activeView === "handwriting" && (handwritingArchiveEnabled || feedback?.status === "returned") && attempt?.handwritingArchived) {
            if (detailLoadStatus !== "ready" || handwritingStatus !== "idle") return;
            const timeoutId = window.setTimeout(() => {
                void loadHandwritingResources();
            }, 0);
            return () => window.clearTimeout(timeoutId);
        }
    }, [activeView, attempt, detailLoadStatus, feedback?.status, handwritingArchiveEnabled, handwritingStatus, loadHandwritingResources]);

    const retryCumulativeLoad = useCallback(() => {
        const targetAttemptId = attempt?.id;
        if (!targetAttemptId || activeAttemptIdRef.current !== targetAttemptId) return;
        cumulativeLoadGenerationRef.current += 1;
        cumulativeSettledAttemptIdRef.current = null;
        setCumulativeStatus("idle");
        setCumulativeError("");
        setCumulativeLoadRequest(value => value + 1);
    }, [attempt]);

    useEffect(() => {
        if (!studentGrowthReportsEnabled) return;
        if (activeView !== "report") return;
        if (detailLoadStatus !== "ready" || !attempt) return;
        const targetAttemptId = attempt.id;
        if (activeAttemptIdRef.current !== targetAttemptId) return;
        if (cumulativeLoadingAttemptRef.current === targetAttemptId) return;
        if (cumulativeSettledAttemptIdRef.current === targetAttemptId) return;

        const requestGeneration = ++cumulativeLoadGenerationRef.current;
        const isCurrentCumulativeRequest = () => (
            activeAttemptIdRef.current === targetAttemptId
            && cumulativeLoadGenerationRef.current === requestGeneration
        );
        cumulativeLoadingAttemptRef.current = targetAttemptId;
        setCumulativeAttemptId(targetAttemptId);
        setCumulativeStatus("loading");
        setCumulativeError("");

        void (async () => {
            try {
                // Keep grades, timestamps and question evidence aligned with the sitting already on screen.
                const demoDetail = demoSnapshot.current;
                if (demoDetail?.attempt.id === targetAttemptId) {
                    if (!isCurrentCumulativeRequest()) return;
                    if (!shouldUseDemoData(readTeacherSession())) throw new Error("Demo session ended");
                    const demoCohort = demoDetail.cohort;
                    setCumulativeAttempts(demoCohort.attempts);
                    setCumulativeExams(demoCohort.exams);
                    setCumulativeRoster({
                        students: demoCohort.rosterStudents,
                        groups: demoCohort.rosterGroups,
                    });
                    setRosterStudent(demoDetail.rosterStudent);
                    cumulativeSettledAttemptIdRef.current = targetAttemptId;
                    setCumulativeStatus("ready");
                    return;
                }

                const [attemptResult, examResult, rosterResult] = await Promise.all([
                    loadTeacherAttempts(),
                    loadTeacherExams(),
                    loadTeacherRosterSnapshot(window.localStorage),
                ]);
                if (!isCurrentCumulativeRequest()) return;
                const matchedStudent = matchRosterStudentForAttempt(attempt, rosterResult.students);
                const warnings = [attemptResult.remoteError, examResult.remoteError, rosterResult.remoteError]
                    .filter((message): message is string => Boolean(message));
                const attemptCompleteness = resolveTeacherCollectionGroupCompleteness([
                    { ...attemptResult },
                    { ...examResult },
                    {
                        ...rosterResult,
                        items: [...rosterResult.students, ...rosterResult.groups],
                    },
                ]);
                setCumulativeAttempts(attemptResult.items);
                setCumulativeExams(examResult.items);
                setCumulativeRoster({
                    students: rosterResult.students,
                    groups: rosterResult.groups,
                });
                setRosterStudent(matchedStudent || null);
                cumulativeSettledAttemptIdRef.current = targetAttemptId;
                setCumulativeError(
                    warnings.join(" ")
                    || (attemptCompleteness === "stale" ? "일부 자료는 서버 동기화 전 로컬 저장본 기준입니다." : "")
                    || (attemptCompleteness === "error" ? "서버에서 성장 데이터를 확인하지 못했습니다." : ""),
                );
                setCumulativeStatus(attemptCompleteness);
            } catch {
                if (!isCurrentCumulativeRequest()) return;
                setCumulativeError("잠시 후 다시 시도해 주세요.");
                setCumulativeStatus("error");
            } finally {
                if (isCurrentCumulativeRequest() && cumulativeLoadingAttemptRef.current === targetAttemptId) {
                    cumulativeLoadingAttemptRef.current = null;
                }
            }
        })();
    }, [activeView, attempt, cumulativeLoadRequest, detailLoadStatus, studentGrowthReportsEnabled]);

    const analytics = useMemo(() => {
        if (!attempt || !exam || !analyticsBuilders) return null;
        const gradingResolution = analyticsBuilders.premium.resolveAttemptGrading(exam, attempt);
        const questionResults = gradingResolution.questionResults;
        const score = gradingResolution.scoreSummary;
        const counts = questionResults.reduce((acc, result) => {
            if (result.status === "correct") acc.correctCount += 1;
            if (result.status === "wrong") acc.incorrectCount += 1;
            if (result.status === "unanswered") acc.unansweredCount += 1;
            if (result.status === "ungraded") acc.ungradedCount += 1;
            return acc;
        }, { correctCount: 0, incorrectCount: 0, unansweredCount: 0, ungradedCount: 0 });
        const wrongResults = questionResults.filter(result => result.status === "wrong" || result.status === "unanswered");
        const retakeQuestionIds = analyticsBuilders.premium.buildRetakeQuestionIds(exam, attempt);
        const weaknessGroups = analyticsBuilders.premium.buildStudentWeaknessGroups(exam, attempt).slice(0, 3);
        const recommendations = analyticsBuilders.premium.buildLearningRecommendations(exam, [attempt], {
            scope: "attempt",
            attempt,
            limit: 3,
        });
        const behavior = analyticsBuilders.premium.summarizeAttemptBehavior(attempt);

        return {
            gradingSource: gradingResolution.source,
            questionResults,
            score,
            counts,
            wrongResults,
            retakeQuestionIds,
            weaknessGroups,
            recommendations,
            behavior,
        };
    }, [analyticsBuilders, attempt, exam]);

    // A link to an earlier returned note can outlive the editable exam.
    // Use only self-consistent, sealed submission rows when its read fails.
    const trackingMisses = useMemo(() => {
        if (!trackingEnabled || !attempt || !analyticsBuilders) return null;
        if (analytics) return analytics.wrongResults;
        if (exam || attempt.questionResultsSource) return null;
        const submission = analyticsBuilders.premium.resolveAttemptGrading({
            id: attempt.examId, title: attempt.examTitle, createdAt: attempt.startedAt, questions: [],
        }, attempt);
        if (submission.source !== "canonical_submission" || !submission.questionResults.length) return null;
        return submission.questionResults.filter(item => item.status === "wrong" || item.status === "unanswered");
    }, [analytics, analyticsBuilders, attempt, exam, trackingEnabled]);

    const attemptSeries = useMemo(() => {
        if (!attempt) return [];
        const examById = exam ? new Map([[exam.id, exam]]) : new Map<string, Exam>();
        const seriesAttempts = mergeSelectedAttemptIntoPeers(attempt, peerAttempts);
        const series = buildStudentAttemptSeries(attempt, seriesAttempts, examById);
        return series.length > 0 ? series : buildStudentAttemptSeries(attempt, [attempt], examById);
    }, [attempt, exam, peerAttempts]);

    const trackingHistory = useMemo(() => {
        if (!trackingEnabled || !attempt || cumulativeAttemptId !== attempt.id
            || !["ready", "partial", "stale"].includes(cumulativeStatus)) return [];
        return filterCumulativeAttemptsForStudent(attempt, cumulativeAttempts, cumulativeRoster.students,
            rosterStudent, activeOrganizationId || attempt.organizationId);
    }, [activeOrganizationId, attempt, cumulativeAttemptId, cumulativeAttempts, cumulativeRoster.students, cumulativeStatus, rosterStudent, trackingEnabled]);

    const cumulativeInsight = useMemo(() => {
        if (!attempt || !analyticsBuilders || cumulativeAttemptId !== attempt.id || !rosterStudent) return null;
        const selectedOrganizationId = activeOrganizationId || attempt.organizationId;
        const personalAttempts = filterCumulativeAttemptsForStudent(
            attempt,
            cumulativeAttempts,
            cumulativeRoster.students,
            rosterStudent,
            selectedOrganizationId,
        );
        return analyticsBuilders.buildStudentProfileInsight(
            rosterStudent,
            personalAttempts,
            buildCumulativeExamMap(cumulativeExams, selectedOrganizationId),
            { recentLimit: 8, weaknessLimit: 6 },
        );
    }, [activeOrganizationId, analyticsBuilders, attempt, cumulativeAttemptId, cumulativeAttempts, cumulativeExams, cumulativeRoster.students, rosterStudent]);

    const growthAttempts = useMemo(() => cumulativeAttempts
        .map(candidate => {
            const matchedStudent = candidate.id === attempt?.id
                ? rosterStudent
                : matchRosterStudentForAttempt(candidate, cumulativeRoster.students);
            return enrichGrowthAttemptContext(candidate, matchedStudent, cumulativeRoster.groups)
                || markUnresolvedGrowthAttempt(candidate);
        }), [attempt?.id, cumulativeAttempts, cumulativeRoster.groups, cumulativeRoster.students, rosterStudent]);

    const selectedGrowthAttempt = useMemo(() => attempt
        ? enrichGrowthAttemptContext(attempt, rosterStudent, cumulativeRoster.groups)
        : null, [attempt, cumulativeRoster.groups, rosterStudent]);

    const growthReportModel = useMemo(() => {
        if (!attempt || !selectedGrowthAttempt || cumulativeAttemptId !== attempt.id) return null;
        if (cumulativeStatus !== "ready" && cumulativeStatus !== "partial" && cumulativeStatus !== "stale") {
            return null;
        }
        const selectedStudentId = attempt.studentProfileId?.trim()
            || attempt.studentId?.trim()
            || rosterStudent?.id?.trim()
            || attempt.studentName;
        if (!analyticsBuilders) return null;
        return analyticsBuilders.buildStudentGrowthReport({
            selectedStudentId,
            selectedAttemptId: attempt.id,
            selectedClassKey: analyticsBuilders.growthClassKeyForAttempt(selectedGrowthAttempt),
            selectedOrganizationId: activeOrganizationId || attempt.organizationId,
            dataStatus: cumulativeStatus,
            attempts: growthAttempts,
            exams: cumulativeExams,
        });
    }, [activeOrganizationId, analyticsBuilders, attempt, cumulativeAttemptId, cumulativeExams, cumulativeStatus, growthAttempts, rosterStudent?.id, selectedGrowthAttempt]);

    const growthReportState = useMemo<StudentGrowthReportState>(() => {
        if (!attempt || cumulativeAttemptId !== attempt.id) return { status: "idle" };
        if (cumulativeStatus === "idle" || cumulativeStatus === "loading") {
            return { status: cumulativeStatus };
        }
        if (cumulativeStatus === "error") {
            return { status: "error", message: cumulativeError || "개인 성장 데이터를 불러오지 못했습니다." };
        }
        if (cumulativeStatus === "stale" && cumulativeError && (!selectedGrowthAttempt || !growthReportModel)) {
            return { status: "error", message: cumulativeError };
        }
        if (growthReportModel && !growthReportModel.selectedAttemptIncluded) {
            return {
                status: "error",
                message: "선택한 응시가 누적 기록에서 확인되지 않아 성장 리포트를 표시하지 않습니다.",
            };
        }
        if (
            cumulativeStatus === "partial"
            && (
                !selectedGrowthAttempt
                || !growthReportModel
            )
        ) {
            return {
                status: "error",
                message: cumulativeError || "일부 데이터만 불러와 선택한 응시의 성장 이력을 확인할 수 없습니다.",
            };
        }
        if (!selectedGrowthAttempt) {
            return { status: "empty", message: "학생·반 연결 정보가 부족해 성장 데이터를 비교할 수 없습니다." };
        }
        if (!growthReportModel) {
            return { status: "empty", message: "비교할 수 있는 완료된 원시험 기록이 없습니다." };
        }
        if (
            growthReportModel.rows.length === 0
            && growthReportModel.omittedCount === 0
            && cumulativeStatus === "ready"
        ) {
            return { status: "empty", message: "비교할 수 있는 완료된 원시험 기록이 없습니다." };
        }
        return {
            status: cumulativeStatus,
            model: growthReportModel,
            ...(cumulativeError ? { message: cumulativeError } : {}),
        };
    }, [attempt, cumulativeAttemptId, cumulativeError, cumulativeStatus, growthReportModel, selectedGrowthAttempt]);

    const selectedAttemptLabel = useMemo(() => {
        const selected = attemptSeries.find(item => item.attempt.id === attempt?.id);
        if (!selected) return attempt?.retake ? "재시험" : "원시험";
        return `${selected.kind === "retake" ? "재시험" : "원시험"} ${selected.ordinal}회`;
    }, [attempt, attemptSeries]);

    const retakeScoreDelta = useMemo(() => {
        if (!attempt?.retake) return null;
        const sourceAttempt = [
            ...attemptSeries.map(item => item.attempt),
            ...cumulativeAttempts,
        ].find(item => item.id === attempt.retake?.sourceAttemptId && item.id !== attempt.id);
        const selectedSeriesItem = attemptSeries.find(item => item.attempt.id === attempt.id);
        const currentCanonicalSummary = selectedSeriesItem?.scoreSummary
            ?? analytics?.score
            ?? {
                totalScore: attempt.totalScore,
                scorePercent: safeScorePercent(attempt.score, attempt.totalScore),
            };
        const currentSummary = selectedSeriesItem?.comparisonScore
            ?? resolveStudentResultComparisonScore(attempt, currentCanonicalSummary);
        if (!sourceAttempt) return buildStudentRetakeScoreDelta(currentSummary, null);
        const sourceSeriesItem = attemptSeries.find(item => item.attempt.id === sourceAttempt.id);
        const sourceExam = sourceAttempt.examId === exam?.id
            ? exam
            : cumulativeExams.find(item => item.id === sourceAttempt.examId);
        const sourceCanonicalSummary = sourceSeriesItem?.scoreSummary
            ?? (sourceExam && analyticsBuilders
                ? analyticsBuilders.premium.summarizeAttemptScore(sourceExam, sourceAttempt)
                : {
                    totalScore: sourceAttempt.totalScore,
                    scorePercent: safeScorePercent(sourceAttempt.score, sourceAttempt.totalScore),
                });
        const sourceSummary = sourceSeriesItem?.comparisonScore
            ?? resolveStudentResultComparisonScore(sourceAttempt, sourceCanonicalSummary);
        return buildStudentRetakeScoreDelta(currentSummary, sourceSummary);
    }, [analytics, analyticsBuilders, attempt, attemptSeries, cumulativeAttempts, cumulativeExams, exam]);

    const handleTeacherMarkupChange = (page: number, newPaths: string[]) => {
        if (feedbackSaving || feedback?.status !== "draft" || !attempt || activeAttemptIdRef.current !== attempt.id
            || handwritingReadyAttemptIdRef.current !== attempt.id) return;
        markupEdited.current = true;
        setEditedFeedback(true);
        setTeacherMarkupDrawings(prev => ({ ...prev, [page]: newPaths }));
    };

    const updateFeedbackPolicy = (patch: Partial<FeedbackDownloadPolicy>) => {
        setEditedFeedback(true);
        setFeedbackPolicy(prev => ({ ...prev, ...patch }));
    };

    const saveFeedback = async (returnAfterSave = false) => {
        if (!attempt) return;
        if (demoAttemptId === attempt.id) return;
        if (feedbackSaving || pendingNotes.length || feedbackLoadFailed || feedback?.status !== "draft"
            || attempt.guestId || attempt.studentId?.startsWith("guest:")) return;
        const targetAttemptId = attempt.id;
        if (activeAttemptIdRef.current !== targetAttemptId) return;
        setFeedbackSaving(true);
        setFeedbackNotice("");
        const base = feedback;
        const nextFeedback: AttemptFeedback = {
            ...base,
            summary: feedbackSummary.trim() || undefined,
            downloadPolicy: {
                ...feedbackPolicy,
                allowAnnotatedPdfDownload: feedbackMarkupEnabled
                    && feedbackPolicy.allowAnnotatedPdfDownload,
            },
        };
        const markupDrawingsForSave = markupEdited.current && feedbackMarkupEnabled && handwritingStatus === "ready"
            && handwritingReadyAttemptIdRef.current === targetAttemptId
            && activeAttemptIdRef.current === targetAttemptId
            ? teacherMarkupDrawings
            : undefined;
        try {
            const saveResult = await saveTeacherAttemptFeedbackDraft(nextFeedback, markupDrawingsForSave);
            if (activeAttemptIdRef.current !== targetAttemptId) return;
            if (!saveResult.localSaved && !saveResult.remoteSaved) {
                setFeedbackNotice(saveResult.remoteError || "피드백을 저장하지 못했습니다.");
                return;
            }

            let latest = await loadTeacherAttemptFeedback(targetAttemptId, attempt);
            if (activeAttemptIdRef.current !== targetAttemptId) return;
            if (!latest || latest.attemptId !== targetAttemptId) {
                setFeedbackNotice("저장한 초안을 다시 확인하지 못했습니다. 반환 전에 피드백을 새로 열어 확인해 주세요.");
                return;
            }
            if (latest.status !== "draft" || latest.id !== base.id
                || (saveResult.remoteSaved && latest.revision !== (base.revision ?? 0) + 1)) {
                setFeedbackNotice("다른 곳에서 피드백을 수정했습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.");
                return;
            }
            // Install the durable revision before attempting delivery. A failed
            // return can then be retried without conflicting with our own save.
            setFeedback(latest);
            setFeedbackSummary(latest.summary || "");
            setFeedbackPolicy(latest.downloadPolicy);
            markupEdited.current = false;
            setEditedFeedback(false);
            if (returnAfterSave) {
                const returnResult = await returnTeacherAttemptFeedback(latest);
                if (activeAttemptIdRef.current !== targetAttemptId) return;
                if (!returnResult.localSaved && !returnResult.remoteSaved) {
                    setFeedbackNotice(returnResult.remoteError || "초안은 저장됐지만 학생에게 반환하지 못했습니다.");
                    return;
                }
                latest = await loadTeacherAttemptFeedback(targetAttemptId, attempt);
                if (activeAttemptIdRef.current !== targetAttemptId) return;
                if (!latest || latest.id !== base.id || latest.attemptId !== targetAttemptId || latest.status !== "returned"
                    || (returnResult.remoteSaved && latest.revision !== (base.revision ?? 0) + 2)) {
                    setFeedbackNotice("반환 처리 결과를 확인하지 못했습니다. 피드백을 새로 열어 확인해 주세요.");
                    return;
                }
                setFeedback(latest);
                setFeedbackSummary(latest.summary || "");
                setFeedbackPolicy(latest.downloadPolicy);
            }
            setFeedbackNotice(returnAfterSave ? "학생에게 피드백을 반환했습니다." : "피드백 초안을 저장했습니다.");
        } catch {
            if (activeAttemptIdRef.current === targetAttemptId) {
                setFeedbackNotice("피드백 저장 중 오류가 발생했습니다.");
            }
        } finally {
            if (activeAttemptIdRef.current === targetAttemptId) setFeedbackSaving(false);
        }
    };

    if (accessDenied) {
        return (
            <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center' }}>
                <div>
                    <h1 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '0.5rem' }}>선생님 로그인이 필요합니다.</h1>
                    <p style={{ color: 'var(--muted)', marginBottom: '1rem' }}>학생 풀이 필기는 교사 권한에서만 열람할 수 있습니다.</p>
                    <Link href="/" className="btn btn-primary">로그인으로 이동</Link>
                </div>
            </div>
        );
    }

    if (detailLoadStatus === "loading" || (attempt !== null && attempt.id !== id)) {
        return (
            <main
                role="status"
                aria-live="polite"
                aria-busy="true"
                style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center' }}
            >
                <div>
                    <div className="loading-spinner" aria-hidden="true" style={{ margin: '0 auto 0.85rem' }} />
                    <p style={{ color: 'var(--muted)', fontWeight: 700 }}>응시 기록을 불러오는 중입니다…</p>
                </div>
            </main>
        );
    }

    if (detailLoadStatus === "error") {
        return (
            <div
                data-testid="teacher-attempt-load-error"
                role="alert"
                style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center' }}
            >
                <div>
                    <h1 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '0.5rem' }}>
                        응시 기록을 서버에서 불러오지 못했습니다.
                    </h1>
                    <p style={{ color: 'var(--muted)', marginBottom: '1rem' }}>
                        네트워크 상태를 확인한 뒤 다시 시도해 주세요.
                    </p>
                    <div style={{ display: 'flex', justifyContent: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => setDetailLoadRequest(request => request + 1)}
                        >
                            다시 시도
                        </button>
                        <Link href="/teacher/dashboard" className="btn btn-secondary">대시보드로 이동</Link>
                    </div>
                </div>
            </div>
        );
    }

    if (detailLoadStatus === "not_found" || !attempt) {
        // F3: loaded but no attempt (deleted, never synced, or wrong id) previously
        // spun forever. Show a real "not found" screen instead.
        return (
            <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center' }}>
                <div>
                    <h1 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '0.5rem' }}>응시 기록을 찾을 수 없습니다.</h1>
                    <p style={{ color: 'var(--muted)', marginBottom: '1rem' }}>삭제되었거나 접근할 수 없는 기록일 수 있습니다.</p>
                    <Link href="/teacher/dashboard" className="btn btn-primary">대시보드로 이동</Link>
                </div>
            </div>
        );
    }

    const cumulativeStateMatchesAttempt = cumulativeAttemptId === attempt.id;

    // F2: when the exam payload can't be loaded, analytics is null. Fall back to
    // the score stored on the attempt so the header percent matches the score
    // line below instead of contradicting it with a hard 0%.
    const answerQuestionResults = analytics?.questionResults ?? [];
    const answerGradingSource: AttemptGradingSource = analytics?.gradingSource
        ?? "incomplete_or_invalid";
    const answerCounts = analytics?.counts ?? answerQuestionResults.reduce((acc, result) => {
        if (result.status === "correct") acc.correctCount += 1;
        if (result.status === "wrong") acc.incorrectCount += 1;
        if (result.status === "unanswered") acc.unansweredCount += 1;
        if (result.status === "ungraded") acc.ungradedCount += 1;
        return acc;
    }, { correctCount: 0, incorrectCount: 0, unansweredCount: 0, ungradedCount: 0 });
    const awayCount = analytics?.behavior.focusLossCount
        ?? attempt.tabFociLostCount
        ?? attempt.focusLossEvents?.at(-1)?.count
        ?? 0;
    const setSubQuestionReviewed = async (questionId: number, subQuestionId: string, reviewed: boolean) => {
        const currentAnswer = attempt.subQuestionAnswers?.[questionId]?.[subQuestionId];
        if (!currentAnswer) return;
        const targetAttemptId = attempt.id;
        if (activeAttemptIdRef.current !== targetAttemptId) return;
        const key = `${questionId}:${subQuestionId}`;
        setSavingSubQuestionKey(key);
        try {
            const result = await setTeacherAttemptSubquestionReview(
                attempt,
                questionId,
                subQuestionId,
                reviewed ? "reviewed" : "needs_review",
            );
            if (activeAttemptIdRef.current !== targetAttemptId) return;
            if ((!result.localSaved && !result.remoteSaved) || !result.attempt) {
                throw new Error(result.remoteError || '심화 응답 검토 상태를 저장하지 못했습니다.');
            }
            setAttempt(result.attempt);
            if ("cacheWarning" in result && typeof result.cacheWarning === "string" && result.cacheWarning) {
                toast.info('서버 저장됨 · 캐시 새로고침 필요', result.cacheWarning);
            } else if (!result.remoteSaved) {
                toast.info('로컬 저장됨', '개발 모드에서 이 기기에 검토 상태를 저장했습니다.');
            }
        } catch {
            if (activeAttemptIdRef.current === targetAttemptId) {
                toast.error('검토 상태 저장 실패', '네트워크 상태를 확인하고 다시 시도해 주세요.');
            }
        } finally {
            if (activeAttemptIdRef.current === targetAttemptId) setSavingSubQuestionKey(null);
        }
    };
    const handleAnswerQuestion = async (questionId: number) => {
        const body = (answerDrafts[questionId] || "").trim();
        if (!body) return;
        const targetAttemptId = attempt.id;
        if (activeAttemptIdRef.current !== targetAttemptId) return;
        setSavingAnswerFor(questionId);
        try {
            const result = await answerTeacherAttemptQuestion(
                attempt,
                questionId,
                body,
            );
            if (activeAttemptIdRef.current !== targetAttemptId) return;
            if ((!result.localSaved && !result.remoteSaved) || !result.attempt) {
                throw new Error(result.remoteError || "attempt save failed");
            }
            setAttempt(result.attempt);
            setAnswerDrafts(prev => ({ ...prev, [questionId]: "" }));
            if ("cacheWarning" in result && typeof result.cacheWarning === "string" && result.cacheWarning) {
                toast.info("서버 답변 저장됨 · 캐시 새로고침 필요", result.cacheWarning);
            } else if (result.remoteSaved) {
                toast.success("답변 전송됨", "학생 리뷰 화면에서 답변을 볼 수 있습니다.");
            } else {
                toast.info("답변 저장됨", "서버 동기화는 다음 접속 때 재시도됩니다.");
            }
        } catch {
            if (activeAttemptIdRef.current === targetAttemptId) {
                toast.error("답변 저장 실패", "브라우저 저장소를 확인한 뒤 다시 시도해주세요.");
            }
        } finally {
            if (activeAttemptIdRef.current === targetAttemptId) setSavingAnswerFor(null);
        }
    };
    const handleDownloadPrintPdf = async () => {
        if (!handwritingArchiveEnabled || !attempt || !pdfFile || !drawings || !hasDrawings(drawings) || printPdfBusy
            || handwritingReadyAttemptIdRef.current !== attempt.id) return;
        const selectedId = attempt.id;
        setPrintPdfBusy(true);
        try {
            const { buildAnnotatedPdfBlob } = await import("@/lib/annotatedPdfExport");
            // Only the selected student's stored strokes are used; no teacher markup or other result.
            const blob = await buildAnnotatedPdfBlob(pdfFile, drawings);
            if (activeAttemptIdRef.current !== selectedId || handwritingReadyAttemptIdRef.current !== selectedId) return;
            const safePart = (value: string, fallback: string) => value.replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 48) || fallback;
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = safePart(attempt.studentName, "student") + "_" + safePart(attempt.examTitle, "exam") + "_handwriting-print.pdf";
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
        } catch {
            if (activeAttemptIdRef.current === selectedId) toast.error("인쇄용 PDF를 만들지 못했습니다", "문제지와 필기를 불러온 뒤 다시 시도해주세요.");
        } finally {
            if (activeAttemptIdRef.current === selectedId) setPrintPdfBusy(false);
        }
    };

    const handleDownloadHandwriting = () => {
        if (!drawings) return;
        const payload = {
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            attemptId: attempt.id,
            examId: attempt.examId,
            examTitle: attempt.examTitle,
            studentName: attempt.studentName,
            finishedAt: attempt.finishedAt,
            handwriting: attempt.handwriting,
            questionDrawings: attempt.questionDrawings || [],
            drawings,
        };
        const safeTitle = attempt.examTitle.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 48) || "exam";
        const safeStudent = attempt.studentName.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 32) || "student";
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${safeTitle}_${safeStudent}_handwriting.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    return (
        <div className="layout-main teacher-attempt-page" style={{ minHeight: '100vh', background: 'var(--background)' }}>
            <header className={`header teacher-attempt-print-hide ${styles.screenOnly}`}>
                <div className="container header-content">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0 }}>
                        <button
                            type="button"
                            onClick={() => router.back()}
                            aria-label="이전 화면으로"
                            title="이전 화면으로"
                            style={{ border: 'none', background: 'none', fontSize: '1.2rem', cursor: 'pointer' }}
                        >
                            ←
                        </button>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{attempt.examTitle}</div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{attempt.studentName} · {formatKoreanDateTime(attempt.finishedAt)}</div>
                        </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <Link href={`/teacher/exam/${attempt.examId}`} className="btn btn-secondary" style={{ fontSize: '0.85rem' }}>
                            시험 결과로
                        </Link>
                        <ThemeToggle size="small" />
                    </div>
                </div>
            </header>

            <main className="container teacher-attempt-main" style={{ padding: '1.5rem 1rem 2.5rem' }}>
                <div className={styles.shell}>
                    <StudentResultHeader
                        attempt={attempt}
                        examTitle={exam?.title}
                        series={attemptSeries}
                        activeView={activeView}
                    />
                    {awayCount > 0 && (
                        <div className={styles.screenOnly}>
                            <span
                                className="away-severity-badge"
                                data-away-severity={awaySeverity(awayCount)}
                            >
                                화면 이탈 {awayCount}회
                            </span>
                        </div>
                    )}
                    <StudentResultTabs attemptId={attempt.id} activeView={activeView} requestedQuestionNumber={requestedQuestionNumber} />
                    {feedbackLoadFailed && (activeView === "report" || activeView === "handwriting") &&
                        <div className={styles.screenOnly} role="alert">
                            기존 피드백을 불러오지 못했습니다. 로그인과 연결 상태를 확인한 뒤 다시 시도하세요.{" "}
                            <button type="button" className="btn btn-secondary"
                                onClick={() => setDetailLoadRequest(n => n + 1)}>피드백 다시 불러오기</button>
                        </div>}
                    <section
                        id={`student-result-panel-${activeView}`}
                        role="tabpanel"
                        aria-labelledby={`student-result-tab-${activeView}`}
                        className={styles.panel}
                    >
                        {activeView === "answers" ? (
                            <AnswersPanel
                                attempt={attempt}
                                exam={exam ?? undefined}
                                gradingSource={answerGradingSource}
                                questionResults={answerQuestionResults}
                                trackingEnabled={trackingEnabled}
                                requestedQuestionNumber={requestedQuestionNumber}
                                questionResultsLoading={!!exam && !analyticsBuilders}
                                counts={answerCounts}
                                score={analytics?.score}
                                subQuestionFilter={subQuestionFilter}
                                onSubQuestionFilterChange={setSubQuestionFilter}
                                onReviewSubQuestion={setSubQuestionReviewed}
                                savingSubQuestionKey={savingSubQuestionKey}
                                answerDrafts={answerDrafts}
                                onAnswerDraftChange={(questionId, value) => setAnswerDrafts(prev => ({ ...prev, [questionId]: value }))}
                                onAnswerStudentQuestion={handleAnswerQuestion}
                                savingQuestionId={savingAnswerFor}
                            />
                        ) : activeView === "analytics" ? (
                            <AnalyticsPanel
                                isDemo={demoAttemptId === attempt.id}
                                attempt={attempt}
                                exam={exam ?? undefined}
                                data={analytics ? {
                                    wrongResults: analytics.wrongResults,
                                    weaknessGroups: analytics.weaknessGroups,
                                    recommendations: analytics.recommendations,
                                    retakeQuestionIds: analytics.retakeQuestionIds,
                                    behavior: analytics.behavior,
                                } : null}
                            />
                        ) : activeView === "handwriting" ? (
                            <HandwritingPanel
                                isDemo={demoAttemptId === attempt.id}
                                attempt={attempt}
                                handwritingArchiveEnabled={handwritingArchiveEnabled}
                                feedbackMarkupEnabled={feedbackMarkupEnabled}
                                handwritingStatus={handwritingStatus}
                                pdfFile={pdfFile}
                                gradeMarks={buildPdfGradeMarks(answerQuestionResults)}
                                replayResults={trackingEnabled ? answerQuestionResults : undefined}
                                requestedQuestionNumber={requestedQuestionNumber}
                                drawings={drawings}
                                teacherMarkupDrawings={teacherMarkupDrawings}
                                feedbackViewMode={feedbackViewMode}
                                onFeedbackViewModeChange={setFeedbackViewMode}
                                onTeacherMarkupChange={handleTeacherMarkupChange}
                                feedback={feedback}
                                feedbackSummary={feedbackSummary}
                                onFeedbackSummaryChange={text => { setEditedFeedback(true); setFeedbackSummary(text); }}
                                feedbackPolicy={feedbackPolicy}
                                onFeedbackPolicyChange={updateFeedbackPolicy}
                                feedbackNotice={pendingNotes.length
                                    ? `리포트에서 ${pendingNotes[0].questionNumber}번 ${pendingNotes[0].stepId}단계 메모를 반영하거나 편집을 취소하세요.`
                                    : feedbackNotice}
                                feedbackSaving={feedbackSaving}
                                saveBlocked={!!pendingNotes.length}
                                onSaveFeedback={saveFeedback}
                                onDownloadHandwriting={handleDownloadHandwriting}
                                onDownloadPrintPdf={handleDownloadPrintPdf}
                                printPdfBusy={printPdfBusy}
                                onRetry={() => void loadHandwritingResources()}
                            />
                        ) : activeView === "report" ? (
                            <>
                                {trackingEnabled && !exam && analyticsBuilders && <div className={styles.screenOnly} role="status">
                                    {trackingMisses ? "시험 정보를 불러오지 못해 제출 때 저장된 문항으로 풀이를 표시합니다."
                                        : "시험 정보와 저장된 문항을 확인할 수 없어 풀이 추적을 표시하지 못했습니다."}{" "}
                                    <button type="button" className="btn btn-secondary" disabled={unsaved || feedbackSaving}
                                        onClick={() => setDetailLoadRequest(n => n + 1)}>시험 정보 다시 불러오기</button>
                                </div>}
                                {trackingMisses && <SolutionTracking
                                    key={attempt.id + ":" + requestedQuestionNumber}
                                    attempt={attempt}
                                    misses={trackingMisses}
                                    peers={peerAttempts}
                                    loadSitting={loadSitting}
                                    loadArchive={loadAttemptDrawings}
                                    controls={feedback && feedback.attemptId === attempt.id && feedback.status !== "archived"
                                        && !attempt.guestId && !attempt.studentId?.startsWith("guest:") ? {
                                        currentFeedback: feedback,
                                        pending: pendingNotes,
                                        edit: (location, text) => {
                                            if (activeAttemptIdRef.current !== attempt.id || feedbackSaving || feedback.status !== "draft") return;
                                            setPendingNotes(previous => editInkNote(previous, location, text));
                                            setFeedbackNotice("");
                                        },
                                        comments: feedback.questionComments,
                                        readOnly: demoAttemptId === attempt.id || feedback.status !== "draft",
                                        busy: feedbackSaving,
                                        notice: feedbackNotice,
                                        save: saveFeedback,
                                        update: (questionId, comment) => {
                                            if (feedbackSaving || feedback.status !== "draft" || activeAttemptIdRef.current !== attempt.id) return;
                                            setEditedFeedback(true);
                                            setFeedback(previous => previous && previous.attemptId === attempt.id ? {
                                                ...previous, questionComments: updateInkComments(previous.questionComments, questionId, comment),
                                            } : previous);
                                            setFeedbackNotice("피드백에 반영했습니다. 저장하거나 학생에게 반환해 주세요.");
                                        },
                                    } : undefined}
                                    history={trackingHistory}
                                    historyStatus={cumulativeStateMatchesAttempt ? cumulativeStatus : "idle"}
                                    requested={requestedQuestionNumber}
                                />}
                                <ReportPanel
                                    sampleEnabled={trackingEnabled && demoAttemptId === attempt.id}
                                    attempt={attempt}
                                    exam={exam ?? undefined}
                                    analytics={analytics ? {
                                        score: analytics.score,
                                        counts: analytics.counts,
                                        wrongResults: analytics.wrongResults,
                                        weaknessGroups: analytics.weaknessGroups,
                                    } : null}
                                    selectedAttemptLabel={selectedAttemptLabel}
                                    feedbackSummary={feedbackSummary}
                                    retakeScoreDelta={retakeScoreDelta}
                                    cumulativeInsight={cumulativeStateMatchesAttempt ? cumulativeInsight : null}
                                    growthReportState={growthReportState}
                                    studentGrowthReportsEnabled={studentGrowthReportsEnabled}
                                    pdfExportEnabled={pdfExportEnabled}
                                    onRetryCumulative={retryCumulativeLoad}
                                />
                            </>
                        ) : null}
                    </section>
                </div>
            </main>
        </div>
    );
}
