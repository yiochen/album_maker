-- Imports from Google Photos finish on the server: it waits until the user has picked, and puts the
-- photos into the album, also while no device has the app open.

alter table public.import_jobs
    -- The album the photos are for. Null for imports that were started by an older version of the app.
    add column album_id uuid,
    -- When the user had finished picking. Null while the picker is open.
    add column picked_at timestamptz,
    -- Whether the server has added the photos to the album. It can't if it does not have the album yet.
    add column is_in_album boolean not null default false,
    -- The server stops waiting for the user then.
    add column picking_ends_at timestamptz not null default now() + interval '10 minutes';

-- Set by an import: { rev, baseRev, baseSaveId, photos }. While `rev` is the current revision, only
-- imports have changed the album since `baseRev`, by adding `photos`. A device with changes of its own
-- can then add the photos to them, instead of treating the import as a conflict.
alter table public.albums add column imported jsonb;

-- Saves an album with imported photos, if it is still at revision p_expected_rev. Only for the
-- Netlify Functions. Keep it in step with save_album.
create function public.save_import(p_owner uuid, p_id uuid, p_data jsonb, p_expected_rev bigint, p_imported jsonb)
    returns boolean
    language plpgsql set search_path = ''
as $$
declare
    v_asset_ids text[];
begin
    update public.albums a
    set data = p_data, rev = a.rev + 1, save_id = gen_random_uuid(), updated_at = now(), imported = p_imported
    where a.owner_id = p_owner and a.id = p_id and a.rev = p_expected_rev and a.deleted_at is null;
    if not found then
        return false;
    end if;

    v_asset_ids := array(select public.album_asset_ids(p_data));
    delete from public.album_assets l
    where l.owner_id = p_owner and l.album_id = p_id and l.asset_id <> all (v_asset_ids);
    insert into public.album_assets (owner_id, album_id, asset_id)
    select p_owner, p_id, ids.asset_id from unnest(v_asset_ids) as ids (asset_id)
    on conflict do nothing;
    return true;
end;
$$;

-- Postgres lets everybody run new functions by default.
revoke all on function public.save_import(uuid, uuid, jsonb, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.save_import(uuid, uuid, jsonb, bigint, jsonb) to service_role;
