-- BioStudy Supabase schema
-- Run this entire file in Supabase Dashboard > SQL Editor.
-- Then promote your own account to admin using the instruction at the end.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role text not null default 'student' check (role in ('student','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_biostudy_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', ''),
    'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_biostudy on auth.users;
create trigger on_auth_user_created_biostudy
  after insert on auth.users
  for each row execute function public.handle_new_biostudy_user();

create or replace function public.is_biostudy_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create table if not exists public.study_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id text not null default '',
  title text not null,
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists study_notes_user_updated_idx
  on public.study_notes (user_id, updated_at desc);

create table if not exists public.course_resources (
  id uuid primary key default gen_random_uuid(),
  course_id text not null,
  title text not null,
  description text not null default '',
  file_path text not null,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists course_resources_course_idx
  on public.course_resources (course_id, created_at desc);

create table if not exists public.question_bank (
  id uuid primary key default gen_random_uuid(),
  course_id text not null,
  question_type text not null default 'Short answer',
  question text not null,
  answer text not null,
  choices jsonb not null default '[]'::jsonb,
  correct_answer text not null default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists question_bank_course_idx
  on public.question_bank (course_id, created_at desc);

-- Enable row-level security on every exposed table.
alter table public.profiles enable row level security;
alter table public.study_notes enable row level security;
alter table public.course_resources enable row level security;
alter table public.question_bank enable row level security;

-- Remove broad defaults and grant only the operations the app needs.
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.study_notes from anon, authenticated;
revoke all on table public.course_resources from anon, authenticated;
revoke all on table public.question_bank from anon, authenticated;

grant select, update (display_name) on table public.profiles to authenticated;
grant select, insert, update, delete on table public.study_notes to authenticated;
grant select on table public.course_resources to authenticated;
grant insert, update, delete on table public.course_resources to authenticated;
grant select on table public.question_bank to authenticated;
grant insert, update, delete on table public.question_bank to authenticated;

-- Profiles: students can read/update only their own display name; admins can inspect all.
drop policy if exists "BioStudy profile read own or admin" on public.profiles;
create policy "BioStudy profile read own or admin"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_biostudy_admin()));
drop policy if exists "BioStudy profile update own" on public.profiles;
create policy "BioStudy profile update own"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Private notes: each student can access only their own records.
drop policy if exists "BioStudy notes select own" on public.study_notes;
create policy "BioStudy notes select own" on public.study_notes
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "BioStudy notes insert own" on public.study_notes;
create policy "BioStudy notes insert own" on public.study_notes
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "BioStudy notes update own" on public.study_notes;
create policy "BioStudy notes update own" on public.study_notes
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists "BioStudy notes delete own" on public.study_notes;
create policy "BioStudy notes delete own" on public.study_notes
  for delete to authenticated using (user_id = (select auth.uid()));

-- Course resources and question bank are readable by signed-in students.
-- Only users whose profiles.role is 'admin' can change shared content.
drop policy if exists "BioStudy resources read authenticated" on public.course_resources;
create policy "BioStudy resources read authenticated" on public.course_resources
  for select to authenticated using (true);
drop policy if exists "BioStudy resources admin insert" on public.course_resources;
create policy "BioStudy resources admin insert" on public.course_resources
  for insert to authenticated with check ((select public.is_biostudy_admin()) and uploaded_by = (select auth.uid()));
drop policy if exists "BioStudy resources admin update" on public.course_resources;
create policy "BioStudy resources admin update" on public.course_resources
  for update to authenticated using ((select public.is_biostudy_admin()))
  with check ((select public.is_biostudy_admin()));
drop policy if exists "BioStudy resources admin delete" on public.course_resources;
create policy "BioStudy resources admin delete" on public.course_resources
  for delete to authenticated using ((select public.is_biostudy_admin()));

drop policy if exists "BioStudy questions read authenticated" on public.question_bank;
create policy "BioStudy questions read authenticated" on public.question_bank
  for select to authenticated using (true);
drop policy if exists "BioStudy questions admin insert" on public.question_bank;
create policy "BioStudy questions admin insert" on public.question_bank
  for insert to authenticated with check ((select public.is_biostudy_admin()) and created_by = (select auth.uid()));
drop policy if exists "BioStudy questions admin update" on public.question_bank;
create policy "BioStudy questions admin update" on public.question_bank
  for update to authenticated using ((select public.is_biostudy_admin()))
  with check ((select public.is_biostudy_admin()));
drop policy if exists "BioStudy questions admin delete" on public.question_bank;
create policy "BioStudy questions admin delete" on public.question_bank
  for delete to authenticated using ((select public.is_biostudy_admin()));

-- Private PDF bucket. The browser receives only short-lived signed download URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('course-resources', 'course-resources', false, 20971520, array['application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = 20971520,
  allowed_mime_types = array['application/pdf'];

drop policy if exists "BioStudy resources files read authenticated" on storage.objects;
create policy "BioStudy resources files read authenticated"
  on storage.objects for select to authenticated
  using (bucket_id = 'course-resources');
drop policy if exists "BioStudy resources files admin insert" on storage.objects;
create policy "BioStudy resources files admin insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'course-resources' and (select public.is_biostudy_admin()));
drop policy if exists "BioStudy resources files admin update" on storage.objects;
create policy "BioStudy resources files admin update"
  on storage.objects for update to authenticated
  using (bucket_id = 'course-resources' and (select public.is_biostudy_admin()))
  with check (bucket_id = 'course-resources' and (select public.is_biostudy_admin()));
drop policy if exists "BioStudy resources files admin delete" on storage.objects;
create policy "BioStudy resources files admin delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'course-resources' and (select public.is_biostudy_admin()));

-- After you create your own account, replace the email below and run:
-- update public.profiles
-- set role = 'admin'
-- where id = (select id from auth.users where email = 'YOUR_EMAIL@example.com');
