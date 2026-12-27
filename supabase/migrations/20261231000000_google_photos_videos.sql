-- Videos from Google Photos. An album shows a video as an ordinary photo, a still of it. The video is
-- an asset of its own, `video-<hash of its ID at Google>`, so that another frame can be chosen later.

-- { id, fps } of a video. Null for photos.
alter table public.import_items add column video jsonb;

-- As before, and the videos that photos in an album come from. That keeps the cleanup away from them.
-- Must match collectAssetIds and the videos of images in src/utils/albumAssets.ts.
create or replace function public.album_asset_ids(p_data jsonb) returns setof text
    language sql immutable set search_path = ''
as $$
    select distinct ref #>> '{}'
    from (
        select jsonb_path_query(p_data, '$.imagePool[*].assetId') as ref
        union all
        select jsonb_path_query(p_data, '$.imagePool[*].video.id')
        union all
        select jsonb_path_query(p_data, '$.spreads[*].elements[*] ? (@.type == "image").content.assetId')
        union all
        select jsonb_path_query(p_data, '$.spreads[*].elements[*] ? (@.type == "image").content.video.id')
    ) refs
    where jsonb_typeof(ref) = 'string' and ref #>> '{}' <> '';
$$;

-- As before, without the videos, which only count by their size.
create or replace function public.storage_usage() returns table (bytes bigint, photo_count bigint)
    language sql stable set search_path = ''
as $$
    select coalesce(sum(a.bytes + coalesce(a.derivative_bytes, 0)), 0)::bigint, count(*) filter (where a.id not like 'video-%')
    from public.assets a where a.owner_id = (select auth.uid()) and a.status = 'ready';
$$;

-- As before, without the videos: a share link only shows the stills.
create or replace function public.get_shared_album(p_code text)
    returns table (owner_id uuid, album_id uuid, rev bigint, data jsonb, photos text[])
    language sql stable security definer set search_path = ''
as $$
    select a.owner_id, a.id, a.rev, a.data - 'imagePool', array(
        select p.id from public.assets p
        where p.owner_id = a.owner_id and p.status = 'ready' and p.id not like 'video-%'
          and p.id in (select public.album_asset_ids(a.data - 'imagePool'))
    )
    from public.album_shares s
    join public.albums a on a.owner_id = s.owner_id and a.id = s.album_id and a.deleted_at is null
    join auth.users u on u.id = s.owner_id
    join public.allowed_emails e on e.email = lower(u.email)
    where s.code = p_code;
$$;
