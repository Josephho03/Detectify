-- Detectify database: tables and access rules.
--
-- The app talks to Supabase straight from the browser, so these row level security
-- policies are what actually protects the data. Without them any logged-in user could
-- read everyone's scans or make themselves an admin.
--
-- Column types are inferred from the app's code. Compare with your live project before
-- running this there: existing tables are kept, but existing policies are not removed.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text,
  email text,
  bio text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.scan_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  media_type text not null check (media_type in ('IMAGE', 'VIDEO')),
  result text not null check (result in ('REAL', 'FAKE', 'SUSPICIOUS')),
  confidence numeric not null check (confidence between 0 and 100),
  created_at timestamptz not null default now()
);
create index if not exists scan_logs_user_created on public.scan_logs (user_id, created_at desc);

-- Runs as the owner so that policies on profiles can use it without recursion.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Users may edit their profile, but never their own role.
create or replace function public.protect_role() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if tg_op = 'INSERT' then
      new.role := 'user';
    else
      new.role := old.role;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists protect_role on public.profiles;
create trigger protect_role before insert or update on public.profiles
  for each row execute function public.protect_role();

alter table public.profiles enable row level security;
alter table public.scan_logs enable row level security;

drop policy if exists "v2 read own profile" on public.profiles;
create policy "v2 read own profile" on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists "v2 create own profile" on public.profiles;
create policy "v2 create own profile" on public.profiles for insert with check (id = auth.uid());
drop policy if exists "v2 update own profile" on public.profiles;
create policy "v2 update own profile" on public.profiles for update using (id = auth.uid() or public.is_admin());
drop policy if exists "v2 admins delete profiles" on public.profiles;
create policy "v2 admins delete profiles" on public.profiles for delete using (public.is_admin());

drop policy if exists "v2 read own scans" on public.scan_logs;
create policy "v2 read own scans" on public.scan_logs for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "v2 add own scans" on public.scan_logs;
create policy "v2 add own scans" on public.scan_logs for insert with check (user_id = auth.uid());

-- News and quizzes: everyone reads, admins write.
do $$
declare t text;
begin
  foreach t in array array['news', 'quiz_categories', 'quiz_questions'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists "v2 public read" on public.%I', t);
      execute format('create policy "v2 public read" on public.%I for select using (true)', t);
      execute format('drop policy if exists "v2 admin write" on public.%I', t);
      execute format('create policy "v2 admin write" on public.%I for all using (public.is_admin()) with check (public.is_admin())', t);
    end if;
  end loop;
end $$;
