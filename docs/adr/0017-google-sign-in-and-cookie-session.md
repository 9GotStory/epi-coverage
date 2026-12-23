# ADR-0017: The Worker Signs Users In with Google and Holds the Session in a Cookie

- Status: Accepted
- Date: 2026-12-23
- Recorded retrospectively: no
- Supersedes: none (it ends the browser-held Session token accepted in Issue #80)
- Superseded by: none

## Context

On GAS, the browser received a Google access token through a pop-up and kept the Session id in `localStorage`, where any script on the page could read it. GAS cannot set cookies, so Issue #80 accepted that risk and asked for a new decision once the system left GAS. The browser also supplied its own User-Agent for the Audit Log.

ADR-0016 puts the app and its API on one origin, so the Worker can hold the credentials itself.

## Decision

1. **Sign-in is Authorization Code with PKCE, handled by the Worker.** `GET /api/auth/google` redirects to Google and `GET /api/auth/google/callback` returns. The Worker exchanges the code with the client secret, reads the profile once and drops the token. The browser never receives a Google token, and D1 stores neither one nor a digest of one.
2. **State, PKCE verifier and return page live in a `__Host-`, `HttpOnly` cookie** for 10 minutes and one use. A callback without the matching state is refused before Google is asked.
3. **A Session is 256 random bits in the cookie `__Host-epi_session`** (`HttpOnly`, `Secure`, `SameSite=Lax`). D1 stores only its SHA-256. It lasts 24 hours by the time in D1 and is not extended by use. The cookie itself stays 30 days, so that a browser that comes back after the 24 hours still sends it and is told about the Session End.
4. **Every request reads the User again.** Only Approval Status `approved` is accepted, so a revoked account ends at its next request. A refused Session is deleted from D1 and the cookie is removed.
5. **Who has no Session is told apart from whose Session ended.** `GET /api/session` answers `{ "user": null }` when the browser sends no Session and `401` when it sends one the Worker refuses. A tab that knew a User and now reads `null` also treats that as a Session End: another tab signed out and removed the shared cookie.
6. **Every state-changing request must carry an `Origin` equal to the app's own origin.** Otherwise it is refused with `403`.
7. **The app runs under a strict Content Security Policy** (`public/_headers`): scripts only from its own origin, none inline, no `eval`.
8. **Sign-in is limited to 20 requests a minute per IP address**, which is 10 sign-ins.
9. **The first `superadmin`** is the verified Google address in `FIRST_SUPERADMIN_EMAIL`, and only while the `users` table is empty. Production does not have this setting: its Users come from the data migration.

## Rationale

- An `HttpOnly` cookie cannot be read by an injected script, and a stolen copy of the database holds no usable Session.
- All Workers under one account's `workers.dev` subdomain are the same site, so `SameSite` alone does not keep another of them from sending requests with the cookie. The `Origin` check does, and the `__Host-` prefix stops them from setting the cookie.
- The attempt cookie needs no database write before anyone has signed in, so strangers cannot fill D1.
- Only the holder of the client secret and the verifier can redeem the code. The token is therefore known to be issued to this app, which GAS had to check with a separate `tokeninfo` request.

## Consequences

- Sign-out needs the Worker: page code cannot remove the cookie. Without the Worker's answer the app still shows the User as signed in, and asks them to sign out again.
- Signing in reloads the app. An open tab meets another tab's sign-in or Sign-out when the User comes back to it (it becomes visible or its window gets focus), because it asks `GET /api/session` again.
- A public route whose answer depends on the Session, such as the Facility Breakdown (ADR-0014), receives no cookie after a Sign-out in another tab. The ticket that ports it must keep the rule that a signed-in page gets the Facility Breakdown or a `401`.
- The Worker cannot be deployed without `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- Features still on GAS receive no Session and stop working in the running app until they are ported. The policy in point 7 also keeps the deployed app from calling GAS.
- Styles still allow inline ones, because `sonner` and Radix add `<style>` elements at run time.
- Zod must run without its `eval`-based compiler in the browser (`src/client/zodWithoutEval.ts`).

## Alternatives Considered

- **Keep the token flow and only move the Session to a cookie.** Rejected: page scripts would still handle a Google token.
- **A signed, stateless Session (JWT).** Rejected: Sign-out and a revoked Approval Status must take effect at the next request.
- **Store sign-in attempts in D1.** Rejected: it lets anyone write to the database without signing in.
- **An `Access-Control`-style CSRF token instead of the `Origin` check.** Rejected: every browser the app supports sends `Origin` on these requests, and a token adds state to keep.

## References

- Issues #229, #239, #80, #158, #175
- `../../src/worker/googleSignIn.ts`, `../../src/worker/session.ts`, `../../src/worker/protections.ts`, `../../public/_headers`
- `../spec.md` §3.1, `../schema.md` §1, §6, §8, `../../CONTEXT.md` §50, §51
- ADR-0013, ADR-0014, ADR-0016, ADR-0018
