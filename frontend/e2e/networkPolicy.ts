export type E2ENetworkDecision =
  | 'allow-loopback'
  | 'allow-non-network'
  | 'stub-gsi-client'
  | 'block-external';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const ALLOWED_NON_NETWORK_PROTOCOLS = new Set(['data:', 'blob:', 'about:']);
const LOOPBACK_PROTOCOLS = new Set(['http:', 'https:']);

export const SYNTHETIC_GAS_URL_PATTERN = 'https://e2e-mock.invalid/exec**';
export const GOOGLE_GSI_CLIENT_ORIGIN = 'https://accounts.google.com';
export const GOOGLE_GSI_CLIENT_PATH = '/gsi/client';

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Fail-closed request classifier for offline Playwright E2E tests (Issue #206):
 * - Permits loopback traffic (`localhost`, `127.0.0.1`, `[::1]`) and browser-local schemes (`data:`, `blob:`, `about:`).
 * - Stubs only the exact `@react-oauth/google` GSI client script URL locally with empty synthetic JS so
 *   `<GoogleOAuthProvider>` in `src/main.tsx` never performs external egress during offline E2E runs.
 * - Blocks every other URL (including real GAS, MOPH OpenData, CDNs, and unmocked `e2e-mock.invalid`).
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

  if (parsed.origin === GOOGLE_GSI_CLIENT_ORIGIN && parsed.pathname === GOOGLE_GSI_CLIENT_PATH) {
    return 'stub-gsi-client';
  }

  return 'block-external';
}
