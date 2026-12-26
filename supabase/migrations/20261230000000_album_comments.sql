-- Comments and emojis that people with a share link leave on an album. They are not part of the album
-- document, so they never cause another version of it.

create table public.album_comments (
    id uuid primary key default gen_random_uuid(),
    -- The album. It keeps its comments when it is not shared any more.
    owner_id uuid not null,
    album_id uuid not null,
    author_id uuid not null references auth.users (id) on delete cascade,
    author_name text not null,
    -- Permanent ID of the page. Kept for photos as well, for when the photo is gone.
    page_id text not null check (length(page_id) between 1 and 200),
    -- The frame of a photo. Null: the comment is about the page.
    element_id text check (length(element_id) between 1 and 200),
    kind text not null check (kind in ('text', 'emoji')),
    body text not null check (length(btrim(body)) between 1 and 1000),
    -- Set for ready-made comments, so that the editor can offer the matching button.
    request text check (length(request) between 1 and 40),
    done_at timestamptz,
    created_at timestamptz not null default now(),
    foreign key (owner_id, album_id) references public.albums (owner_id, id) on delete cascade
);
create index album_comments_album on public.album_comments (owner_id, album_id, created_at);
create index album_comments_author on public.album_comments (author_id);
-- Everybody can leave each emoji once.
create unique index album_comments_emoji
    on public.album_comments (owner_id, album_id, author_id, page_id, coalesce(element_id, ''), body)
    where kind = 'emoji';

alter table public.album_comments enable row level security;
create policy "Owners read comments on their albums" on public.album_comments for select to authenticated
    using (owner_id = (select auth.uid()) and (select public.is_allowed()));
revoke all on public.album_comments from anon, authenticated;
grant select on public.album_comments to authenticated;
grant all on public.album_comments to service_role;

-- The album behind a link, or no row. Same conditions as in `get_shared_album`.
create function public.find_shared_album(p_code text) returns table (owner_id uuid, album_id uuid)
    language sql stable security definer set search_path = ''
as $$
    select a.owner_id, a.id
    from public.album_shares s
    join public.albums a on a.owner_id = s.owner_id and a.id = s.album_id and a.deleted_at is null
    join auth.users u on u.id = s.owner_id
    join public.allowed_emails e on e.email = lower(u.email)
    where s.code = p_code;
$$;

-- All comments on the album behind a link, for people on the allow-list. `is_mine` is all that says who
-- wrote them, apart from the name.
create function public.list_shared_comments(p_code text)
    returns table (
        id uuid, page_id text, element_id text, kind text, body text, request text,
        author_name text, is_mine boolean, is_done boolean, created_at timestamptz
    )
    language plpgsql stable security definer set search_path = ''
as $$
declare
    v_user uuid := public.require_allowed_user();
begin
    return query
    select c.id, c.page_id, c.element_id, c.kind, c.body, c.request,
        c.author_name, c.author_id = v_user, c.done_at is not null, c.created_at
    from public.find_shared_album(p_code) a
    join public.album_comments c on c.owner_id = a.owner_id and c.album_id = a.album_id
    order by c.created_at, c.id;
end;
$$;

-- Returns the ID of the comment, or null if the link does not work any more.
create function public.add_shared_comment(
    p_code text, p_page_id text, p_element_id text, p_kind text, p_body text, p_request text default null
) returns uuid
    language plpgsql security definer set search_path = ''
as $$
declare
    v_user uuid := public.require_allowed_user();
    v_owner uuid;
    v_album uuid;
    v_name text;
    v_id uuid;
begin
    select a.owner_id, a.album_id into v_owner, v_album from public.find_shared_album(p_code) a;
    if v_owner is null then
        return null;
    end if;
    if (select count(*) from public.album_comments c where c.owner_id = v_owner and c.album_id = v_album) >= 2000 then
        raise exception 'This album has too many comments' using errcode = '54000';
    end if;
    select left(coalesce(
        nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
        split_part(u.email, '@', 1)
    ), 100) into v_name from auth.users u where u.id = v_user;

    insert into public.album_comments (owner_id, album_id, author_id, author_name, page_id, element_id, kind, body, request)
    values (v_owner, v_album, v_user, v_name, p_page_id, p_element_id, p_kind, btrim(p_body), p_request)
    on conflict (owner_id, album_id, author_id, page_id, coalesce(element_id, ''), body) where kind = 'emoji' do nothing
    returning id into v_id;
    if v_id is null then
        select c.id into v_id from public.album_comments c
        where c.owner_id = v_owner and c.album_id = v_album and c.author_id = v_user and c.kind = 'emoji'
          and c.page_id = p_page_id and c.element_id is not distinct from p_element_id and c.body = btrim(p_body);
    end if;
    return v_id;
end;
$$;

-- Another text can mean something else, so the comment is open again and loses its button.
create function public.edit_comment(p_id uuid, p_body text) returns boolean
    language plpgsql security definer set search_path = ''
as $$
declare
    v_user uuid := public.require_allowed_user();
begin
    update public.album_comments c set body = btrim(p_body), request = null, done_at = null
    where c.id = p_id and c.author_id = v_user and c.kind = 'text';
    return found;
end;
$$;

create function public.delete_comment(p_id uuid) returns boolean
    language plpgsql security definer set search_path = ''
as $$
declare
    v_user uuid := public.require_allowed_user();
begin
    delete from public.album_comments c where c.id = p_id and c.author_id = v_user;
    return found;
end;
$$;

-- Only for the owner of the album.
create function public.set_comment_done(p_id uuid, p_is_done boolean) returns boolean
    language plpgsql security definer set search_path = ''
as $$
declare
    v_user uuid := public.require_allowed_user();
begin
    update public.album_comments c set done_at = case when p_is_done then now() end
    where c.id = p_id and c.owner_id = v_user and c.kind = 'text';
    return found;
end;
$$;

-- An album that is deleted for good keeps its row, so the foreign key does not delete them.
create function public.delete_purged_comments() returns trigger
    language plpgsql security definer set search_path = ''
as $$
begin
    delete from public.album_comments c where c.owner_id = new.owner_id and c.album_id = new.id;
    return null;
end;
$$;

create trigger albums_purged after update of purged_at on public.albums
    for each row when (old.purged_at is null and new.purged_at is not null)
    execute function public.delete_purged_comments();

revoke all on function
    public.find_shared_album(text), public.list_shared_comments(text),
    public.add_shared_comment(text, text, text, text, text, text), public.edit_comment(uuid, text),
    public.delete_comment(uuid), public.set_comment_done(uuid, boolean), public.delete_purged_comments()
    from public, anon, authenticated;
grant execute on function
    public.list_shared_comments(text), public.add_shared_comment(text, text, text, text, text, text),
    public.edit_comment(uuid, text), public.delete_comment(uuid), public.set_comment_done(uuid, boolean)
    to authenticated;
grant execute on all functions in schema public to service_role;
