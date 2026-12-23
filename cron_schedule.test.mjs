import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCron, nextFireTimes, cronMatches } from './lib/cron_schedule.mjs';

test('daily at 09:30 fires every day at 09:30', () => {
  const r = nextFireTimes('30 9 * * *', '2026-12-17T00:00:00Z', 3);
  assert.deepEqual(r.next, [
    '2026-12-17T09:30:00Z',
    '2026-12-18T09:30:00Z',
    '2026-12-19T09:30:00Z',
  ]);
});

test('strictly after: fire time equal to `after` is not returned', () => {
  const r = nextFireTimes('30 9 * * *', '2026-12-17T09:30:00Z', 1);
  assert.deepEqual(r.next, ['2026-12-18T09:30:00Z']);
});

test('lists and ranges', () => {
  const r = nextFireTimes('0 9,17 * * mon-wed', '2026-12-14T00:00:00Z', 4);
  // 2026-12-14 is a Monday.
  assert.deepEqual(r.next, [
    '2026-12-14T09:00:00Z',
    '2026-12-14T17:00:00Z',
    '2026-12-15T09:00:00Z',
    '2026-12-15T17:00:00Z',
  ]);
});

test('steps on * and on ranges', () => {
  const r = nextFireTimes('*/15 10 * * *', '2026-12-17T10:05:00Z', 4);
  assert.deepEqual(r.next, [
    '2026-12-17T10:15:00Z',
    '2026-12-17T10:30:00Z',
    '2026-12-17T10:45:00Z',
    '2026-12-18T10:00:00Z',
  ]);
  // range-with-step: 9-17/2 fires 9,11,13,15,17
  const r2 = nextFireTimes('0 9-17/2 * * *', '2026-12-17T08:00:00Z', 5);
  assert.deepEqual(r2.next.map((x) => x.slice(11, 16)), ['09:00', '11:00', '13:00', '15:00', '17:00']);
});

test('month names and dow names, SUN==7', () => {
  // 2026-12-19 is a Saturday; 2026-12-20 is a Sunday.
  const r = nextFireTimes('0 12 * dec sun', '2026-12-17T00:00:00Z', 1);
  assert.deepEqual(r.next, ['2026-12-20T12:00:00Z']);
  const r2 = nextFireTimes('0 12 * 12 7', '2026-12-17T00:00:00Z', 1);
  assert.deepEqual(r2.next, ['2026-12-20T12:00:00Z']);
});

test('Vixie OR rule: dom 13 or Friday', () => {
  // 2026-12-17 is a Thursday. Next matches: Fri Dec 18 (dow), Fri Dec 25 (dow).
  const r = nextFireTimes('0 0 13 * 5', '2026-12-17T00:00:00Z', 2);
  assert.deepEqual(r.next, ['2026-12-18T00:00:00Z', '2026-12-25T00:00:00Z']);
});

test('AND mode when only dow is restricted', () => {
  // dom * and dow=mon -> Mondays only. 2026-12-14 is Monday.
  const r = nextFireTimes('30 8 * * mon', '2026-12-14T09:00:00Z', 2);
  assert.deepEqual(r.next, ['2026-12-21T08:30:00Z', '2026-12-28T08:30:00Z']);
});

test('year rollover and Feb leap handling (2028 is a leap year)', () => {
  const r = nextFireTimes('0 0 29 2 *', '2026-12-17T00:00:00Z', 1);
  assert.deepEqual(r.next, ['2028-02-29T00:00:00Z']);
});

test('search window note when fewer than n found (impossible dow in month)', () => {
  // Feb 31 never exists: dom=31 restricted + month=feb -> no AND match, OR rule
  // needs both restricted for OR; here dom restricted, month restricted, dow *
  // -> AND (dow star) -> dom 31 AND feb -> never fires.
  const r = nextFireTimes('0 0 31 2 *', '2026-12-17T00:00:00Z', 2);
  assert.equal(r.next.length, 0);
  assert.match(r.note, /only 0 fire time/);
});

test('invalid specs throw', () => {
  assert.throws(() => nextFireTimes('* * * *', '2026-12-17T00:00:00Z', 1), /expected 5 fields/);
  assert.throws(() => nextFireTimes('60 * * * *', '2026-12-17T00:00:00Z', 1), /out of range/);
  assert.throws(() => nextFireTimes('0 24 * * *', '2026-12-17T00:00:00Z', 1), /out of range/);
  assert.throws(() => nextFireTimes('0 0 * 13 *', '2026-12-17T00:00:00Z', 1), /out of range/);
  assert.throws(() => nextFireTimes('* * * * mon8', '2026-12-17T00:00:00Z', 1), /bad token/);
  assert.throws(() => nextFireTimes('*/0 * * * *', '2026-12-17T00:00:00Z', 1), /bad step/);
  assert.throws(() => nextFireTimes('5-1 * * * *', '2026-12-17T00:00:00Z', 1), /bad range/);
});

test('n bounds enforced', () => {
  assert.throws(() => nextFireTimes('* * * * *', '2026-12-17T00:00:00Z', 0), /n must be/);
  assert.throws(() => nextFireTimes('* * * * *', '2026-12-17T00:00:00Z', 11), /n must be/);
});

test('bad after date throws', () => {
  assert.throws(() => nextFireTimes('* * * * *', 'not-a-date', 1), /bad after date/);
});

test('parseCron is pure and repeatable (determinism)', () => {
  const a = nextFireTimes('15 2,18 * jan-jun 1,3,5', '2026-01-01T00:00:00Z', 5);
  const b = nextFireTimes('15 2,18 * jan-jun 1,3,5', '2026-01-01T00:00:00Z', 5);
  assert.deepEqual(a, b);
  assert.equal(typeof a.valid, 'boolean');
  // First quarter: Jan 1 2026 is Thursday (dow 4), not in {1,3,5}; Jan 2 Fri is.
  assert.equal(a.next[0], '2026-01-02T02:15:00Z');
});

test('cronMatches agrees with nextFireTimes on a probe minute', () => {
  const p = parseCron('0 */6 * * *');
  assert.equal(cronMatches(p, new Date('2026-12-17T12:00:00Z')), true);
  assert.equal(cronMatches(p, new Date('2026-12-17T12:01:00Z')), false);
});
