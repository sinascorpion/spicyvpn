const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanupCustom } = require('../lib/custom-cleanup.cjs');
test('Custom cleanup leaves Manual favorites and other subscription groups intact', () => {
  const profiles = [
    { id: 1, manualFavorite: true, latency: -1 },
    { id: 2, original: 'a', subscriptionId: 'one', latency: null },
    { id: 3, original: 'a', subscriptionId: 'one', latency: -1 },
    { id: 4, original: 'a', subscriptionId: 'two', latency: 50 }
  ];
  assert.deepEqual(cleanupCustom(profiles, 'duplicates').map(p => p.id), [1, 2, 4]);
  assert.deepEqual(cleanupCustom(profiles, 'failed').map(p => p.id), [1, 2, 4]);
  assert.deepEqual(cleanupCustom(profiles, 'all').map(p => p.id), [1]);
});
