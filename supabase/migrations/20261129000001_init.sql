-- DisasterWatch AI — core schema (Phase 2)
-- Applies to Supabase Postgres (PostGIS available as an extension).

create extension if not exists postgis;

-- ---------------------------------------------------------------- enums
create type hazard_type as enum (
  'earthquake','flood','tropical_cyclone','hurricane_typhoon','wildfire','volcano','landslide',
  'tsunami','severe_weather','tornado','drought','extreme_heat','extreme_cold','other'
);
create type severity_level as enum ('critical','high','moderate','low','unknown');
create type incident_status as enum ('active','resolved','unknown');
create type verification_status as enum ('official','provider_reported','preliminary');

-- ---------------------------------------------------------------- providers + health
create table providers (
  id                     text primary key check (id ~ '^[a-z0-9_]{2,32}$'),
  name                   text not null,
  homepage               text,
  kind                   text not null default 'incidents' check (kind in ('incidents','layer')),
  hazards                hazard_type[] not null default '{}',
  enabled                boolean not null default true,
  poll_interval_seconds  integer not null default 300 check (poll_interval_seconds between 60 and 86400),
  last_attempt_at        timestamptz,
  last_success_at        timestamptz,
  last_error             text,
  last_error_at          timestamptz,
  consecutive_failures   integer not null default 0,
  last_duration_ms       integer,
  last_event_count       integer,
  next_run_at            timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

insert into providers (id, name, homepage, kind, hazards, poll_interval_seconds) values
  ('usgs',  'USGS Earthquake Hazards Program', 'https://earthquake.usgs.gov/', 'incidents', '{earthquake}', 120),
  ('gdacs', 'GDACS (UN / European Commission)', 'https://www.gdacs.org/', 'incidents',
            '{earthquake,tropical_cyclone,flood,volcano,drought,wildfire,tsunami}', 600),
  ('firms', 'NASA FIRMS active fire detections', 'https://firms.modaps.eosdis.nasa.gov/', 'layer', '{wildfire}', 900);

-- ---------------------------------------------------------------- events
create table disaster_events (
  id                   text primary key,                       -- "<provider>:<provider_event_id>"
  provider_id          text not null references providers(id),
  provider_event_id    text not null check (length(provider_event_id) between 1 and 200),
  title                text not null check (length(title) between 1 and 500),
  description          text not null default '' check (length(description) <= 10000),
  hazard_type          hazard_type not null,
  severity             severity_level not null default 'unknown',
  severity_basis       text not null,
  severity_detail      text,
  status               incident_status not null default 'unknown',
  status_basis         text not null,
  country              text,
  region               text,
  location_name        text not null,
  latitude             double precision not null check (latitude between -90 and 90),
  longitude            double precision not null check (longitude between -180 and 180),
  geom                 geography(Point, 4326)
                         generated always as (st_setsrid(st_makepoint(longitude, latitude), 4326)::geography) stored,
  magnitude            real,
  depth_km             real,
  event_timestamp      timestamptz not null,                   -- when the hazard occurred / began
  source_updated_at    timestamptz not null,                   -- last update reported by the source
  ingested_at          timestamptz not null default now(),     -- first ingestion by this app
  updated_at           timestamptz not null default now(),     -- last content change applied by this app
  source_url           text not null check (source_url ~ '^https?://'),
  verification_status  verification_status not null,
  data_quality         text not null check (data_quality in ('ok','partial')),
  duplicate_of         text references disaster_events(id) on delete set null,
  raw_payload          jsonb not null,
  content_hash         text not null,
  ai_summary           text,
  ai_summary_version   text,
  unique (provider_id, provider_event_id),
  check (id = provider_id || ':' || provider_event_id)
);

create index disaster_events_geom_idx        on disaster_events using gist (geom);
create index disaster_events_time_idx        on disaster_events (event_timestamp desc);
create index disaster_events_hazard_time_idx on disaster_events (hazard_type, event_timestamp desc);
create index disaster_events_severity_idx    on disaster_events (severity);
create index disaster_events_active_idx      on disaster_events (event_timestamp desc) where status = 'active' and duplicate_of is null;
create index disaster_events_provider_idx    on disaster_events (provider_id, status);
create index disaster_events_dup_idx         on disaster_events (duplicate_of) where duplicate_of is not null;

-- ---------------------------------------------------------------- change history (incident timeline source)
create table disaster_event_history (
  id                 bigserial primary key,
  event_id           text not null references disaster_events(id) on delete cascade,
  recorded_at        timestamptz not null default now(),
  change_type        text not null check (change_type in ('created','updated')),
  changed_fields     text[] not null default '{}',
  severity           severity_level not null,
  status             incident_status not null,
  magnitude          real,
  title              text not null,
  source_updated_at  timestamptz not null
);
create index disaster_event_history_event_idx on disaster_event_history (event_id, recorded_at);

create or replace function record_event_history() returns trigger
language plpgsql as $$
declare
  changed text[] := '{}';
begin
  if tg_op = 'INSERT' then
    insert into disaster_event_history (event_id, change_type, severity, status, magnitude, title, source_updated_at)
    values (new.id, 'created', new.severity, new.status, new.magnitude, new.title, new.source_updated_at);
    return new;
  end if;
  if new.severity          is distinct from old.severity          then changed := array_append(changed, 'severity'); end if;
  if new.status            is distinct from old.status            then changed := array_append(changed, 'status'); end if;
  if new.magnitude         is distinct from old.magnitude         then changed := array_append(changed, 'magnitude'); end if;
  if new.title             is distinct from old.title             then changed := array_append(changed, 'title'); end if;
  if new.description       is distinct from old.description       then changed := array_append(changed, 'description'); end if;
  if new.latitude is distinct from old.latitude or new.longitude is distinct from old.longitude then changed := array_append(changed, 'location'); end if;
  if new.depth_km          is distinct from old.depth_km          then changed := array_append(changed, 'depth_km'); end if;
  if new.verification_status is distinct from old.verification_status then changed := array_append(changed, 'verification_status'); end if;
  if cardinality(changed) > 0 then
    insert into disaster_event_history (event_id, change_type, changed_fields, severity, status, magnitude, title, source_updated_at)
    values (new.id, 'updated', changed, new.severity, new.status, new.magnitude, new.title, new.source_updated_at);
  end if;
  return new;
end $$;

create trigger disaster_events_history
  after insert or update on disaster_events
  for each row execute function record_event_history();

-- ---------------------------------------------------------------- ingestion runs + audit log
create table ingestion_runs (
  id            bigserial primary key,
  provider_id   text not null references providers(id),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  ok            boolean,
  fetched       integer,
  rejected      integer,
  inserted      integer,
  updated       integer,
  unchanged     integer,
  resolved      integer,
  error         text,
  duration_ms   integer
);
create index ingestion_runs_provider_idx on ingestion_runs (provider_id, started_at desc);

create table audit_log (
  id           bigserial primary key,
  occurred_at  timestamptz not null default now(),
  actor        text not null default current_user,
  action       text not null,
  entity       text not null,
  entity_id    text,
  details      jsonb not null default '{}'
);
create index audit_log_time_idx on audit_log (occurred_at desc);

create or replace function audit_changes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'providers' then
    -- Health columns change on every run; only audit configuration changes.
    if tg_op = 'UPDATE' and new.enabled is not distinct from old.enabled
       and new.poll_interval_seconds is not distinct from old.poll_interval_seconds then
      return new;
    end if;
  end if;
  insert into audit_log (action, entity, entity_id, details)
  values (lower(tg_op), tg_table_name,
          coalesce((case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end)->>'id', null),
          case when tg_op = 'UPDATE' then jsonb_build_object('enabled', new.enabled, 'poll_interval_seconds', new.poll_interval_seconds)
               when tg_op = 'DELETE' then jsonb_build_object('title', to_jsonb(old)->>'title')
               else '{}'::jsonb end);
  return coalesce(new, old);
end $$;

create trigger providers_audit after update or delete on providers
  for each row execute function audit_changes();
create trigger disaster_events_audit after delete on disaster_events
  for each row execute function audit_changes();

-- ---------------------------------------------------------------- ingestion RPCs (service role only)
-- Upserts a batch; rows whose content_hash is unchanged are skipped entirely
-- (no write, no realtime event, no history row).
create or replace function ingest_events(p_events jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_total int := jsonb_array_length(p_events);
  v_ins int := 0;
  v_upd int := 0;
begin
  with incoming as (
    select * from jsonb_to_recordset(p_events) as x(
      id text, provider_id text, provider_event_id text, title text, description text,
      hazard_type hazard_type, severity severity_level, severity_basis text, severity_detail text,
      status incident_status, status_basis text, country text, region text, location_name text,
      latitude double precision, longitude double precision, magnitude real, depth_km real,
      event_timestamp timestamptz, source_updated_at timestamptz, source_url text,
      verification_status verification_status, data_quality text, raw_payload jsonb, content_hash text)
  ), up as (
    insert into disaster_events as d (
      id, provider_id, provider_event_id, title, description, hazard_type, severity, severity_basis, severity_detail,
      status, status_basis, country, region, location_name, latitude, longitude, magnitude, depth_km,
      event_timestamp, source_updated_at, source_url, verification_status, data_quality, raw_payload, content_hash)
    select id, provider_id, provider_event_id, title, coalesce(description, ''), hazard_type, severity, severity_basis, severity_detail,
      status, status_basis, country, region, location_name, latitude, longitude, magnitude, depth_km,
      event_timestamp, source_updated_at, source_url, verification_status, data_quality, raw_payload, content_hash
    from incoming
    on conflict (provider_id, provider_event_id) do update set
      title = excluded.title, description = excluded.description, hazard_type = excluded.hazard_type,
      severity = excluded.severity, severity_basis = excluded.severity_basis, severity_detail = excluded.severity_detail,
      status = excluded.status, status_basis = excluded.status_basis, country = excluded.country, region = excluded.region,
      location_name = excluded.location_name, latitude = excluded.latitude, longitude = excluded.longitude,
      magnitude = excluded.magnitude, depth_km = excluded.depth_km, event_timestamp = excluded.event_timestamp,
      source_updated_at = excluded.source_updated_at, source_url = excluded.source_url,
      verification_status = excluded.verification_status, data_quality = excluded.data_quality,
      raw_payload = excluded.raw_payload, content_hash = excluded.content_hash, updated_at = now(),
      ai_summary = null, ai_summary_version = null          -- invalidate cached AI text on source change
    where d.content_hash is distinct from excluded.content_hash
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted) into v_ins, v_upd from up;

  perform link_duplicate_quakes();
  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'unchanged', v_total - v_ins - v_upd);
end $$;

-- Cross-provider earthquake dedup: a GDACS quake matching a USGS quake
-- (≤150 km, ≤20 min, |ΔM| ≤ 0.7) is linked to it. Order-independent.
create or replace function link_duplicate_quakes() returns integer
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  with m as (
    select g.id as gid,
      (select u.id from disaster_events u
        where u.provider_id = 'usgs' and u.hazard_type = 'earthquake' and u.duplicate_of is null
          and u.event_timestamp between g.event_timestamp - interval '20 minutes' and g.event_timestamp + interval '20 minutes'
          and st_dwithin(u.geom, g.geom, 150000)
          and (u.magnitude is null or g.magnitude is null or abs(u.magnitude - g.magnitude) <= 0.7)
        order by st_distance(u.geom, g.geom) limit 1) as uid
    from disaster_events g
    where g.provider_id = 'gdacs' and g.hazard_type = 'earthquake' and g.duplicate_of is null
      and g.event_timestamp > now() - interval '30 days'
  )
  update disaster_events d set duplicate_of = m.uid from m where d.id = m.gid and m.uid is not null;
  get diagnostics v = row_count;
  return v;
end $$;

-- After a complete successful fetch: active events the provider no longer lists are resolved.
create or replace function resolve_missing_events(p_provider text, p_seen_ids text[]) returns integer
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  update disaster_events
     set status = 'resolved',
         status_basis = 'No longer listed in the provider''s current-events feed',
         updated_at = now()
   where provider_id = p_provider and status = 'active' and not (id = any(p_seen_ids));
  get diagnostics v = row_count;
  return v;
end $$;

-- ---------------------------------------------------------------- read RPCs (public)
create or replace function search_disasters(
  p_hazards     hazard_type[]    default null,
  p_severities  severity_level[] default null,
  p_providers   text[]           default null,
  p_status      incident_status  default null,
  p_from        timestamptz      default null,
  p_to          timestamptz      default null,
  p_q           text             default null,
  p_area        text             default null,
  p_bbox        double precision[] default null,   -- [west, south, east, north]; west > east crosses the antimeridian
  p_lat         double precision default null,
  p_lon         double precision default null,
  p_radius_km   double precision default null,
  p_sort        text             default 'recent',
  p_limit       integer          default 500,
  p_offset      integer          default 0
) returns table (event jsonb, distance_km double precision, total_count bigint)
language sql stable set search_path = public as $$
  with origin as (
    select case when p_lat is not null and p_lon is not null
                then st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography end as g
  ), f as (
    select e.*, case when o.g is not null then st_distance(e.geom, o.g) / 1000 end as dist
    from disaster_events e cross join origin o
    where e.duplicate_of is null
      and (p_hazards is null or e.hazard_type = any(p_hazards))
      and (p_severities is null or e.severity = any(p_severities))
      and (p_providers is null or e.provider_id = any(p_providers))
      and (p_status is null or e.status = p_status)
      and (p_from is null or e.event_timestamp >= p_from)
      and (p_to is null or e.event_timestamp <= p_to)
      and (p_q is null or (e.title || ' ' || e.location_name || ' ' || coalesce(e.country, '')) ilike '%' || p_q || '%')
      and (p_area is null or e.country = p_area or e.region = p_area)
      and (p_bbox is null or (
            e.latitude between p_bbox[2] and p_bbox[4] and
            case when p_bbox[1] <= p_bbox[3] then e.longitude between p_bbox[1] and p_bbox[3]
                 else e.longitude >= p_bbox[1] or e.longitude <= p_bbox[3] end))
      and (p_radius_km is null or o.g is null or st_dwithin(e.geom, o.g, p_radius_km * 1000))
  )
  select
    (to_jsonb(f) - 'geom' - 'raw_payload' - 'content_hash' - 'dist')
      || jsonb_build_object('also_reported_by', coalesce((
           select jsonb_agg(jsonb_build_object('providerId', d.provider_id, 'url', d.source_url,
                                               'note', d.provider_id || ': ' || d.severity || ' alert' ||
                                                       coalesce(' — ' || d.severity_detail, '')))
           from disaster_events d where d.duplicate_of = f.id), '[]'::jsonb)),
    f.dist,
    count(*) over ()
  from f
  order by
    case when p_sort = 'nearest' then f.dist end asc nulls last,
    case when p_sort = 'severity' then
      case f.severity when 'critical' then 4 when 'high' then 3 when 'moderate' then 2 when 'low' then 1 else 0 end end desc nulls last,
    f.event_timestamp desc
  limit least(greatest(p_limit, 1), 1000) offset greatest(p_offset, 0);
$$;

create or replace function disaster_statistics(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language sql stable set search_path = public as $$
  with f as (
    select * from disaster_events
    where duplicate_of is null
      and (p_from is null or event_timestamp >= p_from)
      and (p_to is null or event_timestamp <= p_to)
  )
  select jsonb_build_object(
    'total',        (select count(*) from f),
    'active',       (select count(*) from f where status = 'active'),
    'last24h',      (select count(*) from f where event_timestamp > now() - interval '24 hours'),
    'bySeverity',   coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) n from f group by 1) s), '{}'::jsonb),
    'byHazard',     coalesce((select jsonb_object_agg(hazard_type, n) from (select hazard_type, count(*) n from f group by 1) s), '{}'::jsonb),
    'byProvider',   coalesce((select jsonb_object_agg(provider_id, n) from (select provider_id, count(*) n from f group by 1) s), '{}'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- retention
-- Incidents and their history are retained indefinitely (historical record).
-- Operational logs are pruned.
create or replace function prune_operational_logs() returns void
language sql security definer set search_path = public as $$
  delete from ingestion_runs where started_at < now() - interval '30 days';
  delete from audit_log where occurred_at < now() - interval '365 days';
$$;

-- ---------------------------------------------------------------- row-level security
alter table providers              enable row level security;
alter table disaster_events        enable row level security;
alter table disaster_event_history enable row level security;
alter table ingestion_runs         enable row level security;
alter table audit_log              enable row level security;

-- Public, read-only access to published hazard data. No insert/update/delete
-- policies exist, so only the service role (which bypasses RLS) can write.
create policy "public read providers" on providers              for select to anon, authenticated using (true);
create policy "public read events"    on disaster_events        for select to anon, authenticated using (true);
create policy "public read history"   on disaster_event_history for select to anon, authenticated using (true);
-- ingestion_runs and audit_log: no policies → invisible to anon/authenticated.

revoke all on function ingest_events(jsonb)                    from public, anon, authenticated;
revoke all on function link_duplicate_quakes()                 from public, anon, authenticated;
revoke all on function resolve_missing_events(text, text[])    from public, anon, authenticated;
revoke all on function prune_operational_logs()                from public, anon, authenticated;
revoke all on function audit_changes()                         from public, anon, authenticated;
grant execute on function ingest_events(jsonb)                 to service_role;
grant execute on function link_duplicate_quakes()              to service_role;
grant execute on function resolve_missing_events(text, text[]) to service_role;
grant execute on function prune_operational_logs()             to service_role;
grant execute on function search_disasters(hazard_type[], severity_level[], text[], incident_status, timestamptz, timestamptz, text, text, double precision[], double precision, double precision, double precision, text, integer, integer) to anon, authenticated, service_role;
grant execute on function disaster_statistics(timestamptz, timestamptz) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- realtime
-- Clients subscribe to changes and re-query through the API.
alter publication supabase_realtime add table disaster_events, providers;
