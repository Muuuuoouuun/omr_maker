-- Students access notes through the signed student action after ownership and plan checks.
create table if not exists public.omr_student_mistake_notes (
    organization_id text not null,
    student_id text not null,
    attempt_id text not null references public.omr_attempts(id) on delete cascade,
    question_id integer not null check (question_id > 0),
    body text not null check (char_length(body) <= 1500),
    revision integer not null check (revision > 0),
    primary key (organization_id, student_id, attempt_id, question_id)
);
alter table public.omr_student_mistake_notes enable row level security;
alter table public.omr_student_mistake_notes force row level security;
revoke all on table public.omr_student_mistake_notes from public, anon, authenticated, service_role;
grant select, insert, update on table public.omr_student_mistake_notes to service_role;
