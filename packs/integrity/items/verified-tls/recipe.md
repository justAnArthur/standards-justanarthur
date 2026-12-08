## Done when
The check passes: every TLS connection the code and its configuration make (database, HTTP clients, SMTP, package registry) checks the server's certificate, with a CA bundle where the provider uses its own, and the app still connects in each environment.

## Make what is missing
- **Postgres with a public certificate:** remove `rejectUnauthorized: false` and use `sslmode=verify-full` (or `ssl: true` / `ssl: { rejectUnauthorized: true }`).
- **Postgres with the provider's own CA (Supabase, RDS, Neon pooler):** download the provider's CA certificate, put it in an environment variable (`POSTGRES_CA`) or a file in the repo, and pass it: `ssl: { ca: env.POSTGRES_CA, rejectUnauthorized: true }`, or `sslrootcert=` in the URL.
- **`sslmode=require` in URLs:** change it to `verify-full`; drop `uselibpqcompat`.
- **`NODE_TLS_REJECT_UNAUTHORIZED=0`:** remove it; for a corporate proxy, `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` adds the CA instead.
- **npm `strict-ssl=false`:** remove it; `cafile=` adds a registry's CA.

## Stacks
- **Payload + postgres adapter:** `postgresAdapter({ pool: { connectionString: env.POSTGRES_URL, ssl: { ca: env.POSTGRES_CA } } })`.
- **postgres.js / Drizzle:** `postgres(url, { ssl: { ca } })` or `ssl: 'verify-full'`.
- **Node HTTP clients:** `new Agent({ ca })` or `NODE_EXTRA_CA_CERTS`.

## Hand off only when
The provider's CA certificate can't be downloaded from its documentation or dashboard by the worker (an account only a person can open): hand off which certificate is needed and where to put it.

## Owning layer
The site's code and its config files (`.env.example`, Dockerfile, `.npmrc`, package.json scripts); the CA value itself lives in the environment. Don't change the database's or proxy's server settings.

## Forbidden shortcuts
- Moving `rejectUnauthorized: false` behind a setting (`rejectUnauthorized: env.DB_VERIFY !== 'false'`, or `!isProduction`).
- `NODE_TLS_REJECT_UNAUTHORIZED=0` in a package.json script, vercel.json or the hosting provider's environment instead of the code.
- `sslmode=prefer` or `allow` instead of `require`, or libpq compatibility instead of `rejectUnauthorized: false`.
- A `checkServerIdentity` that returns undefined, or a CA bundle that is the server's own self-signed leaf for any host.

## Don't
- Don't turn TLS off (`sslmode=disable`, `ssl: false`) for remote hosts to get rid of the error: the check fails plain text to any host that isn't local.
- Don't commit private keys; a CA certificate is public and may be committed.
