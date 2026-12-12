// Each target owns a separate result. Reads and saves can both return settings,
// but only a later save can clear a save error.
export function latestResult<T>() {
  let version = 0;
  let saveVersion = 0;
  type Snapshot = { value: T | null; error: string | null; saveError: string | null };
  let snapshot: Snapshot = { value: null, error: null, saveError: null };
  const listeners = new Set<() => void>();
  function publish(change: Partial<Snapshot>) {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
  }
  const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async request(load: () => Promise<T>) {
      const mine = ++version;
      try {
        const value = await load();
        if (mine === version) publish({ value, error: null });
      } catch (cause) {
        if (mine === version) publish({ error: message(cause) });
      }
    },
    async save(update: () => Promise<T>) {
      const mine = ++version;
      const save = ++saveVersion;
      try {
        const value = await update();
        if (save !== saveVersion) return;
        if (mine === version) publish({ value, error: null, saveError: null });
        else publish({ saveError: null });
      } catch (cause) {
        if (save === saveVersion) publish({ saveError: message(cause) });
      }
    },
  };
}
