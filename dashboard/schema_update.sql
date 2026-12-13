-- Only run this if you ALREADY ran the first version of schema.sql.
-- (New projects: just run the current schema.sql instead.)

alter table clients add column if not exists report_email text;

alter table events drop constraint if exists events_type_check;
alter table events add constraint events_type_check check (type in
  ('missed_call','textback_sent','lead_captured','appointment_booked','ai_call_handled',
   'review_request_sent','reminder_sent','review_issue','happy_reply','review_5star'));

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

-- Admin-only pricing table (MRR / margin strip on the dashboard)
create table if not exists client_billing (
  client_id uuid primary key references clients(id) on delete cascade,
  plan text,
  monthly_price numeric not null default 0,
  est_cost numeric not null default 0,
  started_at date,
  ended_at date
);
alter table client_billing add column if not exists started_at date;
alter table client_billing add column if not exists ended_at date;
alter table client_billing enable row level security;
drop policy if exists "billing admin only" on client_billing;
create policy "billing admin only" on client_billing for all
  using (is_admin()) with check (is_admin());
-- Example: insert into client_billing (client_id, plan, monthly_price, est_cost) values ('<CLIENT UUID>', 'Growth', 749.95, 35);

-- Set where each client's monthly report goes:
--   update clients set report_email = 'owner@clientbusiness.com' where name = 'Gateway Plumbing';
