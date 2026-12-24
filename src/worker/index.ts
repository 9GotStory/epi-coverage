import { app } from './app';
import { syncOnSchedule } from './openDataSync';

export { ManualOpenDataSync } from './openDataSync';

export default {
  fetch: app.fetch,
  /** The one Cron Trigger: the daily OpenData sync (cloudflare.config.ts). */
  async scheduled(_controller, env) {
    await syncOnSchedule(env);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
