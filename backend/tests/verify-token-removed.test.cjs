/**
 * Issue #225 — `verifyToken` is not an API action.
 *
 * It was a public action left over from an earlier sign-in: it sent whatever the caller supplied
 * to Google's `tokeninfo` in the URL and returned Google's answer as is, outside the token rules
 * of docs/spec.md §3.1. Nothing in the frontend sent it. With it removed, the name is answered
 * like any other unknown action: `401` without a valid session, `400` with one, and Google is
 * never contacted either way.
 *
 * Seam: Router.js `doPost(e)` with the real Auth.js, in a vm context where the Google boundary
 * (`UrlFetchApp`, `CacheService`) and the spreadsheet are recorded stubs.
 * All fixtures are synthetic; no real accounts, tokens, or person data.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');

const SESSION_ID = 'synthetic-session-0001';
const SESSIONS = [
  ['session_id', 'user_id', 'token', 'ip_address', 'user_agent', 'expires_at'],
  [SESSION_ID, 'user-1', 'synthetic-digest', '', '', new Date(Date.now() + 60 * 60 * 1000)],
];
const USERS = [
  ['id', 'google_id', 'email', 'name', 'hoscode', 'role', 'status'],
  ['user-1', 'synthetic-sub', 'nurse@example.test', 'ข้อมูลจำลอง', '00588', 'user', 'approved'],
];

function harness() {
  const google = [];
  const sheet = rows => ({ getDataRange: () => ({ getValues: () => rows }) });
  const sheets = { sessions: sheet(SESSIONS), Users: sheet(USERS) };
  const context = vm.createContext({
    console: { error() {}, log() {}, warn() {} },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }),
    },
    getSpreadsheet: () => ({ getSheetByName: name => sheets[name] }),
    UrlFetchApp: {
      fetch: (url, options) => {
        google.push({ url, options });
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ sub: 'synthetic-sub', email: 'nurse@example.test' }) };
      },
    },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  });
  vm.runInContext(src('Auth.js'), context);
  vm.runInContext(src('Router.js'), context);
  const post = body => context.doPost({
    parameter: { action: 'verifyToken' },
    postData: { contents: JSON.stringify({ action: 'verifyToken', ...body }) },
  });
  return { post, google };
}

test('#225 verifyToken without a session is refused with 401 and never reaches Google', () => {
  const h = harness();
  const out = h.post({ idToken: 'synthetic-google-token' });
  assert.equal(out.status, 401);
  assert.match(out.data.error, /^Unauthorized/);
  assert.deepEqual(h.google, [], 'no request to Google');
});

test('#225 verifyToken with a valid session is an unknown action (400) and never reaches Google', () => {
  const h = harness();
  const out = h.post({ idToken: 'synthetic-google-token', auth_token: SESSION_ID });
  assert.equal(out.status, 400);
  assert.match(out.data.error, /Unknown action: verifyToken/);
  assert.deepEqual(h.google, [], 'no request to Google');
});
