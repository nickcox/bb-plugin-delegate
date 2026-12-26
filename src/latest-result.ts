// Each target owns a separate result. Reads and saves can both return settings,
// but a background refresh must not clear a save error.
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
    async request(load: () => Promise<T>, acknowledgeSaveError = false) {
      const mine = ++version;
      try {
        const value = await load();
        if (mine === version) publish({ value, error: null, ...(acknowledgeSaveError && { saveError: null }) });
      } catch (cause) {
        if (mine === version) publish({ error: message(cause) });
      }
    },
    async save(update: () => Promise<T>, refreshIfSuperseded?: () => void) {
      const mine = ++version;
      const save = ++saveVersion;
      try {
        const value = await update();
        if (save !== saveVersion) return;
        if (mine === version) publish({ value, error: null, saveError: null });
        else {
          publish({ saveError: null });
          if (refreshIfSuperseded) {
            // Another realtime read can supersede this refresh too. Wait for
            // the next published result or error, not a discarded response.
            const published = new Promise<void>(resolve => {
              function done() {
                listeners.delete(done);
                resolve();
              }
              listeners.add(done);
            });
            refreshIfSuperseded();
            await published;
          }
        }
      } catch (cause) {
        if (save === saveVersion) publish({ saveError: message(cause) });
      }
    },
  };
}
