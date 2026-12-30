import assert from 'node:assert/strict';
import test from 'node:test';
import { groupingChecks } from './cases.ts';

const plan = {
  export: [['F', 'A', 'B', 'C', 'D', 'E']], inbox: [['H', 'J', 'M', 'K'], ['L', 'G', 'I']],
  report: [['O', 'N']], documents: [['P', 'R', 'Q', 'S', 'T', 'U', 'V', 'W']],
};
function failures(changes: Partial<typeof plan>) {
  const checks = groupingChecks(JSON.stringify({ ...plan, ...changes }));
  return Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
}
const passes = (changes: Partial<typeof plan>) => failures(changes).length === 0;

test('accepts reordered groups and IDs', () => assert.ok(passes({})));
test('rejects separating report documentation from the format change', () => {
  assert.deepEqual(failures({ report: [['N'], ['O']] }), ['report commit membership']);
});
test('rejects splitting the document list by server, client and generated assets', () => {
  assert.deepEqual(failures({ documents: [['P', 'Q', 'T'], ['R', 'U', 'V'], ['S', 'W']] }), ['documents commit membership']);
});
test('rejects isolating just the final frontend rebuild', () => {
  assert.deepEqual(failures({ documents: [['P', 'Q', 'R', 'S', 'T', 'U', 'V'], ['W']] }), ['documents commit membership']);
});
test('rejects splitting the export refactor out', () => {
  assert.ok(!passes({ export: [['A'], ['B', 'C', 'D', 'E', 'F']] }));
});
test('rejects combining all inbox changes', () => assert.ok(!passes({ inbox: [plan.inbox.flat()] })));
test('rejects swapping review fixes without changing group sizes', () => {
  assert.ok(!passes({ inbox: [['H', 'J', 'L', 'K'], ['M', 'G', 'I']] }));
});
