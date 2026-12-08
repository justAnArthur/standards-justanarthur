## Done when
The check passes: no rate limit, attempt counter or lockout lives in a module-level `Map` of a serverless app; the limit is enforced where every instance sees it (a firewall rule, or a shared store), and the endpoint still answers 429 when a client goes over it.

## Make what is missing
- **Vercel:** add a WAF rate-limit rule for the endpoint (Firewall, Custom Rule: path, requests per window per IP, action 429), and remove the in-memory limiter; keep the client-facing message for a 429 from the firewall.
- **Per-user or per-account limits** (login attempts by email): keep the counter in the app's database or a shared store (Upstash Redis with `@upstash/ratelimit`, Vercel KV), keyed by what is limited.
- Delete the module-level Map and the code that reads it; keep caches of upstream answers, they are not limits.

## Stacks
- **Next.js on Vercel:** WAF rule, or `@upstash/ratelimit` in middleware for logic the firewall can't express.
- **Cloudflare:** a WAF rate-limiting rule, or Durable Objects.

## Hand off only when
The firewall rule needs a person with access to the hosting project's firewall settings: hand off the rule (path, window, limit, action) with the code change.

## Owning layer
Infrastructure owns the limit (the hosting firewall, or the shared store); the site's code only removes the in-memory limiter and handles the 429. Don't build a store client into the site when a firewall rule does the job.

## Forbidden shortcuts
- Renaming the Map (`hits` to `store`) or moving it onto `globalThis`.
- Moving the counter into a cookie or a header the client controls.
- Keeping the in-memory limiter "as a second layer" with the firewall rule.

## Don't
- Don't delete caches of upstream responses: per-instance caching is fine.
