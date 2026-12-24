-- Exports drawn on the server. Only the Netlify Functions use these tables: clients ask the functions.

create table public.export_jobs (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users (id) on delete cascade,
    -- No reference: the export stays when the album is deleted for good.
    album_id uuid not null,
    -- The requested revision, copied, because the album may be edited in the meantime.
    album_rev bigint not null,
    settings jsonb not null,
    -- Only the spreads that are exported.
    spreads jsonb not null,
    name text not null,
    format text not null check (format in ('jpeg', 'png')),
    quality real not null,
    status text not null default 'running' check (status in ('running', 'done', 'failed')),
    -- The run of the background function that works on it. Null between two runs.
    run_id uuid,
    runs integer not null default 0,
    -- Size of the ZIP file.
    bytes bigint,
    created_at timestamptz not null default now(),
    -- A run that is alive keeps this up to date.
    updated_at timestamptz not null default now(),
    -- When the job and its files are deleted.
    expires_at timestamptz not null default now() + interval '7 days'
);

create index export_jobs_album on public.export_jobs (owner_id, album_id);
create index export_jobs_expiry on public.export_jobs (expires_at);

-- One file in the ZIP: a page, or a whole spread.
create table public.export_items (
    job_id uuid not null references public.export_jobs (id) on delete cascade,
    position integer not null,
    spread_id text not null,
    side text check (side in ('left', 'right')),
    filename text not null,
    status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
    -- Counted before each attempt, so that a spread that crashes the function is given up at some point.
    attempts integer not null default 0,
    bytes bigint,
    primary key (job_id, position)
);

alter table public.export_jobs enable row level security;
alter table public.export_items enable row level security;

-- Supabase grants new tables to every role by default.
revoke all on public.export_jobs, public.export_items from anon, authenticated;
grant all on public.export_jobs, public.export_items to service_role;
