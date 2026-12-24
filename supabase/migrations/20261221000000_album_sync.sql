-- Albums and asset metadata, readable only by their owner, and only while the owner's email address
-- is on the allow-list. Clients never write to a table: every write goes through a function below.

-- ─── Allow-list ─────────────────────────────────────────────────────

create table public.allowed_emails (
    email text primary key check (email = lower(trim(email))),
    created_at timestamptz not null default now()
);

comment on table public.allowed_emails is
    'Google accounts that may use the server. Edit it in the Supabase dashboard. Clients cannot read it.';

-- Reads the user's record instead of the token, so removing an address takes effect at once.
-- Accounts with any other way to sign in are refused: with a password, somebody could register an
-- allowed address that is not theirs if email sign-up were ever switched on.
create function public.is_allowed() returns boolean
    language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1
        from auth.users u
        join public.allowed_emails a on a.email = lower(u.email)
        where u.id = auth.uid()
          and u.email_confirmed_at is not null
          and u.raw_app_meta_data -> 'providers' = '["google"]'::jsonb
    );
$$;

-- ─── Tables ─────────────────────────────────────────────────────────

-- IDs are made up by clients, so they are only unique per owner. That way nobody can block or
-- detect somebody else's ID.
create table public.albums (
    owner_id uuid not null references auth.users (id) on delete cascade,
    id uuid not null,
    name text not null,
    data jsonb not null check (jsonb_typeof(data) = 'object'),
    -- Goes up by one with every change, including deletion.
    rev bigint not null default 1,
    -- Made up by the client for each version of an album, so it recognizes its own save when the
    -- answer to it got lost.
    save_id uuid,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    deleted_at timestamptz,
    primary key (owner_id, id)
);

create table public.assets (
    owner_id uuid not null references auth.users (id) on delete cascade,
    id text not null,
    mime_type text not null,
    width integer,
    height integer,
    bytes bigint not null,
    source_id text,
    source_image_id text,
    status text not null default 'pending' check (status in ('pending', 'ready')),
    created_at timestamptz not null default now(),
    primary key (owner_id, id)
);

-- No reference to assets: an album can be saved before its photos are uploaded.
create table public.album_assets (
    owner_id uuid not null,
    album_id uuid not null,
    asset_id text not null,
    primary key (owner_id, album_id, asset_id),
    foreign key (owner_id, album_id) references public.albums (owner_id, id) on delete cascade
);

create index album_assets_asset on public.album_assets (owner_id, asset_id);

-- ─── Access ─────────────────────────────────────────────────────────

alter table public.allowed_emails enable row level security;
alter table public.albums enable row level security;
alter table public.assets enable row level security;
alter table public.album_assets enable row level security;

create policy "Owners read their albums" on public.albums for select to authenticated
    using (owner_id = (select auth.uid()) and (select public.is_allowed()));
create policy "Owners read their assets" on public.assets for select to authenticated
    using (owner_id = (select auth.uid()) and (select public.is_allowed()));
create policy "Owners read their album assets" on public.album_assets for select to authenticated
    using (owner_id = (select auth.uid()) and (select public.is_allowed()));

-- Supabase grants new tables to every role by default.
revoke all on public.allowed_emails, public.albums, public.assets, public.album_assets from anon, authenticated;
grant select on public.albums, public.assets, public.album_assets to authenticated;
grant all on public.allowed_emails, public.albums, public.assets, public.album_assets to service_role;

-- ─── Writes ─────────────────────────────────────────────────────────

create function public.require_allowed_user() returns uuid
    language plpgsql stable security definer set search_path = ''
as $$
begin
    if not public.is_allowed() then
        raise exception 'This account is not enabled' using errcode = '42501';
    end if;
    return auth.uid();
end;
$$;

-- Every Asset ID in an album document. Must match collectAssetIds in src/utils/albumAssets.ts.
create function public.album_asset_ids(p_data jsonb) returns setof text
    language sql immutable set search_path = ''
as $$
    select distinct ref #>> '{}'
    from (
        select jsonb_path_query(p_data, '$.imagePool[*].assetId') as ref
        union all
        select jsonb_path_query(p_data, '$.spreads[*].elements[*] ? (@.type == "image").content.assetId')
    ) refs
    where jsonb_typeof(ref) = 'string' and ref #>> '{}' <> '';
$$;

-- Saves an album if nobody else has saved it since revision p_expected_rev (0 for a new album).
-- Otherwise changes nothing and returns the current version with saved = false.
create function public.save_album(p_id uuid, p_data jsonb, p_expected_rev bigint, p_save_id uuid)
    returns table (saved boolean, rev bigint, save_id uuid, deleted_at timestamptz, updated_at timestamptz, data jsonb)
    language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
    v_owner uuid := public.require_allowed_user();
    v_album public.albums;
begin
    if p_data ->> 'id' is distinct from p_id::text or jsonb_typeof(p_data -> 'name') is distinct from 'string' then
        raise exception 'Not an album document' using errcode = '22023';
    end if;

    update public.albums a
    set name = p_data ->> 'name', data = p_data, rev = a.rev + 1, save_id = p_save_id, updated_at = now()
    where a.owner_id = v_owner and a.id = p_id and a.rev = p_expected_rev and a.deleted_at is null
    returning a.* into v_album;

    if not found then
        -- Also covers an album that was purged from the server while a device still had changes to it.
        insert into public.albums as a (owner_id, id, name, data, rev, save_id)
        values (v_owner, p_id, p_data ->> 'name', p_data, p_expected_rev + 1, p_save_id)
        on conflict (owner_id, id) do nothing
        returning a.* into v_album;
    end if;

    if not found then
        select a.* into v_album from public.albums a where a.owner_id = v_owner and a.id = p_id;
        -- The same save again, because its answer never arrived.
        return query select v_album.save_id is not distinct from p_save_id and v_album.deleted_at is null,
            v_album.rev, v_album.save_id, v_album.deleted_at, v_album.updated_at, v_album.data;
        return;
    end if;

    delete from public.album_assets l where l.owner_id = v_owner and l.album_id = p_id;
    insert into public.album_assets (owner_id, album_id, asset_id)
    select v_owner, p_id, ids.asset_id from public.album_asset_ids(p_data) as ids (asset_id);

    return query select true, v_album.rev, v_album.save_id, v_album.deleted_at, v_album.updated_at, null::jsonb;
end;
$$;

-- Marks an album as deleted if it is still at revision p_expected_rev. The row and its asset
-- references stay. Returns false, with the current revision, if another device has changed it.
create function public.delete_album(p_id uuid, p_expected_rev bigint)
    returns table (deleted boolean, rev bigint, save_id uuid)
    language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
    v_owner uuid := public.require_allowed_user();
begin
    update public.albums a
    set deleted_at = now(), updated_at = now(), rev = a.rev + 1
    where a.owner_id = v_owner and a.id = p_id and a.rev = p_expected_rev and a.deleted_at is null;

    return query select a.deleted_at is not null, a.rev, a.save_id
        from public.albums a where a.owner_id = v_owner and a.id = p_id;
    if not found then
        return query select true, 0::bigint, null::uuid;
    end if;
end;
$$;

-- Postgres lets everybody run new functions by default.
revoke all on function
    public.is_allowed(), public.require_allowed_user(), public.album_asset_ids(jsonb),
    public.save_album(uuid, jsonb, bigint, uuid), public.delete_album(uuid, bigint)
    from public, anon, authenticated;
grant execute on function
    public.is_allowed(), public.save_album(uuid, jsonb, bigint, uuid), public.delete_album(uuid, bigint)
    to authenticated;
grant execute on all functions in schema public to service_role;
