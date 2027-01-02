# Server setup

What the owner has to set up once, by hand, to turn on sign-in and sync. Nobody else can do this, because it needs accounts and secrets. Until it is done the app works as before, on one device, and shows nothing about accounts.

Do everything twice: first for **dev**, then for **prod**.

| | dev | prod |
| --- | --- | --- |
| Used by | `npm run dev` and deploy previews | https://photobookmaker.netlify.app |
| Supabase project | `album-maker-dev` | `album-maker-prod` |
| R2 bucket | `album-maker-dev` | `album-maker-prod` |

Tests use neither. They run against a Supabase on the same machine.

**Never put a secret in the repository, an issue, a pull request or a chat.** Secrets belong in a password manager, in Netlify, and in your own `.env`.

## 1. Supabase project

1. Create the project at [supabase.com/dashboard](https://supabase.com/dashboard). Pick a region close to you, and save the database password.
2. Create the tables and access rules from this repository:

   ```bash
   supabase login
   ```

   ```bash
   supabase link --project-ref <project ref>
   ```

   ```bash
   supabase db push
   ```

   The project ref is the first part of the project URL. `db push` lists the migrations and asks before it applies them. Repeat it for each project whenever `supabase/migrations/` has something new, **before** the app version that needs it is deployed.
3. In **SQL Editor**, allow the accounts that may use the server, in lowercase:

   ```sql
   insert into public.allowed_emails (email) values ('you@gmail.com');
   ```

   To take access away, delete the row. It works at once, and the albums stay.

## 2. Sign-in with Google

In the [Google Cloud console](https://console.cloud.google.com/auth/clients), use the project that already has the Google Photos client.

1. Create a new OAuth client of type **Web application** for each Supabase project. Keep it apart from the Google Photos client.
2. Add one **authorized redirect URI**: `https://<project ref>.supabase.co/auth/v1/callback`. The app's own addresses are not needed here.
3. If the OAuth consent screen is in testing mode, add every allowed account as a test user.

In Supabase, under **Authentication**:

1. **Sign In / Providers → Google**: switch it on, and enter the client ID and client secret.
2. **Sign In / Providers → Email**: switch it **off**. Google must be the only way to sign in. The database refuses other accounts anyway, but they should not be created at all.
3. **URL Configuration**:

   | | Site URL | Redirect URLs |
   | --- | --- | --- |
   | dev | `http://localhost:8888` | `http://localhost:8888/**`, `http://localhost:5173/**`, `https://deploy-preview-*--photobookmaker.netlify.app/**` |
   | prod | `https://photobookmaker.netlify.app` | `https://photobookmaker.netlify.app/**` |

## 3. Cloudflare R2

Photos are stored here. Until this is set up, albums sync without their photos, and the photos stay on the device.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **R2** and create the bucket. Leave public access off.
2. Create an **R2 API token** with **Object Read & Write**, limited to that one bucket. Use one token per bucket.
3. In the bucket's **Settings → CORS policy**, enter this. For prod, keep only the first origin. For dev, leave it out.

   ```json
   [
     {
       "AllowedOrigins": [
         "https://photobookmaker.netlify.app",
         "http://localhost:8888",
         "http://localhost:5173",
         "https://*--photobookmaker.netlify.app"
       ],
       "AllowedMethods": ["GET", "PUT"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

   The app uploads and downloads photos directly, with links that work for a short time and for one photo. Without this policy, the browser blocks them and photos wait forever as "Waiting for a connection".

## 4. Environment variables

| Variable | Where to find it | Secret |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → Data API | no |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys, the publishable (or `anon`) key | no |
| `SUPABASE_SERVICE_ROLE_KEY` | same page, the secret (or `service_role`) key | **yes** |
| `GOOGLE_TOKEN_KEY` | make one with `openssl rand -base64 32`, a different one for dev and prod | **yes** |
| `R2_ENDPOINT` | `https://<Cloudflare account ID>.r2.cloudflarestorage.com` | no |
| `R2_BUCKET` | name of the bucket | no |
| `R2_ACCESS_KEY_ID` | shown once when the R2 token is created | **yes** |
| `R2_SECRET_ACCESS_KEY` | shown once when the R2 token is created | **yes** |

- **Netlify** (Project configuration → Environment variables): give each variable **different values per deploy context**. *Production* gets the prod values. *Deploy Previews*, *Branch deploys* and *Local development* get the dev values. Mark the secret ones as "Contains secret values".
- **Your computer**: copy `.env.example` to `.env` and fill in the dev values.
- **GitHub Actions**: nothing. The tests make their own keys.

`GOOGLE_TOKEN_KEY` encrypts the access to Google Photos in the database. If you lose or change it, everybody just has to connect Google Photos again. Without it, or without the tables from `supabase db push`, photos from Google Photos are imported by the device, as without an account. The functions also need `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` of the Google Photos client (see README.md).

The names that start with `VITE_` are built into the app, so a change to them only shows after a new deploy. Never give a secret such a name.

## 5. Check that it works

Do this on a deploy preview or `npm run dev` before you set the production variables.

1. Open the settings (on a phone: the ⋯ menu) and sign in with Google. It should show your address, without a warning.
2. Create an album. The cloud next to its name should say "Synced" after a few seconds.
3. Sign in on another device. The album should be in the list.
4. Add a photo to the album. The photo panel counts it until it is uploaded, and then the cloud should say "Synced". The other device should show the photo. If it does not, look at the log of the function `asset-process-background` in Netlify.
5. Sign in on a device that has albums from before. It should offer to upload them, and say "All uploaded" at the end.
6. Import from Google Photos. The image panel should show "Importing from Google Photos", and the settings a button to disconnect it. Google only accepts addresses that are listed as **Authorized JavaScript origins** and **Authorized redirect URIs** of the Google Photos client, so add the address of the deploy preview there first.
7. Export the album. The export page should offer "On the server", and show a download when it is done. If the choice is missing, the tables from `supabase db push` are missing. If the export fails, look at the log of `export-run-background`.
8. Export the album to Google Photos. Google asks for access once, and the export page then links to the new album. This needs the Photos Library API and its scope, see README.md. If the choice is missing, the tables from `supabase db push` are missing. If Google does not take the pages, look at the log of `export-run-background`.
9. Delete the album, open **Trash** at the bottom of the album list on another device, and restore it. The settings should show how much storage is used.
10. Sign in with an account that is not on the list. It should say that syncing is not enabled for it.

## 6. Cleanup

In production, the function `cleanup` runs once a day by itself. It deletes albums that have been in the trash for 30 days, photos that no album has used for a week, and exports older than a week. Its log in Netlify lists every photo it deletes.

Try it on dev first. Previews never run it by themselves. This only logs what would be deleted:

```bash
CLEANUP_DRY_RUN=1 npm run dev
```

And in a second terminal:

```bash
npx netlify functions:invoke cleanup --port 8888
```

Without `CLEANUP_DRY_RUN=1`, the same command deletes. In production, the variable `CLEANUP_DRY_RUN` with the value `1` switches the deleting off.

## Problems

If signing in ends on the wrong site, the address is missing from the redirect URLs in step 2.
