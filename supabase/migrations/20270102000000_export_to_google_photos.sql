-- Exports can go to a new album in the user's Google Photos, instead of into a file.
alter table public.export_jobs
    add column is_for_google boolean not null default false,
    -- The album at Google. Null until it was created.
    add column google_album_id text,
    add column google_album_url text,
    -- Why Google did not take all pages.
    add column problem text check (problem in ('not-connected', 'storage-full', 'refused'));

alter table public.export_items
    -- The page in the album at Google. Null until it was added.
    add column google_item_id text;

-- What the user has allowed, separated by spaces. Null for access from before this was noted, which
-- only allows picking photos.
alter table public.google_connections add column scopes text;
