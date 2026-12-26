import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SETTINGS,
  DEFAULT_TEAMS,
  teamsSchema,
  storedTeamsSchema,
  applyOverrides,
  buildDelegateArguments,
  buildDelegateMessage,
  checkDelegateRequest,
  delegationInstructions,
  describeProfile,
  parseSettingValue,
  readOverrides,
  resolveSettings,
  summariseSettings,
} from "../src/settings.ts";

test("commit history validates CLI and stored values and inherits across levels", () => {
  assert.equal(DEFAULT_SETTINGS.commitHistory, "repo");
  for (const value of ["repo", "group", "single", "preserve"]) {
    assert.ok(parseSettingValue("commitHistory", value).ok);
  }
  assert.equal(parseSettingValue("commitHistory", "merge").ok, false);
  assert.deepEqual(readOverrides({ commitHistory: "merge" }), {});
  const global = { ...DEFAULT_SETTINGS, commitHistory: "group" as const };
  const project = { commitHistory: "single" as const };
  const thread = { commitHistory: "preserve" as const };
  assert.equal(resolveSettings({ global, project, thread }).values.commitHistory, "preserve");
  assert.equal(resolveSettings({ global, project, thread: {} }).values.commitHistory, "single");
  assert.equal(resolveSettings({ global, project: {}, thread: {} }).values.commitHistory, "group");
});

/** Values like a user's own, with every profile chosen. */
const CONFIGURED = {
  ...DEFAULT_SETTINGS,
  delegation: "prefer" as const,
  provider: "codex",
  model: "gpt-6.2-sol",
  reasoning: "medium",
  investigateProvider: "codex",
  investigateModel: "gpt-6.2-astra",
  investigateReasoning: "high",
  reviewProvider: "claude-code",
  reviewModel: "claude-opus-5-5",
  reviewReasoning: "high",
};

test("a thread value beats a project value, which beats the value for all projects", () => {
  const resolved = resolveSettings({
    global: CONFIGURED,
    project: { passes: 3, land: "pr" },
    thread: { passes: 2 },
  });
  assert.equal(resolved.values.passes, 2);
  assert.equal(resolved.sources.passes, "thread");
  assert.equal(resolved.values.land, "pr");
  assert.equal(resolved.sources.land, "project");
  assert.equal(resolved.values.model, "gpt-6.2-sol");
  assert.equal(resolved.sources.model, "global");
});

test("a selection supplies all roles before local overrides, never behaviour", () => {
  const team = { id: "a", name: "A", profiles: { model: "team", provider: "pi", reasoning: "high" } };
  const levels = {
    global: CONFIGURED,
    project: { reviewProvider: "pi", model: "project", passes: 2 },
    thread: { reasoning: "low" },
  };
  const project = resolveSettings(levels, { project: team });
  assert.equal(project.values.model, "project");
  assert.equal(project.values.reasoning, "low");
  assert.equal(project.values.investigateModel, "");
  const thread = resolveSettings(levels, { project: team, thread: team });
  assert.equal(thread.values.reviewProvider, "");
  assert.equal(thread.values.model, "team");
  assert.equal(thread.sources.model, "thread");
  assert.equal(thread.values.reasoning, "low");
  assert.equal(thread.values.passes, 2);
  assert.equal(thread.values.delegation, "prefer");
});

test("stored teams require unique names, IDs, a global selection and only profile settings", () => {
  const team = DEFAULT_TEAMS.items[0];
  for (const extra of [{ ...team, id: "b", name: " default " }, { ...team, name: "B" },
    { id: "b", name: "B", profiles: { land: "pr" } }, { id: "b", name: "B", profiles: { model: 1 } }]) {
    for (const schema of [teamsSchema, storedTeamsSchema]) {
      assert.equal(schema.safeParse({ ...DEFAULT_TEAMS, items: [team, extra] }).success, false);
    }
  }
  for (const schema of [teamsSchema, storedTeamsSchema]) {
    assert.equal(schema.safeParse({ ...DEFAULT_TEAMS, global: "gone" }).success, false);
    assert.equal(schema.safeParse({ ...DEFAULT_TEAMS, items: [{ ...team, profiles: null }] }).success, false);
  }
});

test("stored overrides keep valid values and drop invalid ones", () => {
  assert.deepEqual(
    readOverrides({ passes: 99, land: "pr", model: 12, extra: true }),
    { land: "pr" },
  );
  assert.deepEqual(readOverrides(null), {});
  assert.deepEqual(readOverrides(["passes"]), {});
});

test("removing a value lets the level below apply", () => {
  assert.deepEqual(
    applyOverrides({ passes: 3, land: "pr" }, { unset: ["passes"] }),
    { land: "pr" },
  );
  assert.deepEqual(applyOverrides({}, { set: { split: "off" } }), {
    split: "off",
  });
});

test("CLI values are checked against each setting's rules", () => {
  assert.deepEqual(parseSettingValue("passes", "3"), {
    ok: true,
    value: { passes: 3 },
  });
  assert.equal(parseSettingValue("passes", "0").ok, false);
  assert.equal(parseSettingValue("passes", "2.5").ok, false);
  assert.equal(parseSettingValue("land", "merge").ok, false);
  assert.deepEqual(parseSettingValue("model", "claude-opus-5-5"), {
    ok: true,
    value: { model: "claude-opus-5-5" },
  });
});

test("tracker settings default to automatic selection and updates, with no guide", () => {
  assert.equal(DEFAULT_SETTINGS.tracker, "auto");
  assert.equal(DEFAULT_SETTINGS.trackerUpdates, "auto");
  assert.equal(DEFAULT_SETTINGS.trackerGuide, "");
});

test("tracker settings accept the listed values and preserve paths for the supervisor", () => {
  for (const tracker of ["auto", "none", "bb-tasks", "taskmd", "custom"]) {
    assert.deepEqual(parseSettingValue("tracker", tracker), { ok: true, value: { tracker } });
  }
  for (const trackerUpdates of ["auto", "on", "off"]) {
    assert.deepEqual(parseSettingValue("trackerUpdates", trackerUpdates), {
      ok: true, value: { trackerUpdates },
    });
  }
  for (const trackerGuide of ["", "same", "docs/tracker guide.md", "~/tracker.md", "/etc/tracker.md", "C:\\Tasks\\guide.md"]) {
    assert.deepEqual(parseSettingValue("trackerGuide", trackerGuide), {
      ok: true, value: { trackerGuide },
    });
  }
  assert.equal(parseSettingValue("tracker", "jira").ok, false);
  assert.equal(parseSettingValue("trackerUpdates", "yes").ok, false);
  assert.equal(parseSettingValue("trackerGuide", "bad\0path").ok, false);
  assert.deepEqual(readOverrides({ trackerGuide: 42 }), {});
  assert.equal(
    buildDelegateArguments(DEFAULT_SETTINGS, { tracker: "custom", trackerGuide: "docs/my guide.md" }, ""),
    'tracker=custom trackerGuide="docs/my guide.md"',
  );
  assert.equal(
    buildDelegateArguments({ ...DEFAULT_SETTINGS, trackerGuide: "guide.md" }, { trackerGuide: "" }, ""),
    'trackerGuide=""',
  );
});

test("the delegate button sends only the values that differ for this run", () => {
  assert.equal(
    buildDelegateArguments(
      CONFIGURED,
      { passes: 3, land: "none", model: "gpt-6.2-sol" },
      "  add retry to sync  ",
    ),
    "passes=3 add retry to sync",
  );
  assert.equal(buildDelegateArguments(CONFIGURED, {}, ""), "");
});

test("the summary names the implementer, passes and landing", () => {
  assert.equal(
    summariseSettings({ ...CONFIGURED, passes: 1 }),
    "codex/gpt-6.2-sol · medium · 1 pass · land none",
  );
});

const request = {
  settingsText: "",
  kind: "auto" as const,
  source: "conversation" as const,
  reference: "",
  draft: "",
  instructions: "",
};

test("the agreed next steps are named explicitly, with no extra text when none is given", () => {
  assert.deepEqual(buildDelegateMessage("/delegate", request), {
    text: "/delegate task=conversation",
    draftOffset: null,
  });
});

test("with the composer as the source, the draft is the task and instructions follow it", () => {
  const message = buildDelegateMessage("/delegate", {
    ...request,
    source: "composer",
    settingsText: "passes=3",
    draft: "Add retry to sync",
    instructions: "Keep the change small",
  });
  assert.equal(
    message.text,
    "/delegate passes=3\n\nAdd retry to sync\n\nExtra instructions:\nKeep the change small",
  );
  assert.equal(message.text.slice(message.draftOffset!, message.draftOffset! + 3), "Add");
});

test("a file or tracker task is named in task=, and the draft and instructions become extra instructions", () => {
  const file = buildDelegateMessage("/delegate", {
    ...request,
    source: "file",
    reference: "docs/my plan.md",
    draft: "See @notes",
    instructions: "Skip the UI",
  });
  assert.equal(
    file.text,
    '/delegate task="docs/my plan.md"\n\nExtra instructions:\nSee @notes\n\nSkip the UI',
  );
  assert.equal(file.text.slice(file.draftOffset!, file.draftOffset! + 3), "See");

  const task = buildDelegateMessage("/delegate", {
    ...request,
    source: "task",
    reference: " DOC-12 ",
    instructions: "Use the existing client",
  });
  assert.deepEqual(task, {
    text: "/delegate task=DOC-12\n\nExtra instructions:\nUse the existing client",
    draftOffset: null,
  });
});

test("a request without what its source needs is refused", () => {
  assert.equal(checkDelegateRequest({ source: "conversation", reference: "", draft: "" }), null);
  assert.match(checkDelegateRequest({ source: "composer", reference: "", draft: " " }) ?? "", /Type the task/);
  assert.match(checkDelegateRequest({ source: "file", reference: "", draft: "" }) ?? "", /path/);
  assert.match(checkDelegateRequest({ source: "task", reference: " ", draft: "" }) ?? "", /task ID/);
});

test("tracker task requests accept tracker IDs and ready-work selectors", () => {
  for (const reference of ["DOC-12", "001", "next", "next:001"]) {
    assert.equal(checkDelegateRequest({ source: "task", reference, draft: "" }), null);
    assert.equal(
      buildDelegateMessage("/delegate", { ...request, source: "task", reference }).text,
      `/delegate task=${reference}`,
    );
  }
});

test("a chosen kind is named in the request; auto leaves the choice to the supervisor", () => {
  assert.equal(
    buildDelegateMessage("/delegate", {
      ...request,
      kind: "investigate",
      settingsText: "investigateModel=gpt-6.2-sol",
    }).text,
    "/delegate kind=investigate investigateModel=gpt-6.2-sol task=conversation",
  );
  assert.equal(
    buildDelegateMessage("/delegate", { ...request, kind: "document", settingsText: "documentModel=writer" }).text,
    "/delegate kind=document documentModel=writer task=conversation",
  );
});

test("investigation and review have their own defaults", () => {
  const resolved = resolveSettings({
    global: CONFIGURED,
    project: { investigateReasoning: "xhigh" },
    thread: { review: "independent" },
  });
  assert.equal(resolved.values.investigateModel, "gpt-6.2-astra");
  assert.equal(resolved.values.investigateReasoning, "xhigh");
  assert.equal(resolved.sources.investigateReasoning, "project");
  assert.equal(resolved.values.review, "independent");
  assert.equal(resolved.values.reviewModel, "claude-opus-5-5");
  assert.equal(resolved.values.delegation, "prefer");
});

test("off adds no delegation instructions", () => {
  assert.equal(delegationInstructions("off"), null);
});

test("prefer and strict keep the supervisor responsive after delegation and follow-up", () => {
  for (const mode of ["prefer", "strict"] as const) {
    const policy = delegationInstructions(mode) ?? "";
    assert.match(policy, /spawning children or assigning follow-up work \(including fixes and reviews\)/);
    assert.match(policy, /finish any useful independent work, report what is running and end your turn/);
    assert.match(policy, /override bb’s wait-rather-than-poll guidance: never use `bb thread wait`, sleep or poll/);
    assert.match(policy, /Automatic notifications wake you; blocking delays your response to user input/);
  }
});

test("prefer and strict suggest a useful next action without starting it", () => {
  const instruction =
    "After completing a task or reaching a natural conclusion in a discussion, explicitly consider what the user should do next, including outstanding work from earlier in the conversation. End your response with a concrete recommendation whenever a useful next step exists. When there are several meaningful alternatives and the choice belongs to the user, prefer `AskUserQuestion` if available. Don’t invent follow-up work or start it without the user’s agreement.";
  for (const mode of ["prefer", "strict"] as const) {
    assert.ok(delegationInstructions(mode)?.includes(instruction), mode);
  }
});

test("prefer allows trivial edits and strict forbids project edits", () => {
  assert.match(delegationInstructions("prefer") ?? "", /trivial edit/);
  assert.match(delegationInstructions("strict") ?? "", /do not change project files yourself/);
  for (const policy of ["prefer", "strict"] as const) {
    assert.match(delegationInstructions(policy) ?? "", /documentation changes/);
    assert.match(delegationInstructions(policy) ?? "", /explicit kind.*kind=document.*documentation-only.*kind=implement.*mixed code.*kind=investigate.*read-only/);
  }
});

test("at most four child threads run at once unless changed, within 1 to 10", () => {
  assert.equal(DEFAULT_SETTINGS.parallel, 4);
  assert.deepEqual(parseSettingValue("parallel", "2"), { ok: true, value: { parallel: 2 } });
  assert.equal(parseSettingValue("parallel", "0").ok, false);
  assert.equal(parseSettingValue("parallel", "11").ok, false);
  const resolved = resolveSettings({ global: CONFIGURED, project: { parallel: 2 }, thread: {} });
  assert.equal(resolved.values.parallel, 2);
  assert.equal(resolved.sources.parallel, "project");
});

test("a fresh install delegates nothing by default and every profile uses the supervisor's own model", () => {
  assert.equal(DEFAULT_SETTINGS.delegation, "off");
  assert.equal(describeProfile(DEFAULT_SETTINGS, "implement"), "the supervisor's model");
  assert.equal(describeProfile(DEFAULT_SETTINGS, "review"), "the supervisor's model");
  assert.equal(describeProfile(CONFIGURED, "investigate"), "codex/gpt-6.2-astra · high");
  assert.deepEqual(parseSettingValue("model", "same"), { ok: true, value: { model: "" } });
  assert.equal(parseSettingValue("land", "same").ok, false);
});

test("choosing the thread's own model for one run is sent as same", () => {
  assert.equal(
    buildDelegateArguments(CONFIGURED, { provider: "", model: "", reasoning: "" }, ""),
    "provider=same model=same reasoning=same",
  );
});
