-- Run this whole file in the Supabase SQL editor. Safe to run again.
create extension if not exists vector;

create table if not exists place_notes (
  id uuid primary key default gen_random_uuid(),
  place_id text,
  name text not null,
  city text,
  area text,
  category text,
  note text not null,
  vibe_tags text[],
  liked boolean,
  embedding vector(1536),
  created_at timestamptz default now()
);

-- Telemetry. type is one of: chat, tool_call, feedback, voice_summary, transcription.
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  session_id text,
  type text,
  payload jsonb,
  latency_ms int,
  created_at timestamptz default now()
);

create index if not exists events_type_created on events (type, created_at);
create index if not exists place_notes_place_id on place_notes (place_id);

-- Lock the tables to the server: the browser's anon key gets no access, the service-role key bypasses RLS.
alter table place_notes enable row level security;
alter table events enable row level security;

-- RAG retrieval. <=> is cosine distance. Notes without a city match any city.
-- A plain scan is exact and fast for a few thousand notes; add an hnsw index beyond that.
create or replace function match_notes(query_embedding vector(1536), match_count int, filter_city text default null)
returns table (id uuid, name text, note text, liked boolean, similarity float, embedding vector(1536))
language sql stable set search_path = public as $$
  select n.id, n.name, n.note, n.liked, 1 - (n.embedding <=> query_embedding), n.embedding
  from place_notes n
  where n.embedding is not null and (filter_city is null or n.city is null or lower(n.city) = lower(filter_city))
  order by n.embedding <=> query_embedding
  limit match_count;
$$;

-- Numbers for your resume and README (read them from the SQL editor).
-- Eval runs use session ids starting with "eval" and are left out, so these only count real use.
-- security_invoker makes the views obey the row level security above.
create or replace view queries_per_day with (security_invoker = true) as
  select date_trunc('day', created_at)::date as day, count(*) as queries
  from events where type = 'chat' and coalesce(session_id, '') not like 'eval%' group by 1 order by 1;

create or replace view feedback_summary with (security_invoker = true) as
  select count(*) filter (where (payload->>'liked')::boolean is true) as thumbs_up,
         count(*) filter (where (payload->>'liked')::boolean is false) as thumbs_down,
         count(*) as total_feedback
  from events where type = 'feedback' and payload->>'kind' = 'feedback';

create or replace view latency_summary with (security_invoker = true) as
  select round(avg(latency_ms)) as avg_ms,
         percentile_cont(0.5) within group (order by latency_ms) as p50_ms,
         percentile_cont(0.9) within group (order by latency_ms) as p90_ms
  from events where type = 'chat' and latency_ms is not null and coalesce(session_id, '') not like 'eval%';

create or replace view distinct_users with (security_invoker = true) as
  select count(distinct session_id) as sessions from events where type = 'chat' and coalesce(session_id, '') not like 'eval%';

create or replace view tool_summary with (security_invoker = true) as
  select payload->>'tool' as tool, payload->>'source' as source, count(*) as calls,
         count(*) filter (where payload->>'ok' = 'false') as errors,
         percentile_cont(0.5) within group (order by latency_ms) as p50_ms,
         percentile_cont(0.9) within group (order by latency_ms) as p90_ms
  from events where type = 'tool_call' and coalesce(session_id, '') not like 'eval%' group by 1, 2 order by 1, 2;

create or replace view grounding_summary with (security_invoker = true) as
  select count(*) as replies_with_claims,
         sum((payload->'grounding'->>'grounded')::int) as grounded_claims,
         sum((payload->'grounding'->>'total')::int) as total_claims,
         round(100.0 * sum((payload->'grounding'->>'grounded')::int) / nullif(sum((payload->'grounding'->>'total')::int), 0), 1) as grounded_pct
  from events where type = 'chat' and (payload->'grounding'->>'total')::int > 0 and coalesce(session_id, '') not like 'eval%';

-- The server key needs explicit access in projects that do not expose new tables automatically.
grant all on place_notes, events to service_role;
grant select on queries_per_day, feedback_summary, latency_summary, distinct_users, tool_summary, grounding_summary to service_role;
grant execute on function match_notes to service_role;
