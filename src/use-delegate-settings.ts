import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { SettingsView, rpcContract } from "./server.ts";
import { type Level, type Overrides, type SettingKey } from "./settings.ts";
import { latestResult } from "./latest-result.ts";

export type Target = { threadId?: string; projectId?: string };
export type Update = (
  level: Level,
  change: { set?: Overrides; unset?: SettingKey[]; selection?: string | null; expectedGlobal?: string },
) => Promise<void>;

// Only an explicit run selection or the team editor needs a second preview.
// A saved settings refresh invalidates both the profiles and their warnings.
export function useTeamPreview(settings: SettingsView | null, id: string) {
  const rpc = useRpc<typeof rpcContract>();
  const result = useMemo(() => latestResult<NonNullable<SettingsView["preview"]>>(), [settings, id]);
  const snapshot = useSyncExternalStore(result.subscribe, result.getSnapshot);
  useEffect(() => {
    if (!settings || !id) return;
    void result.request(async () => {
      const { preview } = await rpc.call("settings_get", {
        ...(settings.threadId && { threadId: settings.threadId }),
        ...(settings.projectId && { projectId: settings.projectId }),
        previewId: id,
      });
      if (!preview) throw new Error("The selected team no longer exists.");
      return preview;
    });
  }, [settings, id, rpc, result]);
  return snapshot;
}

/** The settings for a target (no ids for global), refreshed after any change. */
export function useDelegateSettings(target: Target | null, { waitForRefresh = false } = {}) {
  const rpc = useRpc<typeof rpcContract>();
  const hasTarget = target !== null;
  const threadId = target?.threadId;
  const projectId = target?.projectId;
  // RPC input must be plain JSON, so leave out a missing id instead of
  // sending undefined.
  const ids = useMemo(
    () => ({
      ...(threadId === undefined ? {} : { threadId }),
      ...(projectId === undefined ? {} : { projectId }),
    }),
    [threadId, projectId],
  );
  const result = useMemo(() => latestResult<SettingsView>(), [ids, hasTarget]);
  const snapshot = useSyncExternalStore(result.subscribe, result.getSnapshot);
  const { value: settings, error, saveError } = snapshot;
  const refresh = useCallback((acknowledgeSaveError = false) =>
    result.request(() => rpc.call("settings_get", ids), acknowledgeSaveError), [rpc, ids, result]);
  const refetch = useCallback(() => {
    if (hasTarget) void refresh();
  }, [hasTarget, refresh]);
  useEffect(refetch, [refetch]);
  useRealtime("settings-changed", refetch);

  const update: Update = useCallback(
    (level, change) => result.save(() => rpc.call("settings_update", {
      ...ids,
      // Let the server reject a thread that has changed projects since loading.
      ...(settings?.projectId && { projectId: settings.projectId }),
      level,
      ...(change.selection !== undefined && { selection: change.selection }),
      ...(change.expectedGlobal && { expectedGlobal: change.expectedGlobal }),
      set: change.set ?? {},
      unset: change.unset ?? [],
    }), waitForRefresh ? refetch : undefined),
    [rpc, ids, result, settings?.projectId, waitForRefresh, refetch],
  );
  // A refresh can finish during selection checks, before React renders it.
  const isCurrent = () => result.getSnapshot() === snapshot && error === null && saveError === null;
  // Only an explicit retry in the run form may discard a failed edit.
  const reloadSaved = () => refresh(true);
  return { settings, error: saveError ?? error, saveError, update, refetch, reloadSaved, isCurrent };
}
