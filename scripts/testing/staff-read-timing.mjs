// Synthetic dependency model of StaffPage.fetchStaffData (9e893682). No client or network.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

async function trial(size, scenario, parallel) {
  const calls = [];
  const rows = Array.from({ length: size }, (_, i) => i);
  let active = 0, peak = 0;
  async function read(org, stage, data) {
    calls.push(org + ':' + stage);
    peak = Math.max(peak, ++active);
    await wait(org === 'old' && stage === 'staff' ? 15 : 2);
    active--;
    return scenario === stage ? { error: true, data: null } : { data, error: false };
  }
  async function load(org) {
    const staff = await read(org, 'staff', rows.map(i => org + '-staff-' + i));
    if (staff.error) return { error: 'staff', retry: true };
    const accounts = async () => {
      const members = await read(org, 'members', scenario === 'no-members' ? [] : rows.map(i => ({ user_id: org + '-account-' + i })));
      // Reflect the current page: returned membership/profile errors with null data yield no candidates.
      if (!members.data?.length) return [];
      const ids = members.data.flatMap(m => m.user_id ? [m.user_id] : []);
      const profiles = await read(org, 'profiles', ids.map(id => ({ id, name: id })));
      return profiles.data?.map(({ id, name }) => ({ id, name })) ?? [];
    };
    const positions = () => read(org, 'positions', scenario === 'no-positions' ? [] : [org + '-position']);
    const [accountList, presets] = parallel
      ? await Promise.all([accounts(), positions()])
      : [await accounts(), await positions()];
    if (presets.error) return { error: 'positions', retry: true };
    return { staffList: staff.data, accountList, positionPresets: presets.data };
  }

  const start = performance.now();
  let output;
  if (scenario === 'switch') {
    // Simulate the caller dropping a response from a former organization.
    let current = 'old';
    const publish = async org => {
      const result = await load(org);
      if (org === current) output = result;
    };
    const previous = publish(current);
    current = 'new';
    await Promise.all([previous, publish(current)]);
    assert(!JSON.stringify(output).includes('old-'));
  } else output = await load('new');
  const elapsed = performance.now() - start;
  assert.equal(Boolean(output.error), ['staff', 'positions'].includes(scenario));
  if (!output.error) {
    assert.equal(output.staffList.length, size);
    assert.equal(output.accountList.length, ['members', 'profiles', 'no-members'].includes(scenario) ? 0 : size);
    assert.equal(output.positionPresets.length, scenario === 'no-positions' ? 0 : 1);
  }
  for (const org of ['old', 'new']) {
    const profile = calls.indexOf(org + ':profiles');
    const member = calls.indexOf(org + ':members');
    if (profile >= 0) assert(member >= 0 && member < profile);
    if (!size || scenario === 'no-members' || scenario === 'members') assert.equal(profile, -1);
  }
  return { elapsed, output, calls: calls.sort(), peak };
}

const stats = samples => {
  const sorted = samples.map(sample => sample.elapsed).sort((a, b) => a - b);
  const q = p => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(3);
  return { calls: samples[0].calls.length, peak: samples[0].peak, errors: samples.filter(s => s.output.error).length, p50: q(0.5), p95: q(0.95) };
};
for (const scenario of ['ordinary', 'no-members', 'no-positions', 'staff', 'members', 'profiles', 'positions', 'switch']) {
  for (const size of scenario === 'ordinary' ? [0, 50, 500] : [50]) {
    const sets = [[], []];
    for (let i = -2; i < 30; i++) {
      const pair = [];
      for (const n of i % 2 ? [1, 0] : [0, 1]) {
        pair[n] = await trial(size, scenario, n === 1);
        if (i >= 0) sets[n].push(pair[n]);
      }
      assert.deepEqual(pair[0].calls, pair[1].calls);
      assert.deepEqual(pair[0].output, pair[1].output);
    }
    const [current, candidate] = sets.map(stats);
    console.log(JSON.stringify({ scenario, size, current, candidate, delta95: +(candidate.p95 - current.p95).toFixed(3) }));
  }
}
