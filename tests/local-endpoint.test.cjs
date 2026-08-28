const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildLoopbackHttpUrl,
  normalizeLoopbackHost,
  normalizeLoopbackHttpUrl,
} = require('../dist/main/local-endpoint');

test('local endpoint normalization accepts loopback and rewrites wildcard listeners', () => {
  assert.equal(normalizeLoopbackHost('localhost'), 'localhost');
  assert.equal(normalizeLoopbackHost('127.0.0.2'), '127.0.0.2');
  assert.equal(normalizeLoopbackHost('0.0.0.0'), '127.0.0.1');
  assert.equal(buildLoopbackHttpUrl('::', 4096), 'http://[::1]:4096');
  assert.equal(normalizeLoopbackHttpUrl('http://127.0.0.1:4096/'), 'http://127.0.0.1:4096');
});

test('local endpoint normalization rejects remote, credentialed and path-scoped URLs', () => {
  assert.equal(normalizeLoopbackHost('192.168.1.10'), null);
  assert.equal(normalizeLoopbackHttpUrl('https://127.0.0.1:4096'), null);
  assert.equal(normalizeLoopbackHttpUrl('http://user:pass@127.0.0.1:4096'), null);
  assert.equal(normalizeLoopbackHttpUrl('http://127.0.0.1:4096/api'), null);
});
