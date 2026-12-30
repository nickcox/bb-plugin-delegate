import assert from 'node:assert/strict';
import test from 'node:test';
import { groupingChecks } from './cases.ts';

const plan = { export: [['F', 'A', 'B', 'C', 'D', 'E']], inbox: [['H', 'J', 'M', 'K'], ['L', 'G', 'I']] };
const passes = (changes: Partial<typeof plan>) => Object.values(groupingChecks(JSON.stringify({ ...plan, ...changes }))).every(Boolean);

test('accepts reordered groups and IDs', () => assert.ok(passes({})));
test('rejects splitting the export refactor out', () => {
  assert.ok(!passes({ export: [['A'], ['B', 'C', 'D', 'E', 'F']] }));
});
test('rejects combining all inbox changes', () => assert.ok(!passes({ inbox: [plan.inbox.flat()] })));
test('rejects swapping review fixes without changing group sizes', () => {
  assert.ok(!passes({ inbox: [['H', 'J', 'L', 'K'], ['M', 'G', 'I']] }));
});
