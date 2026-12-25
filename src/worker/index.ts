import { app } from './app';
import { backUpOnSchedule, DATABASE_BACKUP } from './backup';
import { syncOnSchedule } from './openDataSync';

export { ManualOpenDataSync } from './openDataSync';

export default {
  fetch: app.fetch,
  /** The Cron Triggers (cloudflare.config.ts): the daily OpenData sync and, in production, the weekly backup. */
  async scheduled({ cron, scheduledTime }, env) {
    if (cron === DATABASE_BACKUP) await backUpOnSchedule(env, new Date(scheduledTime));
    else await syncOnSchedule(env);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
