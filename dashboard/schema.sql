create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  avg_job_value numeric not null default 300,
  report_email text,
  created_at timestamptz not null default now()
);

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  type text not null check (type in
    ('missed_call','textback_sent','lead_captured','appointment_booked','ai_call_handled',
     'review_request_sent','reminder_sent','review_issue','happy_reply','review_5star')),
  phone text,
  summary text,
  created_at timestamptz not null default now()
);
create index if not exists events_client_time on events (client_id, created_at desc);

-- role = 'admin' (you) or 'client' (a customer who sees only their own data)
create table if not exists profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'client' check (role in ('admin','client')),
  client_id uuid references clients(id) on delete set null
);

alter table clients  enable row level security;
alter table events   enable row level security;
alter table profiles enable row level security;

create or replace function is_admin() returns boolean
language sql security definer stable as $$
  select exists (select 1 from profiles where user_id = auth.uid() and role = 'admin');
$$;

create or replace function my_client() returns uuid
language sql security definer stable as $$
  select client_id from profiles where user_id = auth.uid();
$$;

drop policy if exists "own profile" on profiles;
create policy "own profile" on profiles for select using (user_id = auth.uid());

drop policy if exists "clients read" on clients;
create policy "clients read" on clients for select
  using (is_admin() or id = my_client());
drop policy if exists "clients admin write" on clients;
create policy "clients admin write" on clients for all
  using (is_admin()) with check (is_admin());

drop policy if exists "events read" on events;
create policy "events read" on events for select
  using (is_admin() or client_id = my_client());
drop policy if exists "events admin write" on events;
create policy "events admin write" on events for all
  using (is_admin()) with check (is_admin());

-- Your pricing and costs. ADMIN ONLY so clients can never see your margins.
create table if not exists client_billing (
  client_id uuid primary key references clients(id) on delete cascade,
  plan text,
  monthly_price numeric not null default 0,
  est_cost numeric not null default 0,
  started_at date,   -- when the client began paying (drives MRR history)
  ended_at date      -- set when a client cancels (removes them from MRR)
);
alter table client_billing enable row level security;
drop policy if exists "billing admin only" on client_billing;
create policy "billing admin only" on client_billing for all
  using (is_admin()) with check (is_admin());
-- Example: insert into client_billing (client_id, plan, monthly_price, est_cost) values ('<CLIENT UUID>', 'Growth', 549.95, 35);

-- n8n / Vapi insert events using the service_role key, which bypasses these policies.
-- NEVER put the service_role key in the website. Only the anon key goes in config.js.

-- Monthly report numbers for last calendar month, used by the n8n ROI report workflow.
create or replace function monthly_report()
returns table (client_name text, report_email text, month_label text, missed_calls bigint,
  textbacks bigint, leads bigint, appointments bigint, reviews_requested bigint,
  reminders bigint, est_revenue numeric)
language sql security definer as $$
  select c.name, c.report_email,
    trim(to_char(date_trunc('month', now()) - interval '1 month', 'FMMonth YYYY')),
    count(*) filter (where e.type = 'missed_call'),
    count(*) filter (where e.type = 'textback_sent'),
    count(*) filter (where e.type = 'lead_captured'),
    count(*) filter (where e.type = 'appointment_booked'),
    count(*) filter (where e.type = 'review_request_sent'),
    count(*) filter (where e.type = 'reminder_sent'),
    (count(*) filter (where e.type = 'appointment_booked')) * c.avg_job_value
  from clients c
  left join events e on e.client_id = c.id
    and e.created_at >= date_trunc('month', now()) - interval '1 month'
    and e.created_at <  date_trunc('month', now())
  group by c.id;
$$;
revoke execute on function monthly_report() from public, anon, authenticated;
grant execute on function monthly_report() to service_role;

-- Table access for logged-in users and n8n (row-level security still limits which rows).
grant usage on schema public to authenticated, service_role;
grant select on clients, events, profiles, client_billing to authenticated;
grant insert, update, delete on clients, events, client_billing to authenticated;
grant all on clients, events, profiles, client_billing to service_role;

-- After creating your login (Authentication > Users > Add user), make yourself admin:
--   insert into profiles (user_id, role) values ('<YOUR USER UUID>', 'admin');
-- For a client login:
--   insert into profiles (user_id, role, client_id) values ('<USER UUID>', 'client', '<CLIENT UUID>');
