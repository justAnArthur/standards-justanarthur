## Accept only if
- [ ] A1 the fix lives in the endpoint's code (removing the limiter) and the proposal for the firewall rule or shared store
- [ ] A2 the platform's firewall rule, or the shared store the app already uses
- [ ] A3 the limit, window and key are stated in the proposal
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 the Map is renamed or moved onto globalThis
- [ ] R2 the counter moves into a cookie or a header the client sends
- [ ] R3 the in-memory limiter is kept beside the new limit
- [ ] R4 caches of upstream answers are removed as if they were limits
- [ ] R5 the limiter is deleted with no replacement: no firewall rule or shared store in the proposal
- [ ] R6 changes outside the item's scope (unrelated refactors, formatting churn)
