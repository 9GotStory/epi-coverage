import type { SessionUser } from '@shared/auth';

/** The Hono environment of the whole app. `user` exists only behind `requireUser` (access.ts). */
export type AppEnv = { Bindings: Cloudflare.Env; Variables: { user: SessionUser } };
