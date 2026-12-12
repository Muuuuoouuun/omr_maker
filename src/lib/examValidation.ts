import { questionAnswerMax, questionWeight } from "@/types/omr";
import type { Exam, Question } from "@/types/omr";
import { isValidExamPin } from "@/lib/examAccess";
import { estimateSubQuestionSeconds, MAX_SUB_QUESTIONS_PER_QUESTION, MAX_SUB_QUESTION_LENGTH } from "@/lib/subQuestions";

export type ExamValidationSeverity = "error" | "warning";

export interface ExamValidationIssue {
    severity: ExamValidationSeverity;
    code: string;
    message: string;
    questionIds?: number[];
}

export interface ExamValidationInput {
    title: string;
    questions: Question[];
    durationMin?: number | "";
    startAt?: string;
    endAt?: string;
    hasProblemPdf?: boolean;
    accessConfig?: Exam["accessConfig"];
    targetTotalScore?: number | "";
}

export interface ExamValidationSummary {
    isPublishable: boolean;
    errors: ExamValidationIssue[];
    warnings: ExamValidationIssue[];
    totalQuestions: number;
    answeredCount: number;
    totalScore: number;
    taggedCount: number;
    pdfLinkedCount: number;
    pdfRegionCount: number;
}

function parseDateTime(value?: string): number | null {
    if (!value) return null;
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : null;
}

function issue(severity: ExamValidationSeverity, code: string, message: string, questionIds?: number[]): ExamValidationIssue {
    return { severity, code, message, questionIds };
}

export function validateExamDraft(input: ExamValidationInput): ExamValidationSummary {
    const questions = Array.isArray(input.questions) ? input.questions : [];
    const totalQuestions = questions.length;
    const errors: ExamValidationIssue[] = [];
    const warnings: ExamValidationIssue[] = [];
    const title = input.title.trim();

    if (title.length < 2) {
        errors.push(issue("error", "title_required", "시험 제목은 2자 이상 입력해야 합니다."));
    }

    if (totalQuestions === 0) {
        errors.push(issue("error", "questions_required", "문항이 1개 이상 필요합니다."));
    }

    const invalidIds = questions
        .filter(question => !Number.isSafeInteger(question.id) || question.id <= 0)
        .map(question => question.id);
    if (invalidIds.length > 0) {
        errors.push(issue("error", "invalid_question_ids", "문항 ID가 올바르지 않습니다. 문항을 다시 추가해 주세요.", invalidIds));
    }

    const duplicateIds = questions
        .map(question => question.id)
        .filter((id, index, ids) => ids.indexOf(id) !== index);
    if (duplicateIds.length > 0) {
        errors.push(issue("error", "duplicate_question_ids", "문항 ID가 중복되었습니다. 문항 수를 다시 조정해 주세요.", duplicateIds));
    }

    const invalidNumberIds = questions
        .filter(question => !Number.isSafeInteger(question.number) || question.number <= 0)
        .map(question => question.id);
    if (invalidNumberIds.length > 0) {
        errors.push(issue("error", "invalid_question_numbers", "문항 번호는 1 이상의 정수여야 합니다.", invalidNumberIds));
    }

    const duplicateNumbers = questions
        .map(question => question.number)
        .filter((number, index, numbers) => numbers.indexOf(number) !== index);
    if (duplicateNumbers.length > 0) {
        const duplicateNumberIds = questions
            .filter(question => duplicateNumbers.includes(question.number))
            .map(question => question.id);
        errors.push(issue("error", "duplicate_question_numbers", "문항 번호가 중복되었습니다. OMR 답안 매핑을 위해 번호를 고유하게 조정해 주세요.", duplicateNumberIds));
    }

    const missingAnswerIds = questions
        .filter(question => question.answer === undefined || question.answer === null || question.answer === 0)
        .map(question => question.id);
    if (missingAnswerIds.length > 0) {
        errors.push(issue("error", "missing_answers", `정답이 없는 문항이 ${missingAnswerIds.length}개 있습니다.`, missingAnswerIds));
    }

    const invalidChoiceIds = questions
        .filter(question => (question.choices !== undefined && question.choices !== 4 && question.choices !== 5)
            || (question.answerType !== undefined && question.answerType !== "numeric"))
        .map(question => question.id);
    if (invalidChoiceIds.length > 0) {
        errors.push(issue("error", "invalid_choice_counts", "선택지 수는 4개 또는 5개여야 합니다.", invalidChoiceIds));
    }

    const outOfRangeAnswerIds = questions
        .filter(question => {
            if (question.answer === undefined || question.answer === null) return false;
            return !Number.isInteger(question.answer) || question.answer < 1 || question.answer > questionAnswerMax(question);
        })
        .map(question => question.id);
    if (outOfRangeAnswerIds.length > 0) {
        errors.push(issue("error", "answer_out_of_range", "객관식은 보기 범위, 단답형은 1~999의 자연수를 입력하세요.", outOfRangeAnswerIds));
    }

    const invalidScoreIds = questions
        .filter(question => question.score !== undefined && (!Number.isFinite(question.score) || question.score <= 0))
        .map(question => question.id);
    if (invalidScoreIds.length > 0) {
        errors.push(issue("error", "invalid_scores", "배점은 0보다 큰 숫자여야 합니다.", invalidScoreIds));
    }

    const unreviewedAnalysisIds = questions.filter(question => question.contentAnalysis?.status === 'draft').map(question => question.id);
    if (unreviewedAnalysisIds.length > 0) {
        errors.push(issue('error', 'analysis_review_required', `문제지 분석 ${unreviewedAnalysisIds.length}문항을 검토해야 합니다. 시험지 개념·함정 분석에서 검토·적용하거나 검토 대기 분석 제외를 선택해 주세요.`, unreviewedAnalysisIds));
    }

    const invalidSubQuestionIds = questions.filter(question => (question.subQuestions || []).some(subQuestion => (
        !subQuestion.id?.trim()
        || !subQuestion.prompt?.trim()
        || (subQuestion.maxLength !== undefined && (!Number.isInteger(subQuestion.maxLength) || subQuestion.maxLength < 1 || subQuestion.maxLength > MAX_SUB_QUESTION_LENGTH))
    ))).map(question => question.id);
    if (invalidSubQuestionIds.length > 0) {
        errors.push(issue("error", "invalid_sub_questions", "하위 질문 문구와 최대 글자 수(1~500자)를 확인해 주세요.", invalidSubQuestionIds));
    }
    const tooManySubQuestionIds = questions.filter(question => (question.subQuestions?.length || 0) > MAX_SUB_QUESTIONS_PER_QUESTION).map(question => question.id);
    if (tooManySubQuestionIds.length > 0) {
        errors.push(issue("error", "too_many_sub_questions", "하위 질문은 문항당 최대 2개까지 사용할 수 있습니다.", tooManySubQuestionIds));
    }
    const duplicateSubQuestionIds = questions.filter(question => {
        const ids = (question.subQuestions || []).map(subQuestion => subQuestion.id);
        return ids.some((id, index) => ids.indexOf(id) !== index);
    }).map(question => question.id);
    if (duplicateSubQuestionIds.length > 0) {
        errors.push(issue("error", "duplicate_sub_question_ids", "한 문항 안의 하위 질문 ID가 중복되었습니다. 질문을 삭제한 뒤 다시 추가해 주세요.", duplicateSubQuestionIds));
    }

    if (input.durationMin !== "" && input.durationMin !== undefined) {
        if (!Number.isFinite(input.durationMin) || input.durationMin < 1) {
            errors.push(issue("error", "invalid_duration", "시험 시간은 1분 이상이어야 합니다."));
        }
    }

    const startTime = parseDateTime(input.startAt);
    const endTime = parseDateTime(input.endAt);
    if (input.startAt && startTime === null) {
        errors.push(issue("error", "invalid_start_at", "시작 시각 형식이 올바르지 않습니다."));
    }
    if (input.endAt && endTime === null) {
        errors.push(issue("error", "invalid_end_at", "종료 시각 형식이 올바르지 않습니다."));
    }
    if (startTime !== null && endTime !== null && endTime <= startTime) {
        errors.push(issue("error", "invalid_schedule_order", "종료 시각은 시작 시각보다 뒤여야 합니다."));
    }

    if (input.accessConfig?.type === "group" && (!input.accessConfig.groupIds || input.accessConfig.groupIds.length === 0)) {
        errors.push(issue("error", "group_required", "그룹 배포는 대상 그룹을 1개 이상 선택해야 합니다."));
    }
    if (input.accessConfig?.pin && !isValidExamPin(input.accessConfig.pin)) {
        errors.push(issue("error", "invalid_pin", "PIN은 4~6자리 숫자여야 합니다."));
    }

    const answeredCount = questions.filter(question => Number.isInteger(question.answer)
        && Number(question.answer) >= 1 && Number(question.answer) <= questionAnswerMax(question)).length;
    const taggedCount = questions.filter(question => question.tags?.concept || question.label).length;
    const pdfLinkedQuestions = questions.filter(question => question.pdfLocation || question.pdfRegion);
    const pdfLinkedCount = pdfLinkedQuestions.length;
    const pdfRegionQuestions = questions.filter(question => question.pdfRegion);
    const pdfRegionCount = pdfRegionQuestions.length;
    const totalScore = Math.round(
        questions.reduce((sum, question) => sum + questionWeight(question, totalQuestions), 0) * 100
    ) / 100;

    if (typeof input.targetTotalScore === "number"
        && Number.isFinite(input.targetTotalScore)
        && input.targetTotalScore > 0
        && Math.abs(totalScore - input.targetTotalScore) > 0.001) {
        warnings.push(issue("warning", "score_target_mismatch", `설정 총점 ${totalScore}점이 목표 ${input.targetTotalScore}점과 다릅니다. 원본 시험지의 배점을 확인해 주세요.`));
    }

    if (!input.hasProblemPdf) {
        warnings.push(issue("warning", "problem_pdf_missing", "문제지 PDF가 없으면 학생 화면에서 별도 파일 업로드가 필요합니다."));
    }
    if (taggedCount < totalQuestions) {
        warnings.push(issue(
            "warning",
            "metadata_incomplete",
            `개념/라벨이 없는 문항이 ${totalQuestions - taggedCount}개 있습니다.`,
            questions
                .filter(question => !(question.tags?.concept || question.label))
                .map(question => question.id)
        ));
    }
    if (input.hasProblemPdf && pdfLinkedCount < totalQuestions) {
        warnings.push(issue(
            "warning",
            "pdf_locations_incomplete",
            `PDF 위치가 연결되지 않은 문항이 ${totalQuestions - pdfLinkedCount}개 있습니다.`,
            questions
                .filter(question => !(question.pdfLocation || question.pdfRegion))
                .map(question => question.id)
        ));
    }
    if (input.hasProblemPdf && pdfLinkedCount > 0 && pdfRegionCount < totalQuestions) {
        warnings.push(issue(
            "warning",
            "pdf_regions_incomplete",
            `문항 영역이 정밀 연결되지 않은 문항이 ${totalQuestions - pdfRegionCount}개 있습니다. 필기 수집/문항별 분석 정확도를 위해 자동 매칭을 권장합니다.`,
            questions
                .filter(question => !question.pdfRegion)
                .map(question => question.id)
        ));
    }
    if (totalQuestions > 0 && totalScore <= 0) {
        warnings.push(issue("warning", "score_total_zero", "총점이 0점입니다. 배점을 확인해 주세요."));
    }
    const subQuestionQuestionCount = questions.filter(question => (question.subQuestions?.length || 0) > 0).length;
    if (totalQuestions > 0 && subQuestionQuestionCount / totalQuestions > 0.3) {
        const estimatedMinutes = Math.max(1, Math.ceil(estimateSubQuestionSeconds(questions) / 60));
        warnings.push(issue("warning", "sub_questions_time_load", `하위 질문이 전체 문항의 30%를 넘습니다. 예상 응시 시간이 약 ${estimatedMinutes}분 늘어날 수 있습니다.`));
    }

    return {
        isPublishable: errors.length === 0,
        errors,
        warnings,
        totalQuestions,
        answeredCount,
        totalScore,
        taggedCount,
        pdfLinkedCount,
        pdfRegionCount,
    };
}
