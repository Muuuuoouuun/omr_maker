import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Locator, type Page, type Request, type Route } from "@playwright/test";
import { buildLanguageFixtures } from "../scripts/ink-diagnosis-fixtures/languages.mjs";
import { writeNote } from "../src/lib/inkDiagnosis/sample/languagePen.mjs";
import { A4, createWriter } from "../src/lib/inkDiagnosis/sample/pen.mjs";
import { buildCanonicalQuestionResultEvidence } from "../src/lib/canonicalQuestionResultManifest";
import { createAttemptFeedbackDraft, studentVisibleAttemptFeedback } from "../src/lib/feedbackPersistence";
import type { InkPreview, InkReview } from "../src/lib/inkDiagnosis/contract";
import { inkEvidenceId } from "../src/lib/inkDiagnosis/evidenceId";
import { inkComment, linkInkComment, priorAnchorStep } from "../src/lib/inkDiagnosis/feedback";
import { extractInkEvidence } from "../src/lib/inkDiagnosis/geometry";
import { MOCKUP_TEACHER_ID } from "../src/lib/mockupAccount";
import { attemptToSupabaseRow, examToSupabaseRow } from "../src/lib/omrPersistence";
import { buildQuestionResults } from "../src/lib/questionResultBuilder";
import type { RosterSnapshot } from "../src/lib/rosterPersistence";
import { loadStudentAttemptWithGateway, type StudentAttemptReadGatewayClient } from "../src/lib/studentAttemptReadGateway";
import { resolveOwnedStudentHandwritingRef } from "../src/lib/studentAttemptHandwritingRead.server";
import {
    createSignedStudentSessionCookie, parseSignedStudentSessionCookie, STUDENT_SERVER_SESSION_COOKIE,
} from "../src/lib/studentServerSession";
import { mintTeacherToken } from "../src/lib/teacherAuth";
import { createSignedTeacherSessionCookie, parseSignedTeacherSessionCookie, TEACHER_SERVER_SESSION_COOKIE } from "../src/lib/teacherServerSession";
import {
    createTeacherSession, LEGACY_TEACHER_TOKEN_KEY, TEACHER_SESSION_KEY, type TeacherSessionIdentity,
} from "../src/lib/teacherSession";
import type { Attempt, AttemptFeedback, Exam } from "../src/types/omr";
import { loginAsShowcaseTeacher } from "./helpers";

test.describe.configure({ timeout: 90_000 });
test.skip(!!process.env.PLAYWRIGHT_BASE_URL || process.env.OMR_ISOLATED_E2E !== "1", "Local signed fixtures only");

const academy: TeacherSessionIdentity = {
    teacherId: "ink-academy", displayName: "Ink Academy", email: "ink-academy@example.com",
    organizationId: "teacher_inkacademy", memberRole: "admin",
    sessionAuthority: "bootstrap", accountSessionGeneration: 1,
};
const free: TeacherSessionIdentity = {
    ...academy, teacherId: "admin", displayName: "E2E Admin", email: "admin@example.com",
    organizationId: "default", organizationName: "E2E Workspace",
};
const pro: TeacherSessionIdentity = {
    ...academy, teacherId: "ink-reviewer", displayName: "Ink Reviewer", email: "ink-reviewer@example.com",
    organizationId: "teacher_inkreview",
};
const student = {
    studentId: "reading-student", name: "독서 연습생", groupId: "reading-class", groupName: "독서반",
};
const originalId = "reading-original";
const retakeId = "reading-retake";
const earlierId = "reading-august-attempt";
const earlierTitle = "8월 국어 독서 점검";
const note = "꽃가루가 이동할 수 있다면, 발견된 곳에 반드시 숲이 있었다고 말할 수 있을까요?";

function storedWork(identity: TeacherSessionIdentity, identityType: "registered" | "temporary") {
    const fixtures = buildLanguageFixtures(741);
    const item = fixtures.find(candidate => candidate.id === "korean-01");
    const other = fixtures.find(candidate => candidate.id === "korean-04");
    const earlier = fixtures.find(candidate => candidate.id === "korean-02");
    if (!item?.selectedAnswer || !other?.selectedAnswer || !earlier?.selectedAnswer) throw new Error("Missing reading responses");
    const exam: Exam = {
        id: "reading-exam", title: "국어 독서 연습", organizationId: identity.organizationId,
        createdByUserId: identity.teacherId, createdAt: "2026-08-30T00:00:00.000Z",
        accessConfig: { type: "public" },
        questions: [item, other].map((example, index) => ({
            id: index + 1, number: index + 1, answer: example.correctAnswer, choices: 5, score: 10, label: "독서",
            tags: { subject: "국어", unit: "독서", concept: index === 0 ? "근거 추론" : "사건 순서" },
            pdfRegion: { ...example.region, page: index + 1 },
        })),
    };
    const previousExam: Exam = {
        ...exam, id: "reading-august", title: earlierTitle, createdAt: "2026-08-23T00:00:00.000Z",
        questions: [{ ...exam.questions[0], id: 7, number: 7, answer: earlier.correctAnswer, pdfRegion: earlier.region }],
    };
    const writer = createWriter(item.id + "-retake", 902);
    ["꽃가루 많음", "바람 → 이동", "(4)"].forEach((line, index) =>
        writeNote(writer, line, item.region.x * A4[0] + 30 + index * 7, item.region.y * A4[1] + 169 + index * 44, 0.98));

    // Each response has its own page. The retake is scoped to the first question.
    function sitting(id: string, paper: Exam, start: number, responses: { answer: number; strokes: string[] }[]): Attempt {
        const second = id === retakeId;
        const duration = second ? 61 : 90;
        const startedAt = new Date(start).toISOString();
        const pageCount = responses.length;
        const questionDrawings = responses.map(({ strokes }, index) => ({
            questionId: paper.questions[index].id, questionNumber: paper.questions[index].number,
            page: index + 1, strokeCount: strokes.length,
        }));
        const strokeCount = questionDrawings.reduce((n, drawing) => n + drawing.strokeCount, 0);
        const drawings = Object.fromEntries(responses.map(({ strokes }, index) => {
            const offset = start + index * duration * 1000 + 4_000 - JSON.parse(strokes[0]).completedAt;
            return [index + 1, strokes.map(path => {
                const stroke = JSON.parse(path);
                return JSON.stringify({ ...stroke, completedAt: stroke.completedAt + offset });
            })];
        }));
        const attempt: Attempt = {
            id, examId: paper.id, examTitle: paper.title, organizationId: paper.organizationId,
            studentName: student.name, studentId: student.studentId, studentProfileId: student.studentId,
            classId: student.groupId, groupId: student.groupId, groupName: student.groupName, identityType,
            status: "completed", startedAt, finishedAt: new Date(start + pageCount * duration * 1000).toISOString(),
            score: responses.filter(({ answer }, index) => answer === paper.questions[index].answer).length * 10,
            totalScore: pageCount * 10,
            answers: Object.fromEntries(responses.map(({ answer }, index) => [paper.questions[index].id, answer])),
            questionTimings: questionDrawings.map(({ questionId, questionNumber }) => ({
                questionId, questionNumber, totalTimeSec: duration, visitCount: 1, revisitCount: 0, answerChangeCount: 0,
            })),
            drawings, handwritingArchived: true, handwritingPlan: "academy", drawingPageCount: pageCount,
            drawingStrokeCount: strokeCount, questionDrawings,
            handwriting: {
                schemaVersion: 1, status: "saved", plan: "academy",
                questions: Object.fromEntries(questionDrawings.map(row => [row.questionId, row])),
                summary: { pageCount, strokeCount, questionCount: pageCount },
            },
            retake: second ? { sourceAttemptId: originalId, mode: "wrong", questionIds: [1], createdAt: startedAt } : undefined,
        };
        // The comparison verifies stored submission evidence before exposing either crop.
        const questionResults = buildQuestionResults(paper, attempt);
        return { ...attempt, questionResults, ...buildCanonicalQuestionResultEvidence(attempt, questionResults) };
    }
    // Cumulative reports require local exam, attempt and roster snapshots.
    const roster: RosterSnapshot = {
        students: [{
            id: student.studentId, name: student.name, group: student.groupName, email: "reading@example.com",
            avatar: "#4f46e5", avgScore: 0, examsTaken: 2, lastActive: "기록 없음", trend: "flat", status: "active",
        }],
        groups: [{ id: student.groupId, name: student.groupName, count: 1, avgScore: 0, color: "#4f46e5" }],
        invites: [],
    };
    return { exams: [exam, previousExam], roster, attempts: [
        sitting(originalId, exam, Date.UTC(2026, 8, 1, 1), [
            { answer: item.selectedAnswer, strokes: item.drawings[1] },
            // The registered learner's wrong-only retake must cover every source miss.
            { answer: identityType === "registered" ? other.correctAnswer : other.selectedAnswer, strokes: other.drawings[1] },
        ]),
        sitting(retakeId, exam, Date.UTC(2026, 8, 2, 1), [{ answer: item.correctAnswer, strokes: writer.paths }]),
        sitting(earlierId, previousExam, Date.UTC(2026, 7, 25, 1), [
            { answer: earlier.selectedAnswer, strokes: earlier.drawings[1] },
        ]),
    ] };
}

async function openReport(
    page: Page, baseURL: string | undefined, identity: TeacherSessionIdentity, identityType: "registered" | "temporary" = "registered",
) {
    if (!baseURL || new URL(baseURL).hostname !== "localhost") throw new Error("Local E2E server required");
    const token = mintTeacherToken();
    const signed = createSignedTeacherSessionCookie(token, identity);
    if (!signed) throw new Error("Failed to sign local teacher session");
    await page.context().addCookies([{
        name: TEACHER_SERVER_SESSION_COOKIE, value: signed, url: new URL(baseURL).origin,
        httpOnly: true, sameSite: "Lax", secure: false,
    }]);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(({ exams, roster, attempts, session, sessionKey, tokenKey }) => {
        sessionStorage.setItem(sessionKey, JSON.stringify(session));
        sessionStorage.setItem(tokenKey, session.token);
        for (const exam of exams) localStorage.setItem("omr_exam_" + exam.id, JSON.stringify(exam));
        localStorage.setItem("omr_groups", JSON.stringify(roster.groups));
        localStorage.setItem("omr_students", JSON.stringify(roster.students));
        localStorage.setItem("omr_attempts", JSON.stringify(attempts));
    }, {
        ...storedWork(identity, identityType), session: createTeacherSession(token, Date.now(), identity),
        sessionKey: TEACHER_SESSION_KEY, tokenKey: LEGACY_TEACHER_TOKEN_KEY,
    });
    await page.goto("/teacher/attempt/" + originalId + "?view=report", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("region", { name: "응시 요약" })).toContainText(student.name, { timeout: 35_000 });
    await expect(page.getByRole("region", { name: "점수와 답안 현황" })).toContainText("미응답");
    return page.getByRole("region", { name: "문항별 필기 분석" });
}

// The report loads the plan and history through separate actions. Let these
// finish before switching sittings or closing a paid workspace's browser.
async function waitForReportHistory(page: Page) {
    const growth = page.getByRole("region", { name: "개인 성장", exact: true });
    await expect(growth).toBeVisible({ timeout: 15_000 });
    await expect(growth).not.toContainText(/개인 성장 데이터를 (준비|불러오는)/, { timeout: 15_000 });
}

async function expectNoHorizontalOverflow(panel: Locator) {
    await expect.poll(() => panel.evaluate(element => {
        const root = document.documentElement;
        const bounds = element.getBoundingClientRect();
        return Math.max(root.scrollWidth - root.clientWidth, element.scrollWidth - element.clientWidth,
            bounds.right - root.clientWidth, -bounds.left);
    })).toBeLessThanOrEqual(1);
}

async function capture(panel: Locator, name: string) {
    if (process.env.PLAYWRIGHT_SCREENSHOTS !== "1") return;
    await panel.screenshot({ path: test.info().outputPath(name + ".png"), animations: "disabled", scale: "css" });
}

function nextAction(request: Request, worker: string) {
    const id = request.headers()["next-action"];
    if (!id) return;
    // Next compiles these dynamic workers lazily. Brackets in the route are
    // literal manifest keys, not property paths.
    const manifest = JSON.parse(readFileSync(".next-e2e/dev/server/server-reference-manifest.json", "utf8"));
    const action = manifest.node[id];
    if (action?.workers?.[worker]) return action.exportedName as string;
}

async function sessionCookie(request: Request, name: string) {
    const header = await request.headerValue("cookie");
    if (header) return header.split(/;\s*/).find(pair => pair.startsWith(name + "="))?.slice(name.length + 1);
    // WebKit intercepts requests before its network process attaches cookies.
    // Read the exact URL's HttpOnly cookie from this isolated context instead.
    const frame = request.frame();
    if (new URL(request.url()).origin !== new URL(frame.url()).origin
        || frame.page().context().browser()?.browserType().name() !== "webkit") return;
    const cookies = await frame.page().context().cookies(request.url());
    return cookies.find(cookie => cookie.httpOnly && cookie.name === name)?.value;
}

function actionResponse(route: Route, value: unknown) {
    return route.fulfill({
        contentType: "text/x-component", body: '0:{"a":"$@1","f":"","b":"development"}\n1:' + JSON.stringify(value) + "\n",
    });
}

async function expectStudentReview(browser: Browser, teacher: Page, status: "draft" | "returned") {
    // Copy the local work without carrying over the teacher's cookies or session storage.
    const { origins } = await teacher.context().storageState();
    const page = await browser.newPage({ storageState: { cookies: [], origins }, viewport: { width: 320, height: 568 } });
    try {
        await page.addInitScript(student => {
            const session = JSON.stringify({
                ...student, loginId: student.studentId, isGuest: false, identityType: "temporary", createdAt: new Date().toISOString(),
            });
            sessionStorage.setItem("omr_student_session", session);
            localStorage.setItem("omr_student_session_backup", session);
        }, student);
        const url = new URL("/student/review/" + originalId, teacher.url());
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("heading", { name: "문항 상세" })).toBeVisible({ timeout: 20_000 });
        const open = page.getByRole("button", { name: "선생님이 짚은 필기 보기" });
        const comment = page.getByText(note, { exact: true });
        if (status === "draft") {
            await expect(page.getByRole("region", { name: "교사 피드백" })).toHaveCount(0);
            await expect(comment).toHaveCount(0);
            await expect(open).toHaveCount(0);
            return;
        }
        await expect(comment).toBeVisible();
        await expect(page.getByRole("region", { name: "교사 피드백" })).not.toContainText("지문의 어떤 문장");
        await open.click();
        await expect(page.getByRole("button", { name: "필기 닫기" })).toHaveAttribute("aria-expanded", "true");
        const returned = page.getByRole("region", { name: "필기 자세히 보기" });
        await expect(returned.getByRole("radio", { name: "2단계 · 확인 지점" })).toBeChecked({ timeout: 15_000 });
        await expectNoHorizontalOverflow(returned);
        await capture(page.getByRole("region", { name: "교사 피드백" }), "student-returned-320");
    } finally {
        await page.close();
    }
}

// Keep the real student projection, scope checks, grading and retake recovery. Only
// the database, signed file transport and Next action responses are local fixtures.
function reviewGateway(exam: Exam, attempts: Attempt[]): StudentAttemptReadGatewayClient {
    const submissions = attempts.map(item => ({
        ...attemptToSupabaseRow(item), exam_title: item.examTitle, answers: item.answers,
        question_results: item.questionResults, question_timings: item.questionTimings, retake: item.retake,
    }));
    return {
        from: table => ({
            select() {
                let rows: Record<string, unknown>[] = table === "omr_exams" ? [{ ...examToSupabaseRow(exam) }] : submissions;
                const query = {
                    eq(column: string, value: string) {
                        rows = rows.filter(row => row[column] === value);
                        return query;
                    },
                    gt() { throw new Error("Unexpected student history scan"); },
                    order() { throw new Error("Unexpected student history scan"); },
                    async maybeSingle() { return { data: rows[0] || null, error: null }; },
                    async limit(count: number) { return { data: rows.slice(0, count), error: null }; },
                };
                return query;
            },
        }),
    };
}

const retakeNote = "이번에는 꽃가루가 바람을 타고 이동한다는 근거를 잘 찾았어요.";
const privateNote = "교사용 비공개 지도 메모";

async function openStudentRetake(page: Page, baseURL: string | undefined, paired = false) {
    if (!baseURL || new URL(baseURL).hostname !== "localhost") throw new Error("Local E2E server required");
    const { exams: [exam], attempts } = storedWork(academy, "registered");
    const organizationId = academy.organizationId;
    const [first, current] = attempts.slice(0, 2).map(attempt => ({
        ...attempt, drawingsRef: {
            store: "remote" as const, kind: "attempt_handwriting" as const, key: "archive-" + attempt.id,
            attemptId: attempt.id, organizationId, mimeType: "application/json",
            size: Buffer.byteLength(JSON.stringify(attempt.drawings)), updatedAt: attempt.finishedAt,
        },
    }));
    const client = reviewGateway(exam, [first, current]);
    const row = current.questionResults![0];
    const currentMark = inkComment(row, extractInkEvidence(current.drawings!, row.pdfRegion!), 2, retakeNote);
    const earlier = extractInkEvidence(first.drawings!, first.questionResults![0].pdfRegion!);
    const comment = paired && currentMark ? linkInkComment(currentMark, first.id, earlier, 3) : currentMark;
    if (!comment) throw new Error("Missing retake ink anchor");
    const feedback = {
        ...createAttemptFeedbackDraft(current), status: "returned" as const, returnedAt: new Date().toISOString(),
        questionComments: [comment, { ...comment, visibility: "teacher_only" as const, id: "private", body: privateNote }],
    };
    const env = { STUDENT_SESSION_SECRET: "omr-maker-e2e-student-session-secret-2026" };
    const signed = createSignedStudentSessionCookie({
        ...student, kind: "student", accountId: "student_credential_" + "a".repeat(32), organizationId,
        identityType: "registered", credentialGeneration: 1,
    }, env);
    if (!signed) throw new Error("Failed to sign local student session");
    await page.context().addCookies([{
        name: STUDENT_SERVER_SESSION_COOKIE, value: signed, url: baseURL, httpOnly: true, sameSite: "Lax",
    }]);
    await page.addInitScript(session => {
        sessionStorage.setItem("omr_student_session", JSON.stringify(session));
        localStorage.setItem("omr_student_session_backup", JSON.stringify(session));
    }, {
        ...student, loginId: student.studentId, workspaceId: organizationId, identityType: "registered",
        isGuest: false, createdAt: new Date().toISOString(),
    });
    const reads: string[] = [];
    let originalInk = first.drawings!;
    function replacePriorStroke() {
        // Keep the same owner, question and step numbers. Only the ink changes.
        const paths = [...originalInk[earlier.region.page]];
        const index = earlier.steps[2].lastStroke - 1;
        const stroke = JSON.parse(paths[index]);
        for (const point of stroke.points) point.x += 0.004;
        paths[index] = JSON.stringify(stroke);
        originalInk = { ...originalInk, [earlier.region.page]: paths };
    }
    await page.route("**/ink-archive/*", async route => {
        const attempt = [first, current].find(item => route.request().url() === new URL("/ink-archive/" + item.id, baseURL).href);
        if (!attempt || await route.request().headerValue("cookie")) throw new Error("Expected a scoped, credential-free download");
        reads.push("download:" + attempt.id);
        await route.fulfill({ json: attempt === first ? originalInk : attempt.drawings });
    });
    await page.route("**/student/review/**", async route => {
        const request = route.request();
        const action = nextAction(request, "app/student/review/[attemptId]/page");
        if (!action) return route.continue();
        const cookie = await sessionCookie(request, STUDENT_SERVER_SESSION_COOKIE);
        const owner = parseSignedStudentSessionCookie(cookie, env);
        if (!owner || owner.studentId !== student.studentId || owner.organizationId !== organizationId) {
            throw new Error("Missing signed owner for student review");
        }
        const respond = (value: unknown) => actionResponse(route, value);
        const [key] = request.postDataJSON();
        const attempt = [first, current].find(item => item.id === key);
        switch (action) {
            case "loadStudentCanonicalAttempt": {
                reads.push("review:" + key);
                const projection = await loadStudentAttemptWithGateway(client, key, owner, async () => true);
                expect(projection).toMatchObject({ status: "loaded", detail: {
                    handwritingRef: { attemptId: key }, trustedReview: { gradingSource: "canonical_submission" },
                    recovery: key === retakeId ? { retake: { recoveredCount: 1 } } : { source: { recoveredQuestionIds: [1] } },
                } });
                return respond(projection);
            }
            case "loadMyAttemptHandwriting":
                if (!attempt || !resolveOwnedStudentHandwritingRef(attempt, owner)) throw new Error("Unowned handwriting");
                reads.push("archive:" + key);
                return respond({ status: "ok", signedUrl: new URL("/ink-archive/" + key, baseURL).href });
            case "loadStudentCanonicalFeedback":
            case "markStudentCanonicalFeedbackOpened": {
                const opened = action === "markStudentCanonicalFeedbackOpened";
                expect(key).toBe(opened ? feedback.id : current.id);
                return respond({ status: opened ? "opened" : "loaded", item: {
                    feedback: studentVisibleAttemptFeedback(feedback, owner.studentId),
                } });
            }
            default: return route.continue();
        }
    });
    await page.goto("/student/review/" + retakeId, { waitUntil: "domcontentloaded" });
    const panel = page.getByRole("region", { name: "교사 피드백" });
    await expect(panel.getByText(retakeNote, { exact: true })).toBeVisible({ timeout: 20_000 });
    await panel.getByRole("button", { name: "선생님이 짚은 필기 보기" }).click({ timeout: 10_000 });
    const prior = panel.getByRole("region", { name: "본시험", exact: true });
    const latest = panel.getByRole("region", { name: "이번 재시험" });
    const marked = latest.getByRole("radio", { name: "2단계 · 확인 지점" });
    const compare = panel.getByRole("button", { name: "본시험 필기와 비교" });
    await expect(marked).toBeChecked({ timeout: 15_000 });
    await expect(compare).toHaveAttribute("aria-expanded", "false");
    await expect(prior).toHaveCount(0);
    expect(reads).toContain("download:" + retakeId);
    expect(reads.filter(read => read.endsWith(originalId))).toEqual([]);
    return { feedback: panel, prior, current: latest, marked, compare, reads, replacePriorStroke };
}

test("Student compares returned retake ink with their own original only on demand", async ({ page, baseURL }) => {
    const { feedback, prior, current, marked, compare, reads } = await openStudentRetake(page, baseURL);
    for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
        const start = reads.length;
        await compare.click();
        await expect(prior).toContainText("제출 2번");
        await expect(prior).toContainText("오답");
        await expect(current).toContainText("제출 4번");
        await expect(current).toContainText("정답");
        expect(reads.slice(start)).toEqual(["review:", "archive:", "download:"].map(prefix => prefix + originalId));
        await expect(page.getByText(privateNote, { exact: true })).toHaveCount(0);
        await expect(page.getByText(note, { exact: true })).toHaveCount(0);
        await expectNoHorizontalOverflow(feedback);
        await capture(feedback, "student-compare-" + width);
        const expand = feedback.getByRole("button", { name: "단계별로 펼쳐 보기" });
        if (await expand.isVisible()) {
            await expect(current.getByRole("img", { name: /2단계 확인 지점/ })).toBeVisible();
            await expect(prior.getByRole("img", { name: /확인 지점/ })).toHaveCount(0);
            await expand.click();
        }
        const third = prior.getByRole("radio", { name: "3단계" });
        await third.click();
        await expect(marked).toBeChecked();
        await current.getByRole("radio", { name: "1단계" }).click();
        await expect(third).toBeChecked();
        await expect(prior.getByRole("radio", { name: /확인 지점/ })).toHaveCount(0);
        await expectNoHorizontalOverflow(feedback);
        await capture(feedback, "student-compare-steps-" + width);
        await marked.click();
        await feedback.getByRole("button", { name: "비교 닫기" }).click();
        await expect(prior).toHaveCount(0);
        await expect(marked).toBeChecked();
    }
});

test("Student sees the two teacher-selected steps and no stale original marker after an archive change", async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { feedback, prior, current, marked, compare, replacePriorStroke } = await openStudentRetake(page, baseURL, true);
    const expand = feedback.getByRole("button", { name: "단계별로 펼쳐 보기" });
    await compare.click();
    await expect(feedback).toContainText("본시험 3단계와 이번 재시험 2단계");
    await expect(prior.getByRole("img", { name: /3단계 확인 지점/ })).toBeVisible();
    await expect(current.getByRole("img", { name: /2단계 확인 지점/ })).toBeVisible();
    await expectNoHorizontalOverflow(feedback);
    await capture(feedback, "student-linked-320");
    await expand.click();
    await expect(prior.getByRole("radio", { name: "3단계 · 확인 지점" })).toBeChecked();
    await expect(marked).toBeChecked();
    await feedback.getByRole("button", { name: "비교 닫기" }).click();
    await expect(prior).toHaveCount(0);

    replacePriorStroke();
    await compare.click();
    await expect(feedback).toContainText("본시험에서 선생님이 짚은 줄을 확인할 수 없어");
    await expect(prior.getByRole("img", { name: "문항 전체 필기", exact: true })).toBeVisible();
    await expect(current.getByRole("img", { name: /2단계 확인 지점/ })).toBeVisible();
    await capture(feedback, "student-stale-original-320");
    await expand.click();
    await expect(prior.getByRole("radio")).toHaveCount(3);
    await expect(prior.getByRole("radio", { name: /확인 지점/ })).toHaveCount(0);
    await expect(marked).toBeChecked();
    await expect(feedback.getByText(retakeNote, { exact: true })).toBeVisible();
});

async function koreanPreview() {
    const { createCanvas } = await import("@napi-rs/canvas");
    const { attempts: [attempt] } = storedWork(academy, "registered");
    const row = attempt.questionResults![0];
    const evidence = extractInkEvidence(attempt.drawings!, row.pdfRegion!);
    // The quote and the normalized box are measured from the very same line.
    // Neither the teacher nor the student name is printed in these images.
    const quote = "바람을 타고 멀리까지";
    function paper(lines: string[], width = 640, height = 232, font = 33) {
        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#182335";
        ctx.font = font + 'px "Noto Serif CJK KR", serif';
        const y = (i: number) => 24 + font + i * (font + 12);
        lines.forEach((line, i) => ctx.fillText(line, 36, y(i)));
        return {
            png: canvas.encodeSync("png").toString("base64"),
            box: { x: 32 / width, y: (y(lines.indexOf(quote)) - font) / height,
                width: (ctx.measureText(quote).width + 8) / width, height: (font + 10) / height },
        };
    }
    const first = paper(["지층에서 소나무 꽃가루가 많이", "발견되었다. 그렇다고 당시 그 주변에",
        "반드시 소나무 숲이 있었다고", "단정할 수는 없다."]);
    const second = paper(["소나무 꽃가루는", quote, "날아가기 때문이다."]);
    const problem = paper(["1. 윗글을 통해 알 수 있는 내용으로 가장 적절한 것은?",
        "① 꽃가루는 가까운 곳에만 쌓인다.", "② 주변에 소나무 숲이 있었음이 확실하다.",
        "③ 바람이 약하면 꽃가루는 보존되지 않는다.", "④ 꽃가루가 먼 곳에서 왔을 가능성이 있다.",
        "⑤ 소나무 숲의 크기를 정확히 알 수 있다."], 1000, 808, 30);
    const lineWidth = Math.max(...evidence.steps.map(step => step.bounds.width * A4[0] * 4));
    const sheet = createCanvas(96 + Math.ceil(lineWidth), 140 * evidence.steps.length);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.fillStyle = ctx.strokeStyle = "#15294a";
    ctx.font = "24px sans-serif";
    for (const { id, bounds, fragments } of evidence.steps) {
        const top = (id - 1) * 140 + 24;
        ctx.fillText(String(id), 16, top + 48);
        for (const { points, width } of fragments) {
            ctx.beginPath();
            ctx.lineWidth = (width ?? 1.5) * 4;
            for (const p of points) ctx.lineTo(68 + (p.x - bounds.x) * A4[0] * 4, top + (p.y - bounds.y) * A4[1] * 4);
            ctx.stroke();
        }
    }
    const preview: InkPreview = {
        status: "ready", evidenceId: inkEvidenceId(evidence), previewId: "a".repeat(64), subject: "korean",
        questionNumber: row.questionNumber, answerType: "choice", sitting: "original", selectedAnswer: 2, correctAnswer: 4,
        inkPng: sheet.encodeSync("png").toString("base64"), problemPng: problem.png, passagePngs: [first.png, second.png],
    };
    const diagnosis = {
        kind: "reasoning" as const, confidence: "high" as const, stepId: 2, observed: "근처 숲 확실",
        explanation: "꽃가루는 “" + quote + "” 이동하므로, 발견된 곳 근처에 숲이 있었다고 단정하기 어려워요.",
        hint: "꽃가루가 발견된 곳과 처음 날아온 곳은 꼭 같을까요?", retry: "②와 ④를 읽고 지문이 허용하는 추론을 골라 보세요.",
    };
    const result: InkReview = {
        status: "ok", diagnosis, printEvidence: { status: "verified", image: 2, quote, boxes: [second.box] },
    };
    return { preview, result, second, quote };
}

test("Academy AI review requires consent and highlights only the approved Korean passage", async ({ page, baseURL }) => {
    const { preview, result, second, quote } = await koreanPreview();
    const target = { attemptId: originalId, questionId: 1, includeProblem: true, includePrevious: false };
    const reads: string[] = [];
    const blocked: string[] = [];
    let inspecting = false;
    await page.route("**/*", async route => {
        const request = route.request();
        if (new URL(request.url()).origin !== new URL(baseURL!).origin) {
            blocked.push("external");
            return route.abort();
        }
        if (request.method() !== "POST") return route.continue();
        const action = nextAction(request, "app/teacher/attempt/[attemptId]/page");
        if (action === "previewInkDiagnosis" || action === "requestInkDiagnosis") {
            const owner = parseSignedTeacherSessionCookie(await sessionCookie(request, TEACHER_SERVER_SESSION_COOKIE));
            expect(owner?.teacherId).toBe(academy.teacherId);
            expect(owner?.organizationId).toBe(academy.organizationId);
            reads.push(action);
            const confirming = action === "requestInkDiagnosis";
            expect(request.postDataJSON()).toStrictEqual([confirming
                ? { ...target, confirmed: true, previewId: preview.previewId } : target]);
            return actionResponse(route, confirming ? result : preview);
        }
        if (inspecting) {
            blocked.push(action || "unexpected submission");
            return route.abort();
        }
        return route.continue();
    });
    const panel = await openReport(page, baseURL, academy);
    await waitForReportHistory(page);
    await page.waitForLoadState("networkidle");
    const feedback = () => page.evaluate(() => localStorage.getItem("omr_attempt_feedback"));
    const initial = await feedback();
    inspecting = true;
    expect(reads).toEqual([]);
    const inspect = panel.getByRole("button", { name: "AI 분석 자료 확인" });
    const agree = panel.getByRole("checkbox", { name: /필기를 외부 AI/ });
    const send = panel.getByRole("button", { name: "확인한 자료로 분석" });
    const finding = panel.getByRole("region", { name: "AI 분석 초안" });
    await inspect.click();
    await expect(send).toBeDisabled();
    await expect(agree).not.toBeChecked();
    await expect(panel.getByRole("img", { name: /전송 미리보기/ })).toHaveCount(4);
    await agree.check();
    await expect(send).toBeEnabled();
    await panel.getByRole("button", { name: "취소", exact: true }).click();
    await expect(inspect).toBeVisible();
    await expect(finding).toHaveCount(0);
    expect(reads).toEqual(["previewInkDiagnosis"]);
    await inspect.click();
    await expect(agree).not.toBeChecked();
    await expect(send).toBeDisabled();
    const source = panel.getByRole("img", { name: "공통 지문 2/2 전송 미리보기" });
    await expect(source).toHaveAttribute("src", "data:image/png;base64," + second.png);
    const enlarge = panel.getByRole("button", { name: "공통 지문 2/2 확대" });
    await enlarge.click();
    await expect(enlarge).toHaveAttribute("aria-pressed", "true");
    await expect(source).toHaveAttribute("src", "data:image/png;base64," + second.png);
    await expect(send).toBeDisabled();
    await enlarge.click();
    await capture(panel, "teacher-ai-preview");
    await agree.check();
    expect(reads).toEqual(["previewInkDiagnosis", "previewInkDiagnosis"]);
    await send.click();
    await expect(finding).toContainText(result.diagnosis.explanation);
    await expect(finding).toContainText("인용 구절 “" + quote + "”");
    await expect(panel.getByRole("radio", { name: "2단계 · 확인 지점" })).toBeChecked();
    const proof = finding.getByRole("region", { name: "공통 지문 2 원문" });
    const open = finding.getByRole("button", { name: "인용한 줄 보기" });
    await expect(proof).toHaveCount(0);
    await open.click();
    await expect(finding.getByRole("region", { name: /원문$/ })).toHaveCount(1);
    const image = proof.getByRole("img", { name: "공통 지문 2 인용 구절이 있는 줄" });
    await expect(image).toHaveAttribute("src", "data:image/png;base64," + second.png);
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(640);
    await capture(panel, "teacher-ai-proof-desktop");
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: width === 320 ? 568 : 812 });
        await expectNoHorizontalOverflow(panel);
        await capture(finding, "teacher-ai-proof-" + width);
        const marker = proof.locator("img + span");
        await expect(marker).toBeVisible();
        const original = (await image.boundingBox())!;
        const box = (await marker.boundingBox())!;
        expect(Math.abs(box.y - original.y - original.height * second.box.y)).toBeLessThan(1);
        expect(Math.abs(box.width - original.width * second.box.width)).toBeLessThan(1);
        await finding.getByRole("button", { name: "확대", exact: true }).click();
        await expect.poll(() => proof.evaluate(node => node.scrollWidth / node.clientWidth)).toBeGreaterThan(1.5);
        await expectNoHorizontalOverflow(panel);
        await capture(finding, "teacher-ai-zoom-" + width);
        await finding.getByRole("button", { name: "폭 맞춤" }).click();
        await expect.poll(() => proof.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    }
    await finding.getByRole("button", { name: "원문 접기" }).click();
    await expect(proof).toHaveCount(0);
    await expect(panel.getByRole("textbox", { name: "학생에게 남길 필기 피드백" })).toHaveValue("");
    await expect(panel.getByRole("button", { name: "학생에게 반환" })).toHaveCount(0);
    expect(await feedback()).toEqual(initial);
    expect(reads).toEqual(["previewInkDiagnosis", "previewInkDiagnosis", "requestInkDiagnosis"]);
    expect(blocked).toEqual([]);
});

test("Academy retains the edited ink step, compares the two saved sittings and returns it to the student", async ({ page, baseURL, browser }) => {
    const panel = await openReport(page, baseURL, academy, "temporary");
    await expect(panel).toContainText("본시험 · 국어 1번", { timeout: 15_000 });
    await waitForReportHistory(page);
    await expect(page.getByRole("button", { name: "이전 필기 펼치기" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "과목별 풀이 렌즈 체험" })).toHaveCount(0);
    const editor = panel.getByRole("region", { name: "필기 피드백 작성" });
    const field = editor.getByRole("textbox", { name: "학생에게 남길 필기 피드백" });
    const save = editor.getByRole("button", { name: "초안 저장" });
    const returnToStudent = editor.getByRole("button", { name: "학생에게 반환" });
    await expect(panel.getByRole("radio")).toHaveCount(3);
    await editor.getByRole("button", { name: "질문과 연습 제안 넣기" }).click();
    await expect(field).toHaveValue(/지문의 어떤 문장/);
    const firstDraft = await field.inputValue();
    await editor.getByRole("button", { name: "피드백에 추가" }).click();
    await save.click();
    await expect(editor.getByRole("status")).toHaveText("피드백 초안을 저장했습니다.");
    await expect(returnToStudent).toBeEnabled();
    await expect(panel.getByRole("radio", { name: "1단계 · 확인 지점" })).toBeChecked();
    await panel.getByRole("radio", { name: "1단계 · 확인 지점" }).press("ArrowRight");
    const count = panel.getByRole("slider", { name: "2단계 표시할 획 수" });
    await count.press("Home");
    await expect(panel.getByRole("img", { name: /^필기 2단계 · 1\// })).toBeVisible();
    await count.press("End");
    await expect(count).not.toHaveValue("1");
    // A pending edit must block returning the older saved note, even after
    // switching steps and unmounting this question's editor.
    await field.fill(note);
    await expect(returnToStudent).toBeDisabled();
    await panel.getByRole("radio", { name: "1단계 · 확인 지점" }).click();
    await expect(field).toHaveValue(firstDraft);
    await expect(returnToStudent).toBeDisabled();
    await expect(save).toBeDisabled();
    await editor.getByRole("button", { name: "1번 2단계 편집 중" }).click();
    await expect(field).toHaveValue(note);
    const question = page.getByRole("combobox", { name: "분석할 오답" });
    await question.selectOption("2");
    await expect(panel).toContainText("본시험 · 국어 2번");
    await expect(field).toHaveValue("");
    await expect(panel.getByRole("radio", { name: /확인 지점/ })).toHaveCount(0);
    await field.fill("두 번째 문항에서 중요한 조건은 무엇일까요?");
    await expect(editor).toContainText("1번 2단계 편집 중");
    await expect(editor).toContainText("2번 1단계 편집 중");
    await editor.getByRole("button", { name: "이 단계 편집 취소" }).click();
    await expect(field).toHaveValue("");
    await expect(editor).toContainText("1번 2단계 편집 중");
    await expect(editor).not.toContainText("2번 1단계 편집 중");
    await question.selectOption("1");
    await expect(panel).toContainText("본시험 · 국어 1번");
    await panel.getByRole("radio", { name: "2단계" }).click();
    await expect(field).toHaveValue(note);
    await expect(returnToStudent).toBeDisabled();
    await capture(panel, "teacher-pending");
    await expectStudentReview(browser, page, "draft");

    await editor.getByRole("button", { name: "내용·위치 반영" }).click();
    await save.click();
    await expect(editor.getByRole("status")).toHaveText("피드백 초안을 저장했습니다.");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(field).toHaveValue(note, { timeout: 15_000 });
    await expect(panel.getByRole("radio", { name: "2단계 · 확인 지점" })).toBeChecked();
    await expect(panel.getByRole("radio", { name: /확인 지점/ })).toHaveCount(1);
    await capture(panel, "teacher-draft");
    await expectStudentReview(browser, page, "draft");
    await returnToStudent.click();
    await expect(panel.getByRole("region", { name: "반환한 필기 피드백" })).toContainText(note);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("combobox", { name: "응시 회차 선택" }).selectOption(retakeId);
    await expect(page).toHaveURL("/teacher/attempt/" + retakeId + "?view=report");
    await expect(panel).toContainText("재시험 · 국어 1번", { timeout: 15_000 });
    await waitForReportHistory(page);
    await expect(panel).toContainText("이번 선지를 고른 이유를 지문 한 문장으로 설명");
    const pair = panel.getByRole("region", { name: "첫 응시와 재시험 필기 비교" });
    await pair.getByRole("button", { name: "필기 비교하기" }).click();
    await expect(pair).toContainText("첫 시험 선택지 2번 (오답) → 재시험 선택지 4번 (정답)");
    await expect(pair).toContainText("풀이 시간 29초 감소");
    const original = pair.getByRole("region", { name: "첫 응시", exact: true });
    const retake = pair.getByRole("region", { name: "재시험 1회차" });
    await expect(original.getByRole("img", { name: "문항 전체 필기 · 2단계 확인 지점" })).toBeVisible();
    await expect(original).toContainText(note);
    await expect(retake.getByRole("img", { name: "문항 전체 필기", exact: true })).toBeVisible();
    await expect(retake).not.toContainText(note);
    await expectNoHorizontalOverflow(panel);
    await capture(pair, "retake-overview-375");
    await pair.getByRole("button", { name: "단계별로 펼쳐 보기" }).click();
    await expect(original.getByRole("radio", { name: "2단계 · 확인 지점" })).toBeChecked();
    await expect(retake.getByRole("radio")).toHaveCount(3);
    await expectNoHorizontalOverflow(panel);
    await page.setViewportSize({ width: 320, height: 568 });
    await expectNoHorizontalOverflow(panel);
    await capture(pair, "retake-steps-320");
    await page.setViewportSize({ width: 1280, height: 960 });
    await expectNoHorizontalOverflow(panel);
    await capture(pair, "retake-steps-desktop");

    await expectStudentReview(browser, page, "returned");
});

test("A returned criterion opens the exact question in a fresh teacher tab and preserves it across views", async ({ page, baseURL }) => {
    const queries: unknown[] = [];
    await page.route("**/teacher/attempt/**", async route => {
        const request = route.request();
        if (request.method() !== "POST" || nextAction(request, "app/teacher/attempt/[attemptId]/page") !== "loadPriorInkFocus") {
            return route.continue();
        }
        queries.push(request.postDataJSON());
        return actionResponse(route, { status: "ok", limited: false, matches: [{
            attemptId: earlierId, examId: "reading-august", questionId: 7, questionNumber: 7,
        }] });
    });
    const panel = await openReport(page, baseURL, academy);
    await waitForReportHistory(page);
    await panel.getByText("다른 시험의 풀이와 연결", { exact: true }).click();
    await panel.getByRole("combobox", { name: "다음 시험에서 확인할 기준" }).selectOption("korean.scope");
    expect(queries).toEqual([]);
    await panel.getByRole("button", { name: "이 기준의 이전 풀이 찾기" }).click();
    const target = panel.getByRole("link", { name: /8월 국어 독서 점검.*7번/ });
    await expect(target).toHaveAttribute("href", "/teacher/attempt/" + earlierId + "?view=report&question=7");
    expect(queries).toEqual([[{ attemptId: originalId, questionId: 1, focus: "korean.scope" }]]);
    // No sessionStorage injection on the new page. Only the signed server cookie follows.
    const [tab] = await Promise.all([page.context().waitForEvent("page"), target.click()]);
    try {
        const ink = tab.getByRole("region", { name: "문항별 필기 분석" });
        await expect(ink).toContainText("본시험 · 국어 7번", { timeout: 30_000 });
        await expect(tab.getByRole("tab", { name: "필기", exact: true })).toHaveAttribute("href",
            "/teacher/attempt/" + earlierId + "?view=handwriting&question=7");
        await tab.getByRole("tab", { name: "답안", exact: true }).click();
        await expect(tab).toHaveURL(/view=answers&question=7$/);
        await tab.getByRole("tab", { name: "리포트", exact: true }).click();
        await expect(ink).toContainText("본시험 · 국어 7번");
        await expect(tab).toHaveURL(/view=report&question=7$/);
        await tab.evaluate(() => localStorage.removeItem("omr_exam_reading-august"));
        await tab.reload({ waitUntil: "domcontentloaded" });
        await expect(tab.getByText(/제출 때 저장된 문항으로 풀이를 표시/)).toBeVisible({ timeout: 20_000 });
        await expect(ink).toContainText("본시험 · 국어 7번");
        await expect(ink.getByRole("radio")).toHaveCount(4);
    } finally {
        await tab.close();
    }
    await expect(panel).toContainText("본시험 · 국어 1번");
});

test("Academy opens a registered student's related work from another exam on demand", async ({ page, baseURL }) => {
    let previousReads = 0;
    page.on("request", request => {
        if (request.headers()["next-action"] && request.postData()?.includes(earlierId)) previousReads++;
    });
    const panel = await openReport(page, baseURL, academy);
    await waitForReportHistory(page);
    // The initial report also fetches feedback and history. Avoid racing
    // these independent reads against the on-demand action on cold WebKit.
    await page.waitForLoadState("networkidle");
    const tracking = page.getByRole("region", { name: "풀이 추적" });
    const related = tracking.getByRole("region", { name: "다른 시험의 관련 풀이" });
    const open = tracking.getByRole("button", { name: "이전 필기 펼치기" });
    await expect(tracking).toContainText("같은 개념 · 근거 추론");
    await expect(tracking.getByRole("link", { name: earlierTitle + " · 7번 ↗" }))
        .toHaveAttribute("href", "/teacher/attempt/" + earlierId + "?view=answers&question=7");
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await expect(related).toHaveCount(0);
    expect(previousReads).toBe(0);
    const [response] = await Promise.all([
        page.waitForResponse(res => !!res.request().headers()["next-action"] && !!res.request().postData()?.includes(earlierId)),
        open.click(),
    ]);
    expect(response.ok()).toBe(true);
    await expect(related).toBeVisible({ timeout: 15_000 });
    expect(previousReads).toBeGreaterThan(0);

    const previous = related.getByRole("region", { name: "이전 · " + earlierTitle + " 7번" });
    const current = related.getByRole("region", { name: "이번 · 1번" });
    await expect(previous).toContainText("제출 답 1");
    await expect(current).toContainText("제출 답 2");
    await expect(previous.getByRole("radio")).toHaveCount(4);
    await expect(current.getByRole("radio")).toHaveCount(3);
    await previous.getByRole("radio", { name: "3단계" }).click();
    await current.getByRole("radio", { name: "2단계" }).click();
    await expect(previous.getByRole("radio", { name: "3단계" })).toBeChecked();
    await expect(current.getByRole("radio", { name: "2단계" })).toBeChecked();
    await expect(panel.getByRole("radio", { name: "1단계" })).toBeChecked();
    await capture(related, "related-exams-desktop");
    await page.setViewportSize({ width: 320, height: 568 });
    await expectNoHorizontalOverflow(related);
    await capture(related, "related-exams-320");
    await tracking.getByRole("button", { name: "이전 필기 접기" }).click();
    await expect(related).toHaveCount(0);
    await expect(open).toHaveAttribute("aria-expanded", "false");

    await page.getByRole("combobox", { name: "응시 회차 선택" }).selectOption(retakeId);
    await expect(panel).toContainText("재시험 · 국어 1번", { timeout: 15_000 });
    await waitForReportHistory(page);
    await panel.getByRole("radio", { name: "2단계" }).click();
    const editor = panel.getByRole("region", { name: "필기 피드백 작성" });
    await editor.getByRole("textbox", { name: "학생에게 남길 필기 피드백" }).fill(retakeNote);
    await editor.getByRole("button", { name: "피드백에 추가" }).click();
    const picker = editor.getByRole("region", { name: "본시험 필기 연결" });
    await picker.getByRole("button", { name: "본시험에도 표시" }).click();
    await picker.getByRole("radio", { name: "3단계" }).click();
    await expectNoHorizontalOverflow(panel);
    await capture(editor, "teacher-link-original-320");
    await picker.getByRole("button", { name: "본시험 3단계 연결" }).click();
    await expect(picker.getByRole("button", { name: "본시험 표시 확인" })).toBeVisible();
    await editor.getByText("다른 시험의 풀이와 연결", { exact: true }).click();
    await editor.getByRole("combobox", { name: "다음 시험에서 확인할 기준" }).selectOption("korean.evidence");
    await editor.getByRole("button", { name: "기준 반영" }).click();
    await expect(editor.getByRole("button", { name: "기준 삭제" })).toBeVisible();
    await editor.getByRole("button", { name: "초안 저장" }).click();
    await expect(editor.getByRole("status")).toHaveText("피드백 초안을 저장했습니다.");
    const draft = await page.evaluate(id => {
        const entries: AttemptFeedback[] = JSON.parse(localStorage.getItem("omr_attempt_feedback") || "[]");
        return entries.find(item => item.attemptId === id);
    }, retakeId);
    expect(draft).toMatchObject({ status: "draft", questionComments: [{ body: retakeNote, inkFocus: "korean.evidence" }] });
    const { attempts: [first] } = storedWork(academy, "registered");
    const evidence = extractInkEvidence(first.drawings!, first.questionResults![0].pdfRegion!);
    expect(priorAnchorStep(draft!.questionComments[0], originalId, evidence)).toBe(3);
});

for (const [plan, identity] of [["Free", free], ["Pro", pro]] as const) {
    test(plan + " report shows archived responses without Academy ink analysis", async ({ page, baseURL }) => {
        const panel = await openReport(page, baseURL, identity);
        const print = plan === "Pro" ? page.getByRole("button", { name: "현재 학생 리포트 인쇄 또는 PDF 저장" })
            : page.getByRole("link", { name: "인쇄/PDF 저장 Pro" });
        await expect(print).toBeVisible();
        if (plan === "Pro") await waitForReportHistory(page);
        await expect(page.getByRole("button", { name: "과목별 풀이 렌즈 체험" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "이전 필기 펼치기" })).toHaveCount(0);
        await expect(page.getByRole("region", { name: "풀이 추적" })).toHaveCount(0);
        await expect(panel).toHaveCount(0);
    });
}

test("demo report explores four independent sample lessons without saving or sending ink", async ({ page, baseURL }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    const blocked: string[] = [];
    let exploring = false;
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        if (message.type() === "error") errors.push(message.text());
    });
    const origin = new URL(baseURL!).origin;
    await page.route("**/*", route => {
        const request = route.request();
        const url = new URL(request.url());
        // Sample controls are local. Block outbound requests and any submission,
        // including Next server actions, before they could reach an AI service.
        if (url.origin !== origin || (exploring && request.method() === "POST")) {
            blocked.push(url.origin !== origin ? url.origin : "sample submission");
            return route.abort();
        }
        return route.continue();
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginAsShowcaseTeacher(page);
    const identity = await page.evaluate(key => {
        const session = JSON.parse(sessionStorage.getItem(key) || "{}");
        return { teacherId: session.teacherId, plan: session.plan };
    }, TEACHER_SESSION_KEY);
    expect(identity).toEqual({ teacherId: MOCKUP_TEACHER_ID, plan: "academy" });
    await page.getByRole("complementary", { name: "교사 대시보드 내비게이션" })
        .getByRole("button", { name: "학생 성취도", exact: true }).click();
    await page.getByRole("link", { name: /결과 분석 열기/ }).first().click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/teacher\/attempt\/mock-attempt-.*\?view=analytics/, { timeout: 30_000 });
    await page.getByRole("tab", { name: "리포트", exact: true }).click();
    const toggle = page.getByRole("button", { name: "과목별 풀이 렌즈 체험" });
    const lesson = page.getByRole("region", { name: "과목별 풀이 렌즈 체험" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
    await expect(lesson).toHaveCount(0);
    await waitForReportHistory(page);
    await page.waitForLoadState("networkidle");
    const saved = () => page.evaluate(() => ["omr_attempts", "omr_attempt_feedback"].map(key => localStorage.getItem(key)));
    const initial = await saved();
    exploring = true;
    await toggle.click();
    const close = page.getByRole("button", { name: "체험 닫기" });
    await expect(close).toHaveAttribute("aria-expanded", "true");
    await expect(lesson).toContainText("합성 필기 예시", { timeout: 20_000 });
    const tabs = lesson.getByRole("group", { name: "과목과 상황" });
    const first = lesson.getByRole("region", { name: "본시험 예시" });
    const next = lesson.getByRole("region", { name: "재시험 예시" });
    const examples = [
        { name: "수학", file: "math", from: "6", to: "10", check: "오른쪽에서도 6을 뺐어요", change: "양변에 6을 더해" },
        { name: "국어", file: "korean", from: "②", to: "④", check: "근처 숲 확실", change: "꽃가루가 이동" },
        { name: "영어", file: "english", from: "①", to: "③", check: "no waiting", change: "최장 대기 시간" },
        { name: "답안 대조", file: "transfer", from: "46", to: "64", check: "계산 과정에는 오류 표시를 하지 않습니다", change: "단답형 입력값" },
    ];
    for (const item of examples) {
        const tab = tabs.getByRole("button", { name: item.name, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute("aria-pressed", "true");
        await expect(tabs.getByRole("button", { pressed: true })).toHaveCount(1);
        await expect(first).toContainText("제출 " + item.from);
        await expect(first).toContainText(item.check);
        await expect(next).toContainText("제출 " + item.to);
        await expect(next).toContainText(item.change);
        const transfer = item.name === "답안 대조";
        const step = transfer ? "3단계" : "2단계";
        await expect(first.getByRole("radio", { name: step })).toBeChecked();
        await expect(next.getByRole("radio", { name: step })).toBeChecked();
        await expect(lesson.getByRole("radio", { name: /확인 지점/ })).toHaveCount(transfer ? 0 : 1);
        await expectNoHorizontalOverflow(lesson);
        await capture(lesson, "demo-" + item.file + "-desktop");

        if (item.name === "수학") {
            const other = next.getByRole("slider");
            const count = await other.inputValue();
            await first.getByRole("button", { name: "획 재생" }).click();
            await first.getByRole("button", { name: "일시정지" }).click();
            await first.getByRole("slider").press("Home");
            await expect(other).toHaveValue(count);
            await next.getByRole("radio", { name: "3단계" }).click();
            await expect(first.getByRole("slider")).toHaveValue("1");
            await expect(first.getByRole("radio", { name: "2단계 · 확인 지점" })).toBeChecked();
        }
        if (item.name === "국어" || item.name === "영어") {
            const width = item.name === "국어" ? 375 : 320;
            await page.setViewportSize({ width, height: width === 375 ? 812 : 568 });
            await expectNoHorizontalOverflow(lesson);
            await capture(lesson, "demo-" + item.file + "-" + width);
            await page.setViewportSize({ width: 1440, height: 900 });
        }
    }
    await close.click();
    await expect(lesson).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(await saved()).toEqual(initial);
    expect(blocked).toEqual([]);
    expect(errors).toEqual([]);
});
