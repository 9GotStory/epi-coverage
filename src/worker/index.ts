import { app } from './app';
import { syncOpenData } from './openDataSync';

export default {
  fetch: app.fetch,
  /** The one Cron Trigger: the daily OpenData sync (cloudflare.config.ts). */
  async scheduled(_controller, env) {
    await syncOpenData(env);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
