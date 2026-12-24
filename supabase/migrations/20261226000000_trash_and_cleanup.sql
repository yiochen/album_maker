-- Trash for deleted albums, and what the daily cleanup needs to find photos that nothing uses.

-- An album that is deleted for good keeps its row, without any content: devices that have not synced
-- since then only learn from it that the album is gone.
alter table public.albums add column purged_at timestamptz;

alter table public.assets
    -- When the asset was uploaded, or an album started or stopped using it.
    add column last_used_at timestamptz not null default now(),
    -- Size of the smaller versions. Null until somebody has measured them.
    add column derivative_bytes bigint,
    drop constraint assets_status_check,
    -- `deleting`: the cleanup is removing the files. It can't be used any more.
    add constraint assets_status_check check (status in ('pending', 'ready', 'deleting'));

create function public.note_asset_use() returns trigger
    language plpgsql security definer set search_path = ''
as $$
begin
    update public.assets a set last_used_at = now()
    from (select distinct c.owner_id, c.asset_id from changed c) used
    where a.owner_id = used.owner_id and a.id = used.asset_id;
    return null;
end;
$$;

create trigger album_assets_added after insert on public.album_assets
    referencing new table as changed for each statement execute function public.note_asset_use();
create trigger album_assets_removed after delete on public.album_assets
    referencing old table as changed for each statement execute function public.note_asset_use();

-- As before, but only touches the references that have changed.
create or replace function public.save_album(p_id uuid, p_data jsonb, p_expected_rev bigint, p_save_id uuid)
    returns table (saved boolean, rev bigint, save_id uuid, deleted_at timestamptz, updated_at timestamptz, data jsonb)
    language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
    v_owner uuid := public.require_allowed_user();
    v_album public.albums;
    v_asset_ids text[];
begin
    if p_data ->> 'id' is distinct from p_id::text or jsonb_typeof(p_data -> 'name') is distinct from 'string' then
        raise exception 'Not an album document' using errcode = '22023';
    end if;

    update public.albums a
    set name = p_data ->> 'name', data = p_data, rev = a.rev + 1, save_id = p_save_id, updated_at = now()
    where a.owner_id = v_owner and a.id = p_id and a.rev = p_expected_rev and a.deleted_at is null
    returning a.* into v_album;

    if not found then
        -- Also covers an album that is missing on the server while a device still has changes to it.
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

    v_asset_ids := array(select public.album_asset_ids(p_data));
    delete from public.album_assets l
    where l.owner_id = v_owner and l.album_id = p_id and l.asset_id <> all (v_asset_ids);
    insert into public.album_assets (owner_id, album_id, asset_id)
    select v_owner, p_id, ids.asset_id from unnest(v_asset_ids) as ids (asset_id)
    on conflict do nothing;

    return query select true, v_album.rev, v_album.save_id, v_album.deleted_at, v_album.updated_at, null::jsonb;
end;
$$;

-- ─── Trash ──────────────────────────────────────────────────────────

-- Takes an album out of the trash. Returns false if it is not in there any more.
create function public.restore_album(p_id uuid) returns boolean
    language plpgsql security definer set search_path = ''
as $$
declare
    v_owner uuid := public.require_allowed_user();
begin
    update public.albums a
    set deleted_at = null, updated_at = now(), rev = a.rev + 1
    where a.owner_id = v_owner and a.id = p_id and a.deleted_at is not null and a.purged_at is null;
    -- Also true if it was restored before, on another device or because the answer got lost.
    return exists (
        select 1 from public.albums a where a.owner_id = v_owner and a.id = p_id and a.deleted_at is null
    );
end;
$$;

-- Deletes the content of one album in the trash for good. Its exports go with the next cleanup.
create function public.purge_album(p_owner uuid, p_id uuid) returns void
    language plpgsql set search_path = ''
as $$
begin
    update public.albums a set name = '', data = '{}', purged_at = now()
    where a.owner_id = p_owner and a.id = p_id and a.deleted_at is not null and a.purged_at is null;
    if found then
        delete from public.album_assets l where l.owner_id = p_owner and l.album_id = p_id;
        update public.export_jobs e set expires_at = now()
        where e.owner_id = p_owner and e.album_id = p_id and e.expires_at > now();
    end if;
end;
$$;

-- Deletes albums in the trash for good. Leaves all others alone.
create function public.purge_albums(p_ids uuid[]) returns void
    language plpgsql security definer set search_path = ''
as $$
declare
    v_owner uuid := public.require_allowed_user();
begin
    perform public.purge_album(v_owner, ids.id) from unnest(p_ids) as ids (id);
end;
$$;

-- ─── Cleanup ────────────────────────────────────────────────────────
-- Only for the Netlify Functions. p_owner limits it to one account.

-- Albums deleted before p_before.
create function public.find_expired_albums(p_before timestamptz, p_owner uuid default null)
    returns table (owner_id uuid, id uuid)
    language sql stable set search_path = ''
as $$
    select a.owner_id, a.id from public.albums a
    where a.deleted_at < p_before and a.purged_at is null and (p_owner is null or a.owner_id = p_owner);
$$;

create function public.purge_expired_albums(p_before timestamptz, p_owner uuid default null) returns bigint
    language sql set search_path = ''
as $$
    select count(public.purge_album(e.owner_id, e.id)::text) from public.find_expired_albums(p_before, p_owner) e;
$$;

-- Assets that no album has used since p_before. Albums in the trash count as well. Includes those
-- whose deletion was started, but not finished.
create function public.find_unused_assets(p_before timestamptz, p_owner uuid default null, p_limit integer default null)
    returns table (owner_id uuid, id text, total_bytes bigint)
    language sql stable set search_path = ''
as $$
    select a.owner_id, a.id, a.bytes + coalesce(a.derivative_bytes, 0) from public.assets a
    where (p_owner is null or a.owner_id = p_owner)
      and (a.status = 'deleting' or (a.last_used_at < p_before and not exists (
          select 1 from public.album_assets l where l.owner_id = a.owner_id and l.asset_id = a.id
      )))
    order by a.last_used_at
    limit p_limit;
$$;

-- Marks unused assets, so that nobody relies on them while their files are deleted.
create function public.claim_unused_assets(p_before timestamptz, p_owner uuid, p_limit integer)
    returns table (owner_id uuid, id text, total_bytes bigint)
    language sql set search_path = ''
as $$
    update public.assets a set status = 'deleting'
    from public.find_unused_assets(p_before, p_owner, p_limit) unused
    where a.owner_id = unused.owner_id and a.id = unused.id
      -- Checked again, in case an album has started to use it just now.
      and (a.status = 'deleting' or a.last_used_at < p_before)
    returning a.owner_id, a.id, unused.total_bytes;
$$;

-- ─── Usage ──────────────────────────────────────────────────────────

-- What the photos of the signed-in user take up, with their smaller versions.
create function public.storage_usage() returns table (bytes bigint, photo_count bigint)
    language sql stable set search_path = ''
as $$
    select coalesce(sum(a.bytes + coalesce(a.derivative_bytes, 0)), 0)::bigint, count(*)
    from public.assets a where a.owner_id = (select auth.uid()) and a.status = 'ready';
$$;

-- Postgres lets everybody run new functions by default.
revoke all on function
    public.note_asset_use(), public.restore_album(uuid), public.purge_album(uuid, uuid), public.purge_albums(uuid[]),
    public.find_expired_albums(timestamptz, uuid), public.purge_expired_albums(timestamptz, uuid),
    public.find_unused_assets(timestamptz, uuid, integer), public.claim_unused_assets(timestamptz, uuid, integer),
    public.storage_usage()
    from public, anon, authenticated;
grant execute on function public.restore_album(uuid), public.purge_albums(uuid[]), public.storage_usage() to authenticated;
grant execute on all functions in schema public to service_role;
