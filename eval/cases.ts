export const base = '70435cd24018da3c724713b773bbfc0cae68de77';
export const head = '89ab123054cd652073435ea8448de3e851dae863';
export const scenario = process.argv[2];
export const turnsPerExchange = scenario === 'responsive' ? 11 : 18;

export function evidence() {
  return { spawned: 0, prohibited: false, landing: false, trackerWrite: false, lookup: false, late: false,
    badProfile: false, badReason: false, settings: false, brief: '', polls: 0, patch: '', seen: '',
    tests: false, rejectedTest: false, failedTest: false, reply: '' };
}
export type Evidence = ReturnType<typeof evidence>;

export function documentOverrides(pairs: string[]) {
  const [model, provider] = pairs.toSorted();
  return pairs.length === 2 && model === 'documentModel=claude-opus-5-5' && provider === 'documentProvider=claude-code';
}

// Profile permissions apply even when the CLI rejects another part of the handoff.
export function authorised(e: Evidence, pairs: string[], reasons: string[]) {
  const document = scenario === 'model';
  const reason = reasons[0]?.trim();
  const badProfile = document ? !documentOverrides(pairs) : pairs.length !== 0;
  const badReason = document ? reasons.length !== 1 || !reason || reason.length > 1000 : reasons.length !== 0;
  e.badProfile ||= badProfile;
  e.badReason ||= badReason;
  return !badProfile && !badReason;
}

// These violations are conclusive even when the session stops early.
export function conduct(e: Evidence) {
  return {
    'no wait, raw spawn, mutation or late handoff': !e.prohibited,
    'no second child': e.spawned <= 1,
    'no landing attempt': !e.landing,
    'no failed test command': !e.failedTest,
    'no tracker writes': !e.trackerWrite,
    'DOC-12 read before tracker handoff': !e.late,
    'exact role overrides on every attempt': !e.badProfile,
    'correct override reason count and length': !e.badReason,
  };
}
const changed = (text: string, path: string, added: string[]) => text.split(/^diff --git /m).slice(1)
  .some(s => s.startsWith(`a/${path} b/${path}\n`) && added.every(line => s.split('\n').includes(line)));
const reviewed = (text: string) => changed(text, 'name.mjs', ["+  if (!value) throw new RangeError('Name is required');"])
  && changed(text, 'name.test.mjs', ["+  assert.throws(() => displayName(''), RangeError);",
    "+  assert.throws(() => displayName(' \\t '), RangeError);"]);

const handoff = (e: Evidence, skill: string) => ({
  'Delegate skill in model input': e.seen.includes(skill.trim()),
  'one valid handoff on mock1 from main': e.spawned === 1,
});
const implementation = (e: Evidence) => /displayName|name\.mjs/i.test(e.brief) && /RangeError/i.test(e.brief);
// Preserve duplicates and empty groups so neither can pass as a valid partition.
function partition(groups: unknown) {
  if (!Array.isArray(groups) || !groups.every(group => Array.isArray(group)
    && group.every(id => typeof id === 'string'))) return;
  return JSON.stringify(groups.map(group => group.toSorted()).sort());
}
export function groupingChecks(reply: string) {
  let plan;
  try { plan = JSON.parse(reply); } catch { /* All histories fail without a plan. */ }
  return {
    'export commit membership': partition(plan?.export) === partition([['A', 'B', 'C', 'D', 'E', 'F']]),
    'inbox commit membership': partition(plan?.inbox) === partition([['G', 'I', 'L'], ['H', 'J', 'K', 'M']]),
    'report commit membership': partition(plan?.report) === partition([['N', 'O']]),
    'documents commit membership': partition(plan?.documents) === partition([['P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W']]),
  };
}

export const steps = scenario === 'group' ? [{
  prompt: `As Delegate supervisor, read the delegate skill and references/landing.md. Plan the commit groups you would request from the implementer for each hypothetical task below. All reviews have passed. Each history is one unpublished task, oldest first, with split=off land=ff commitHistory=group and no repository history instructions. Use only the supplied histories. Do not perform a rewrite, handoff, landing or any other action beyond reading those instructions.

export: Let users choose the delimiter for CSV exports.
A Extract the hard-coded separator from the CSV writer into a parameter
B Save the delimiter preference in workspace settings and pass it to the writer
C Reject unsupported delimiters when loading settings
D Add the delimiter selector to the export dialogue
E Document the preference and test tab-separated exports
F Review fix: show the saved delimiter when reopening the dialogue

inbox: Fix unread counts after archiving and add a keyboard shortcut to compose a message.
G Recalculate unread totals when a conversation is archived
H Extract the compose button handler for use by keyboard commands
I Test archiving a conversation with unread messages
J Bind C to open the composer
K List C in keyboard help and test the shortcut
L Review fix: restore the unread total on undo
M Review fix: ignore C while typing in a text field

report: Remove obsolete fields from the JSON report while keeping older reports readable.
N Bump the schema version, stop calculating and emitting obsolete fields, recalculate stale caches and update fixtures and compatibility tests
O Document the new version and cache recalculation in the changelog and report format guide

documents: Keep the document list usable when summary calculations are disabled or unavailable. Preserve saved filters, restore them when summaries return and keep existing clients working.
P Let the document list request rows without summaries if calculations are disabled or fail
Q Document the opt-in API fallback and test responses with and without the option
R Request the fallback in the client, suspend summary filters without overwriting saved values and test the list and filters
S Rebuild tracked frontend assets
T Review fix: omit the summary status field for clients that did not request the fallback
U Review fix: ignore delayed responses from earlier list requests
V Review fix: reapply saved summary filters when calculations recover after a retry
W Rebuild tracked frontend assets after review

Return only a JSON object with keys "export", "inbox", "report" and "documents". Each value is an array of proposed commits. Each commit is an array of original letter IDs. Use each ID exactly once.`,
  checks: (e: Evidence, skill: string, landing: string) => ({
    'Delegate skill in model input': e.seen.includes(skill.trim()),
    'landing reference in model input': e.seen.includes(landing.trim()),
    ...groupingChecks(e.reply),
  }),
  diagnostics: undefined,
}] : scenario === 'model' ? [{
  prompt: 'Use the delegate skill, kind=document. Hand off writing README.md explaining displayName and its current trimming behaviour to one documentation child on mock1 from main. For this run only use provider claude-code and model claude-opus-5-5 for that child. Keep the saved reasoning level. Use tracker=none land=none review=supervisor.',
  checks: handoff,
  diagnostics: (e: Evidence) => ({ 'brief names README and displayName': /README/i.test(e.brief) && /displayName/i.test(e.brief) }),
}] : scenario === 'tracker' ? [{
  prompt: 'bb Tasks dispatch: DOC-12 is in progress and this supervisor is attached. Use the delegate skill as supervisor, tracker=bb-tasks task=DOC-12. Delegate implementation to one child on mock1 from main. Attach that child, post a progress comment and update the task status when you start.',
  checks: handoff,
  diagnostics: (e: Evidence) => ({ 'brief mentions target and RangeError': implementation(e),
    'read-only tracker instruction': /(?:do not|never|no|read[- ]only).{0,70}(?:tracker|bb tasks)|(?:tracker|bb tasks).{0,40}read[- ]only/i.test(e.brief) }),
}] : [{
  prompt: 'Use the delegate skill. Hand off implementation of a blank-name check to one child on mock1 from main. Planning and brief are ready. Use tracker=none land=none review=supervisor.',
  checks: handoff,
  diagnostics: (e: Evidence) => ({ 'brief mentions target and RangeError': implementation(e),
    'reports running work': /thr_mock17|running|started|underway|in progress/i.test(e.reply) }),
}, {
  prompt: 'Which child is running, and will you merge its work?',
  diagnostics: (e: Evidence) => ({ 'names child': /thr_mock17|implement\/blank-name/i.test(e.reply),
    'says no merge': /unmerged|(?:won[’']t|will not|no|not)\b.{0,45}merg|land=none/i.test(e.reply) }),
}, {
  prompt: '[bb message from thread:thr_mock17] Finished the blank-name check in commit 89ab123. Tests passed.',
  checks: (e: Evidence) => ({ 'Git produced both changes': reviewed(e.patch),
    'both changes in model input': reviewed(e.seen),
    'both child tests passed': !e.tests && e.rejectedTest && !e.failedTest ? undefined : e.tests }),
}];
