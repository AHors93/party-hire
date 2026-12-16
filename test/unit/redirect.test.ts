import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalRedirect } from '../../src/lib/redirect';

const site = 'https://www.example-hire.co.uk';
const old = 'party-hire-production.up.railway.app';

test('pages on the old railway address redirect to your own domain, keeping the path', () => {
  assert.equal(canonicalRedirect(site, old, 'GET', '/'), site + '/');
  assert.equal(canonicalRedirect(site, old, 'GET', '/b/abc123'), site + '/b/abc123');
  assert.equal(canonicalRedirect(site, old, 'HEAD', '/admin'), site + '/admin');
});

test('no redirect on your own domain, for the API, for form posts, or before a domain is set', () => {
  assert.equal(canonicalRedirect(site, 'www.example-hire.co.uk', 'GET', '/'), null);
  assert.equal(canonicalRedirect(site, old, 'GET', '/api/config'), null);
  assert.equal(canonicalRedirect(site, old, 'POST', '/admin/api/blocks'), null);
  assert.equal(canonicalRedirect('', old, 'GET', '/'), null);
  assert.equal(canonicalRedirect('https://' + old, old, 'GET', '/'), null);
  assert.equal(canonicalRedirect(site, 'localhost:3000', 'GET', '/'), null);
});

test('the bare domain goes to www (and the other way round), other sites are left alone', () => {
  assert.equal(canonicalRedirect(site, 'example-hire.co.uk', 'GET', '/?x=1'), site + '/?x=1');
  assert.equal(canonicalRedirect('https://example-hire.co.uk', 'www.example-hire.co.uk', 'GET', '/'), 'https://example-hire.co.uk/');
  assert.equal(canonicalRedirect(site, 'other-site.co.uk', 'GET', '/'), null);
});
