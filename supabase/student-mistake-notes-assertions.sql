begin;
insert into public.omr_organizations(id, name) values ('notebook-org', 'Notebook QA');
insert into public.omr_exams(id, organization_id, title, payload, created_at, updated_at)
values ('notebook-exam', 'notebook-org', 'Exam', '{}', now(), now());
insert into public.omr_attempts(id, organization_id, exam_id, student_id, student_name, status, payload, started_at, finished_at)
values ('notebook-attempt', 'notebook-org', 'notebook-exam', 'student-a', 'A', 'completed', '{}', now(), now());

set local role service_role;
do $$
begin
    if has_table_privilege('anon', 'public.omr_student_mistake_notes', 'SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege('authenticated', 'public.omr_student_mistake_notes', 'SELECT,INSERT,UPDATE,DELETE')
       or has_table_privilege('service_role', 'public.omr_student_mistake_notes', 'DELETE,TRUNCATE') then
        raise exception 'Unexpected notebook table grants';
    end if;
    insert into public.omr_student_mistake_notes values ('notebook-org', 'student-a', 'notebook-attempt', 2, 'first', 1);
    begin
        insert into public.omr_student_mistake_notes values ('notebook-org', 'student-a', 'notebook-attempt', 2, 'other tab', 1);
        raise exception 'Duplicate note accepted';
    exception when unique_violation then null;
    end;
    update public.omr_student_mistake_notes set body = 'revised', revision = 2
     where attempt_id = 'notebook-attempt' and student_id = 'student-a' and revision = 1;
    if not found then raise exception 'Note update failed'; end if;
    update public.omr_student_mistake_notes set body = 'stale' where attempt_id = 'notebook-attempt' and revision = 1;
    if found then raise exception 'Stale writer won'; end if;
    if (select body from public.omr_student_mistake_notes where attempt_id = 'notebook-attempt') <> 'revised' then
        raise exception 'Revised note was lost';
    end if;
end $$;
reset role;
delete from public.omr_attempts where id = 'notebook-attempt';
do $$ begin
    if exists (select from public.omr_student_mistake_notes where attempt_id = 'notebook-attempt') then
        raise exception 'Orphan note after attempt removal';
    end if;
end $$;
rollback;
