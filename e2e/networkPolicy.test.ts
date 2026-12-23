import { describe, expect, it } from 'vitest';
import { classifyE2ERequest, isLoopbackHostname } from './networkPolicy';

describe('E2E loopback-only network policy', () => {
  it('recognizes loopback hostnames only', () => {
    expect(isLoopbackHostname('localhost')).toBe(true);
    expect(isLoopbackHostname('LOCALHOST')).toBe(true);
    expect(isLoopbackHostname('127.0.0.1')).toBe(true);
    expect(isLoopbackHostname('::1')).toBe(true);
    expect(isLoopbackHostname('[::1]')).toBe(true);

    expect(isLoopbackHostname('localhost.evil.test')).toBe(false);
    expect(isLoopbackHostname('127.0.0.1.evil.test')).toBe(false);
    expect(isLoopbackHostname('192.168.1.10')).toBe(false);
    expect(isLoopbackHostname('script.google.com')).toBe(false);
  });

  it('allows loopback HTTP/HTTPS requests and non-network browser schemes', () => {
    expect(classifyE2ERequest('http://127.0.0.1:5199/')).toBe('allow-loopback');
    expect(classifyE2ERequest('http://localhost:5199/src/main.tsx')).toBe('allow-loopback');
    expect(classifyE2ERequest('http://[::1]:5199/dashboard')).toBe('allow-loopback');
    expect(classifyE2ERequest('https://localhost:5199/assets/app.js')).toBe('allow-loopback');

    expect(classifyE2ERequest('data:image/svg+xml;base64,PHN2Zz4=')).toBe('allow-non-network');
    expect(classifyE2ERequest('blob:http://127.0.0.1:5199/1234-5678')).toBe('allow-non-network');
    expect(classifyE2ERequest('about:blank')).toBe('allow-non-network');
  });

  it('stubs only the exact Google Identity client script URL offline', () => {
    expect(classifyE2ERequest('https://accounts.google.com/gsi/client')).toBe('stub-gsi-client');
    expect(classifyE2ERequest('https://accounts.google.com/o/oauth2/v2/auth')).toBe(
      'block-external',
    );
    expect(classifyE2ERequest('http://accounts.google.com/gsi/client')).toBe('block-external');
  });

  it('fails closed on every external or malformed URL (including unmocked GAS and MOPH)', () => {
    expect(classifyE2ERequest('https://script.google.com/macros/s/fake/exec')).toBe(
      'block-external',
    );
    expect(classifyE2ERequest('https://opendata.moph.go.th/api/report_data')).toBe(
      'block-external',
    );
    expect(classifyE2ERequest('https://cdn.example.test/styles.css')).toBe('block-external');
    expect(classifyE2ERequest('https://example.com/')).toBe('block-external');
    expect(classifyE2ERequest('http://192.168.1.10:5199/')).toBe('block-external');
    expect(classifyE2ERequest('http://localhost.evil.test/')).toBe('block-external');
    expect(classifyE2ERequest('http://localhost@evil.test/')).toBe('block-external');
    expect(classifyE2ERequest('https://e2e-mock.invalid/exec')).toBe('block-external');
    expect(classifyE2ERequest('not-a-valid-url')).toBe('block-external');
  });
});
