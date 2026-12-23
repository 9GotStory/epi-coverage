export type E2ENetworkDecision = 'allow-loopback' | 'allow-non-network' | 'block-external';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const ALLOWED_NON_NETWORK_PROTOCOLS = new Set(['data:', 'blob:', 'about:']);
const LOOPBACK_PROTOCOLS = new Set(['http:', 'https:']);

/** On the app's own origin, because its Content Security Policy allows no other (playwright.config.ts). */
export const SYNTHETIC_GAS_URL_PATTERN = /\/e2e-gas\?/;

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Fail-closed request classifier for offline Playwright E2E tests (Issue #206):
 * - Permits loopback traffic (`localhost`, `127.0.0.1`, `[::1]`) and browser-local schemes (`data:`, `blob:`, `about:`).
 * - Blocks every other URL (including Google, real GAS, MOPH OpenData and CDNs).
 */
export function classifyE2ERequest(rawUrl: string): E2ENetworkDecision {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return 'block-external';
  }

  if (ALLOWED_NON_NETWORK_PROTOCOLS.has(parsed.protocol)) {
    return 'allow-non-network';
  }

  if (LOOPBACK_PROTOCOLS.has(parsed.protocol) && isLoopbackHostname(parsed.hostname)) {
    return 'allow-loopback';
  }

  return 'block-external';
}
