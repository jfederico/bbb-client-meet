import { useSyncExternalStore } from 'react';

interface Store<S> {
  state: S;
  subscribe(fn: () => void): () => void;
}

/** Read a MeetSession / MediaController snapshot from React. */
export function useStore<S>(store: Store<S>): S {
  return useSyncExternalStore(
    (fn) => store.subscribe(fn),
    () => store.state,
  );
}
