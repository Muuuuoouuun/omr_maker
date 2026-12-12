begin;

-- Update only the grading predicates in the installed routines. Preserve the
-- lease, assignment generation and replay guards added by intervening migrations.
do $migration$
declare
    summaries text := pg_catalog.pg_get_functiondef(
        'public.omr_exam_question_summaries_v1(jsonb)'::regprocedure);
    evidence text := pg_catalog.pg_get_functiondef(
        'public.omr_compute_canonical_question_result_evidence_v1(jsonb,jsonb)'::regprocedure);
    checkpoint text := pg_catalog.pg_get_functiondef(
        'public.omr_checkpoint_attempt_session_v1(text,text,text,bigint,bigint,text,jsonb,jsonb,jsonb,integer,boolean)'::regprocedure);
    grading text := pg_catalog.pg_get_functiondef(
        'public.omr_force_finish_attempt_sessions_compact_v1(text,text[],timestamptz,text,text,text,jsonb)'::regprocedure);
begin
    if position('answerType' in summaries) = 0 then
        if position($old$'choices', case$old$ in summaries) = 0 then
            raise exception 'unknown exam question projection';
        end if;
        execute replace(summaries, $old$'choices', case$old$,
            $new$'answerType', case when question ->> 'answerType' = 'numeric' then 'numeric' end,
                'choices', case$new$);
    end if;
    -- Match the optional final element of the TS definition and evidence tuples.
    -- Existing multiple-choice hash inputs must remain byte-for-byte identical.
    if position('answerType' in evidence) = 0 then
        if regexp_count(evidence, $pattern$\) order by \(row.value ->> 'questionId'\)::bigint$pattern$) <> 2 then
            raise exception 'unknown canonical result tuple definition';
        end if;
        execute replace(evidence,
            $old$) order by (row.value ->> 'questionId')::bigint$old$,
            $new$) || case when row.value ->> 'answerType' = 'numeric' then '["numeric"]'::jsonb
                       else '[]'::jsonb end order by (row.value ->> 'questionId')::bigint$new$);
    end if;
    if position('csat_numeric_limit' in checkpoint) = 0 then
        if position($old$(v_answer_value #>> '{}')::numeric not in (1, 2, 3, 4, 5)$old$ in checkpoint) = 0 then
            raise exception 'unknown checkpoint validation';
        end if;
        execute replace(checkpoint,
            $old$(v_answer_value #>> '{}')::numeric not in (1, 2, 3, 4, 5)$old$,
            $new$(v_answer_value #>> '{}') !~ '^[1-9][0-9]{0,2}$'
           or (v_answer_value #>> '{}')::numeric > coalesce((
                select case when q ->> 'answerType' = 'numeric' then 999
                            when q ->> 'choices' = '4' then 4 else 5 end
                  from pg_catalog.jsonb_array_elements(v_session.grading_snapshot -> 'questions') q
                 where q ->> 'id' = v_answer_key
           ), 5) /* csat_numeric_limit */$new$);
    end if;
    if position('answerType' in grading) = 0 then
        if position($old$when question ->> 'choices' = '4'$old$ in grading) = 0
            or position($old$when canonical.question ->> 'choices' = '4'$old$ in grading) = 0
            or position($old$'questionNumber', grading_rows.question_number,$old$ in grading) = 0 then
            raise exception 'unknown force finish validation';
        end if;
        grading := replace(grading, $old$when question ->> 'choices' = '4'$old$,
            $new$when question ->> 'answerType' = 'numeric' then 999 when question ->> 'choices' = '4'$new$);
        grading := replace(grading, $old$when canonical.question ->> 'choices' = '4'$old$,
            $new$when canonical.question ->> 'answerType' = 'numeric' then 999 when canonical.question ->> 'choices' = '4'$new$);
        execute replace(grading, $old$'questionNumber', grading_rows.question_number,$old$,
            $new$'questionNumber', grading_rows.question_number, 'answerType', grading_rows.question ->> 'answerType',$new$);
    end if;
end;
$migration$;

commit;
