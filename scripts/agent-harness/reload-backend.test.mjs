import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadWhenIdle } from './reload-backend.mjs';

function fixture(states) {
  const f = { time: 0, reloads: 0 };
  f.run = () => reloadWhenIdle({
    clock: () => f.time, timeoutMs: 15000,
    sleep: async ms => { f.time += ms; },
    busy: async () => {
      const next = states.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    reload: () => { f.reloads++; },
  });
  return f;
}

test('reload once after an active review becomes idle', async () => {
  const f = fixture([true, false, false]);
  assert.equal(await f.run(), true);
  assert.equal(f.time, 10000);
  assert.equal(f.reloads, 1);
});

test('neither timeout nor a late idle response triggers a reload', async () => {
  const f = fixture([true, true]);
  assert.equal(await f.run(), false);
  assert.equal(f.time, 15000);
  assert.equal(f.reloads, 0);
  let clock = 0;
  assert.equal(await reloadWhenIdle({ clock: () => clock, timeoutMs: 50,
    busy: async () => { clock = 51; return false; }, reload: () => assert.fail('late reload') }), false);
});

test('a review that starts between the two checks is not interrupted', async () => {
  const f = fixture([false, true, true, true]);
  assert.equal(await f.run(), false);
  assert.equal(f.reloads, 0);
});

test('database errors and missing status leave the running server alone', async () => {
  for (const value of [null, undefined, new Error('offline')]) {
    const f = fixture([value]);
    await assert.rejects(f.run());
    assert.equal(f.reloads, 0);
  }
});
