-- Importing from Google Photos on the server. Only the Netlify Functions use these tables: they hold
-- access to a Google account, so clients can't even read their own rows.

-- The tokens are encrypted by the functions. The key is not in the database.
create table public.google_connections (
    owner_id uuid primary key references auth.users (id) on delete cascade,
    access_token text not null,
    expires_at timestamptz not null,
    -- Google only sends it when the user gives access for the first time.
    refresh_token text,
    updated_at timestamptz not null default now()
);

create table public.import_jobs (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users (id) on delete cascade,
    -- The session of the Google Photos picker.
    session_id text not null,
    status text not null default 'running' check (status in ('running', 'done')),
    -- The run of the background function that works on it. Null between two runs.
    run_id uuid,
    -- How many runs there were. One is enough unless there are many photos.
    runs integer not null default 0,
    created_at timestamptz not null default now(),
    -- A run that is alive keeps this up to date.
    updated_at timestamptz not null default now(),
    unique (owner_id, session_id)
);

create table public.import_items (
    job_id uuid not null references public.import_jobs (id) on delete cascade,
    -- ID of the photo at Google.
    id text not null,
    position integer not null,
    filename text not null,
    taken_at timestamptz,
    status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
    -- Counted before each attempt, so that a photo that crashes the function is given up at some point.
    attempts integer not null default 0,
    asset_id text,
    mime_type text,
    width integer,
    height integer,
    primary key (job_id, id)
);

alter table public.google_connections enable row level security;
alter table public.import_jobs enable row level security;
alter table public.import_items enable row level security;

-- Supabase grants new tables to every role by default.
revoke all on public.google_connections, public.import_jobs, public.import_items from anon, authenticated;
grant all on public.google_connections, public.import_jobs, public.import_items to service_role;
