-- Same fixture as csatImport.test.ts. Both runtimes must preserve old tuples
-- while distinguishing a single-digit numeric key from a multiple-choice key.
do $$
declare
    evidence record;
begin
    select * into strict evidence from public.omr_compute_canonical_question_result_evidence_v1(
        '{"id":"numeric","examId":"csat"}'::jsonb,
        '[{"questionId":1,"questionNumber":1,"score":4,"correctAnswer":2,"selectedAnswer":169,"answerType":"numeric","status":"wrong"},
          {"questionId":2,"questionNumber":2,"score":3,"correctAnswer":2,"selectedAnswer":2,"status":"correct"}]'::jsonb);
    if evidence.definition_manifest_hash is distinct from 'sha256:7092c53daacb1c03cda3417fd08eb2b25bf08cdea889861c671bbdce581782d5'
        or evidence.full_evidence_hash is distinct from 'sha256:38e53e689703355c05ad3eb420b0c9c0ef60cad470f949e67755ae95d7401ff7' then
        raise exception 'mixed numeric grading evidence mismatch';
    end if;
    if public.omr_exam_question_summaries_v1('{"questions":[{"id":1,"number":1,"answerType":"numeric","answer":169}]}')
        #>> '{0,answerType}' is distinct from 'numeric' then
        raise exception 'missing numeric answer type in teacher summary';
    end if;
end $$;
