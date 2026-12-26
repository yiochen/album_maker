-- Links that show an album to anybody who has them, without signing in.

create table public.album_shares (
    -- Knowing it is the permission, so it is long and random. Never log it.
    code text primary key,
    owner_id uuid not null,
    album_id uuid not null,
    created_at timestamptz not null default now(),
    unique (owner_id, album_id),
    foreign key (owner_id, album_id) references public.albums (owner_id, id) on delete cascade
);

alter table public.album_shares enable row level security;
create policy "Owners read their shares" on public.album_shares for select to authenticated
    using (owner_id = (select auth.uid()) and (select public.is_allowed()));
revoke all on public.album_shares from anon, authenticated;
grant select on public.album_shares to authenticated;
grant all on public.album_shares to service_role;

-- 144 random bits, as 24 characters that need no escaping in a URL.
create function public.new_share_code() returns text
    language sql volatile set search_path = ''
as $$
    select translate(encode(substring(
        sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())) for 18
    ), 'base64'), '+/', '-_');
$$;

-- Returns the code of an album's link, and creates the link if there is none. Null if the server does
-- not have the album.
create function public.share_album(p_id uuid) returns text
    language plpgsql security definer set search_path = ''
as $$
declare
    v_owner uuid := public.require_allowed_user();
begin
    -- Locked, so that it can't get into the trash at the same time and keep its link.
    perform 1 from public.albums a
    where a.owner_id = v_owner and a.id = p_id and a.deleted_at is null for update;
    if not found then
        return null;
    end if;
    insert into public.album_shares (code, owner_id, album_id) values (public.new_share_code(), v_owner, p_id)
    on conflict (owner_id, album_id) do nothing;
    return (select s.code from public.album_shares s where s.owner_id = v_owner and s.album_id = p_id);
end;
$$;

-- The link stops working for good. Sharing the album again makes a new one.
create function public.unshare_album(p_id uuid) returns void
    language plpgsql security definer set search_path = ''
as $$
declare
    v_owner uuid := public.require_allowed_user();
begin
    delete from public.album_shares s where s.owner_id = v_owner and s.album_id = p_id;
end;
$$;

create function public.unshare_deleted_album() returns trigger
    language plpgsql security definer set search_path = ''
as $$
begin
    delete from public.album_shares s where s.owner_id = new.owner_id and s.album_id = new.id;
    return null;
end;
$$;

create trigger albums_deleted after update of deleted_at on public.albums
    for each row when (old.deleted_at is null and new.deleted_at is not null)
    execute function public.unshare_deleted_album();

-- The album behind a link, without its image pool. `photos` are those on its pages that the server has.
-- Only for the Netlify Functions. Links stop working while their owner is not on the allow-list.
create function public.get_shared_album(p_code text)
    returns table (owner_id uuid, album_id uuid, rev bigint, data jsonb, photos text[])
    language sql stable security definer set search_path = ''
as $$
    select a.owner_id, a.id, a.rev, a.data - 'imagePool', array(
        select p.id from public.assets p
        where p.owner_id = a.owner_id and p.status = 'ready'
          and p.id in (select public.album_asset_ids(a.data - 'imagePool'))
    )
    from public.album_shares s
    join public.albums a on a.owner_id = s.owner_id and a.id = s.album_id and a.deleted_at is null
    join auth.users u on u.id = s.owner_id
    join public.allowed_emails e on e.email = lower(u.email)
    where s.code = p_code;
$$;

revoke all on function
    public.new_share_code(), public.share_album(uuid), public.unshare_album(uuid), public.unshare_deleted_album(),
    public.get_shared_album(text)
    from public, anon, authenticated;
grant execute on function public.share_album(uuid), public.unshare_album(uuid) to authenticated;
grant execute on all functions in schema public to service_role;
