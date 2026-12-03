import { describe, it, expect } from 'vitest';
import {
  isAppEntry,
  isHashedAsset,
  publicRequest,
  staticCachePrefix,
  manifestFingerprint,
} from '../../src/pwa/policy';
describe('public static cache boundary', () => {
  it('never handles authenticated, mutating or cross-origin requests', () => {
    const scope = 'https://ledger.test/nested/';
    expect(publicRequest('GET', false, scope, new URL(scope))).toBe(true);
    for (const [method, auth, url] of [
      ['POST', false, scope],
      ['GET', true, scope],
      ['GET', false, 'https://private.supabase.co/rest/v1/qj_transactions'],
    ] as const)
      expect(publicRequest(method, auth, scope, new URL(url))).toBe(false);
  });
  it('only recognizes exact public entry and scoped hashed chunks', () => {
    const scope = 'https://ledger.test/nested/';
    expect(isAppEntry(scope, new URL(scope + '?code=private'))).toBe(true);
    expect(isAppEntry(scope, new URL(scope + 'index.html?recovery=1'))).toBe(true);
    for (const path of ['auth/v1/token', 'rest/v1/qj_accounts', 'other/', '../'])
      expect(isAppEntry(scope, new URL(path, scope))).toBe(false);
    expect(isHashedAsset(scope, new URL('assets/Entry-Abcd1234.js', scope))).toBe(true);
    for (const path of [
      '../assets/Entry-Abcd1234.js',
      'assets/Entry-Abcd1234.js?token=secret',
      'assets/private.json',
      'assets/plain.js',
    ])
      expect(isHashedAsset(scope, new URL(path, scope))).toBe(false);
  });
  it('scopes cache deletion to one app path and revisions change cache generation', () => {
    expect(staticCachePrefix('https://ledger.test/')).not.toBe(
      staticCachePrefix('https://ledger.test/nested/'),
    );
    expect(manifestFingerprint([{ url: 'index.html', revision: 'a' }])).not.toBe(
      manifestFingerprint([{ url: 'index.html', revision: 'b' }]),
    );
  });
});
