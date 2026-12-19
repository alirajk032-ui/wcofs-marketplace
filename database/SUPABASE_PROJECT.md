# WCOFS Supabase project — confirmed reference (not connected)

Recorded as the intended target, per the project owner's explicit
confirmation. **No connection, inspection, SQL execution, migration, or
change of any kind has been made against this project.** This file exists
only so the correct reference doesn't have to be re-confirmed later.

| Field | Value |
|---|---|
| Project reference ID | `frjdawgyeqyslamrubgr` |
| Project URL | `https://frjdawgyeqyslamrubgr.supabase.co` |
| GitHub repository | `alirajk032-ui/wcofs-marketplace` |

No anon/publishable key or service_role key is recorded here (none has
been provided, and none should ever be committed to this repository —
see `.gitignore` and `.env.example`).

## What "connecting" will actually require, when authorized

1. The project owner retrieves the **anon/publishable key** from the
   Supabase dashboard (Project Settings → API) and sets it, together with
   the URL above, as real values in a local `.env.local` (never committed
   — see `.gitignore`) or in the hosting platform's environment variable
   settings once deployment is authorized.
2. Separately, and only if a server-side operation genuinely needs to
   bypass RLS, the **service_role key** would go in `SUPABASE_SERVICE_ROLE_KEY`,
   server-side only, never prefixed `NEXT_PUBLIC_`.
3. The three original SQL files, in order, would need to be applied to
   this project's database before the app has anything real to read or
   write. Any further migration (e.g. implementing the approved F-02/F-04
   designs) would be written, reviewed, and explicitly approved for
   execution separately — none exists yet, by instruction.

None of this has been authorized yet. This file records the destination;
it does not act on it.
