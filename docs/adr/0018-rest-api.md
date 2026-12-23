# ADR-0018: The API Is REST with Real HTTP Status Codes

- Status: Accepted
- Date: 2026-12-23
- Recorded retrospectively: no
- Supersedes: none (it replaces the POST-only rule of Issue #156, which had no ADR)
- Superseded by: none

## Context

Every GAS action is a `POST` to one URL that answers HTTP 200 with a status inside the body. A `GET` could only be a `POST` whose answer was lost in a Google redirect, so `doGet` always answered 405 and the browser read 405 as a Lost Response (Issue #156). These rules exist because of GAS, not because of the product.

## Decision

1. **Resources under `/api/`, `GET` for reads and other methods for changes**, with real HTTP status codes. A read never changes data, with one exception: any request that brings a refused Session deletes that Session (ADR-0017). The two sign-in addresses are `GET` because the browser navigates to them; they are protected by the state value (ADR-0017).
2. **Every error is JSON:** `{ "error": { "code", "message" } }`. It never contains individual-level data, a Session id, a token or a secret.
3. **`401` means one thing: Session End.** Missing permission is `403`.
4. **A Lost Response is the absence of an answer from the Worker**: the network failed, the answer was cut short, or something that is not the Worker's JSON came back. No status code stands for it.
5. **API answers are never cached** (`Cache-Control: no-store`).
6. **Shapes are defined once**, as Zod schemas in `src/shared/`, and checked where data enters: request bodies in the Worker, answers in the client.
7. **`src/client/shared/lib/api.ts` stays the only client module that talks to a backend.**

Until it is removed, the GAS backend in `backend/` keeps its POST-only `doPost` and its fail-closed `doGet`.

## Rationale

- Standard methods and codes let the browser, Cloudflare and test tools work as they are meant to.
- Splitting reads from changes is what makes the `Origin` check of ADR-0017 a single rule for every route.

## Consequences

- The special meaning of 405 is gone from the client.
- While features are being ported, `api.ts` holds two callers. The GAS one (`fetchApi`) never ends the Session, because GAS does not know it.
- A caller that changes data must still check the outcome after a Lost Response before it repeats the request.

## Alternatives Considered

- **Keep one POST endpoint with action names.** Rejected: it keeps the workarounds after their cause is gone.
- **Hono's typed RPC client.** Not used: it needs the Worker's types in the client, which `AGENTS.md` §4 keeps apart. The shared schemas also check the answer at run time.

## References

- Issues #229, #239, #156, #217
- `../../src/worker/app.ts`, `../../src/client/shared/lib/api.ts`, `../../src/shared/apiError.ts`
- `../../CONTEXT.md` §50, §51
- ADR-0016, ADR-0017
