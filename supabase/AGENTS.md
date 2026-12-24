# Server (`supabase/`, `netlify/`)

## Database
- `migrations/` is the schema and the access rules. The owner applies it to the real projects with `supabase db push`, so never change a migration that has been merged: add a new one.
- `config.toml` is only for the local Supabase. Its ports differ from the defaults, so that it can run next to another project.
- `supabase link` also changes the version of the local Postgres. Run `supabase unlink` after `db push`, before running the tests.

### Access rules
- Clients can only read their own rows, and only while their address is in `allowed_emails`. `is_allowed()` checks that, and that the account has no other way to sign in than Google.
- Clients can't write to tables. Every write is a `security definer` function that starts with `require_allowed_user()` and filters by that owner. Set `search_path = ''` in it, and revoke it from `public`, because Postgres lets everybody run new functions.
- `album_asset_ids` must find the same assets as `collectAssetIds` (`src/utils/albumAssets.ts`).

## Netlify Functions
- `netlify/functions/` has one file per endpoint. Shared code is in `netlify/lib/`, because every file in `functions/` becomes an endpoint.
- Wrap every function that needs an account in `withAllowedUser`.
- Types shared with the app are in `src/types/server.ts`.
- Tests call the functions directly (`e2e/server/access.spec.ts`).
