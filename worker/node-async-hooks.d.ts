// The one Node API the Worker uses (available through the nodejs_compat flag), without pulling in all Node types.
declare module 'node:async_hooks' {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, fn: () => R): R;
  }
}
