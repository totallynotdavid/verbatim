import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { errorMessage } from "./api";

export type Resource<T> = {
  data: T | null;
  error: string | null;
  /** Fetches again without clearing what is shown. */
  reload: () => Promise<void>;
};

/** Loads one API value on mount. The loader is read once: key the component to load a different value. */
export function useResource<T>(loader: () => Promise<T>): Resource<T> {
  const [load] = useState(() => loader);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [load]);

  useEffect(() => {
    let live = true;
    load().then(
      (value) => {
        if (live) setData(value);
      },
      (cause: unknown) => {
        if (live) setError(errorMessage(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [load]);

  return { data, error, reload };
}

/** Calls `tick` every `ms` while `ms` is set, for screens that wait on the Worker's queue. */
export function usePoll(tick: () => unknown, ms: number | null): void {
  const onTick = useEffectEvent(tick);
  useEffect(() => {
    if (!ms) return;
    const timer = window.setInterval(() => void onTick(), ms);
    return () => window.clearInterval(timer);
  }, [ms]);
}
