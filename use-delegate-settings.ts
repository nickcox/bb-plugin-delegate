import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { SettingsView, rpcContract } from "./server.ts";
import { type Level, type Overrides, type SettingKey } from "./settings.ts";
import { latestResult } from "./latest-result.ts";

export type Target = { threadId?: string; projectId?: string };
export type Update = (
  level: Level,
  change: { set?: Overrides; unset?: SettingKey[] },
) => Promise<void>;

/** The settings for a target (no ids for global), refreshed after any change. */
export function useDelegateSettings(target: Target | null) {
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
  const refetch = useCallback(() => {
    if (hasTarget) void result.request(() => rpc.call("settings_get", ids));
  }, [rpc, ids, hasTarget, result]);
  useEffect(refetch, [refetch]);
  useRealtime("settings-changed", refetch);

  const update: Update = useCallback(
    (level, change) => result.save(() => rpc.call("settings_update", {
      ...ids,
      level,
      set: change.set ?? {},
      unset: change.unset ?? [],
    })),
    [rpc, ids, result],
  );
  // A refresh can finish during selection checks, before React renders it.
  const isCurrent = () => result.getSnapshot() === snapshot && error === null && saveError === null;
  return { settings, error: saveError ?? error, update, refetch, isCurrent };
}
