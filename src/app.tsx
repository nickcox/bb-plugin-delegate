// bb-plugin-delegate – frontend entry.
//
// Adds to bb:
// - a View changes button and review panel for implementation reports
// - a Delegate row in the thread context card that shows the settings that
//   apply to the thread and opens a dialog to change them for the thread or
//   its project
// - a Delegate button, `+` menu row and send menu row in the composer, which
//   send the draft as `/delegate <task>`, with any values changed for this run
// - sections on the plugin's settings page for settings for all projects
//   and for project overrides
import {
  definePluginApp,
  experimental_THREAD_INFO_ROW_GROUPS as ROW_GROUPS,
} from "@get-bb/plugin-sdk/app";
import { defaultSource } from "./composer.ts";
import { changesTab, ChangesPanel, ViewChanges } from "./changes-panel.tsx";
import { ICON } from "./fields.tsx";
import {
  DelegateCardRow,
  SettingsDialogOverlay,
  GlobalSettingsSection,
  ProjectOverridesSection,
} from "./settings-surfaces.tsx";
import {
  sendFromComposer,
  targetForComposer,
  openRunDialog,
  DelegateButton,
  RunDialogOverlay,
} from "./run-dialog.tsx";

export default definePluginApp((app) => {
  app.slots.messageDirective({ id: changesTab.id, component: ViewChanges });
  app.slots.experimental_tab({
    ...changesTab,
    title: "Delegate changes",
    icon: ICON,
    component: ChangesPanel,
  });
  app.slots.experimental_appOverlay({
    id: "settings-dialog",
    component: SettingsDialogOverlay,
  });
  app.slots.experimental_appOverlay({
    id: "run-dialog",
    component: RunDialogOverlay,
  });
  app.slots.experimental_threadContextCardRow({
    id: "delegate",
    group: ROW_GROUPS.thread,
    order: 90,
    component: DelegateCardRow,
  });
  app.composer.customize({
    id: "delegate",
    scopes: ["thread", "new-thread"],
    actions: [{ id: "delegate", component: DelegateButton }],
    plusMenu: [
      {
        id: "delegate",
        label: "Delegate…",
        icon: ICON,
        description: "Supervise a code change, documentation update or investigation",
        disabled: (composer) => targetForComposer(composer) === null,
        run: ({ composer }) => openRunDialog(composer),
      },
    ],
    sendMenu: [
      {
        id: "delegate",
        label: "Send as delegated task",
        icon: ICON,
        disabled: (composer) => composer.isRunning || composer.isSubmitting ||
          targetForComposer(composer) === null ||
          (defaultSource(composer) === "composer" && !composer.text.trim()),
        // The skill reads the saved settings itself, so the message carries
        // only the task.
        run: ({ composer }) =>
          sendFromComposer(composer, {
            settingsText: "",
            kind: "auto",
            source: defaultSource(composer),
            reference: "",
            instructions: "",
          }),
      },
    ],
  });
  app.slots.settingsSection({
    id: "global-settings",
    title: "Settings for all projects",
    description: "These settings apply unless a project or thread has its own values.",
    component: GlobalSettingsSection,
  });
  app.slots.settingsSection({
    id: "project-overrides",
    title: "Projects with their own values",
    description:
      "A project's settings take precedence over the settings for all projects. Reset a project to remove its overrides.",
    component: ProjectOverridesSection,
  });
});
