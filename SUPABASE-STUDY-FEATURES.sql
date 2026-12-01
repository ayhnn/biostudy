-- BioStudy study features: lesson progress, private exam history, and sectioned course PDFs.
-- Applied to the connected Supabase project on 2026-12-01.
-- Safe to run again: all statements are additive or idempotent.

alter table public.course_resources
  add column if not exists section text not null default 'General';

create index if not exists course_resources_course_section_idx
  on public.course_resources (course_id, section, created_at desc);

create table if not exists public.study_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null,
  section text not null default 'General',
  item_type text not null check (item_type in ('lesson','resource')),
  item_id text not null,
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  last_position integer not null default 0 check (last_position >= 0),
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, course_id, section, item_type, item_id)
);

create index if not exists study_progress_user_updated_idx
  on public.study_progress (user_id, updated_at desc);
alter table public.study_progress enable row level security;
revoke all on table public.study_progress from anon, authenticated;
grant select, insert, update, delete on table public.study_progress to authenticated;

drop policy if exists "BioStudy progress select own" on public.study_progress;
create policy "BioStudy progress select own"
  on public.study_progress for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "BioStudy progress insert own" on public.study_progress;
create policy "BioStudy progress insert own"
  on public.study_progress for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "BioStudy progress update own" on public.study_progress;
create policy "BioStudy progress update own"
  on public.study_progress for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "BioStudy progress delete own" on public.study_progress;
create policy "BioStudy progress delete own"
  on public.study_progress for delete to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null,
  exam_id text not null default 'ecology-lab-40',
  correct_count integer not null default 0 check (correct_count >= 0),
  objective_total integer not null default 0 check (objective_total >= 0),
  answered_count integer not null default 0 check (answered_count >= 0),
  question_total integer not null default 0 check (question_total >= 0),
  score_percent numeric(5,2) not null default 0 check (score_percent between 0 and 100),
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  created_at timestamptz not null default now()
);

create index if not exists exam_attempts_user_created_idx
  on public.exam_attempts (user_id, created_at desc);
alter table public.exam_attempts enable row level security;
revoke all on table public.exam_attempts from anon, authenticated;
grant select, insert on table public.exam_attempts to authenticated;

drop policy if exists "BioStudy attempts read own" on public.exam_attempts;
create policy "BioStudy attempts read own"
  on public.exam_attempts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "BioStudy attempts insert own" on public.exam_attempts;
create policy "BioStudy attempts insert own"
  on public.exam_attempts for insert to authenticated
  with check (user_id = (select auth.uid()));

-- Cover the ownership foreign keys used by admin management queries.
create index if not exists course_resources_uploaded_by_idx
  on public.course_resources (uploaded_by);
create index if not exists question_bank_created_by_idx
  on public.question_bank (created_by);
