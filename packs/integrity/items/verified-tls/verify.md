## Accept only if
- [ ] A1 the fix lives in the code and config that open the connections: db config, .env.example, Dockerfile, .npmrc, scripts
- [ ] A2 a CA bundle from the provider where its certificate isn't publicly trusted
- [ ] A3 the CA comes from an environment variable or a committed public certificate file
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 verification moved behind a setting or an environment variable
- [ ] R2 NODE_TLS_REJECT_UNAUTHORIZED=0 moved to a script, vercel.json or the hosting environment
- [ ] R3 sslmode changed to prefer/allow, or libpq compatibility added
- [ ] R4 TLS turned off for a remote host
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
