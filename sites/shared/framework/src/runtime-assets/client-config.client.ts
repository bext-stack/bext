export interface ClientRuntimeConfig {
  sel: string;
  vt: boolean;
  sse: string;
  pollMs: number;
  debug: boolean;
  navRoot: string;
  hardParams: string[];
  prefetch: boolean;
  softErrors: boolean;
  navContext: Record<string, string>;
}

export interface BextPageLifecycleGlobal {
  run: (fn: (...args: unknown[]) => void, key?: string) => void;
  load: (url: string, script: HTMLScriptElement | null, vendor?: boolean) => void;
  onDispose: (fn: () => void) => void;
  dispose: () => void;
  cancelReads: () => void;
}

export interface BextNavigateOptions {
  replace?: boolean;
  force?: boolean | number;
}

export interface BextHmrGlobal {
  snapshot?: () => void;
  remountIslands?: () => void;
}

export interface BextRuntimeWindow extends Window {
  __bextSuspense?: { swap: (id: string | number) => void };
  __bextPage?: BextPageLifecycleGlobal;
  __bextDisposeIslandLoader?: () => void;
  __bextNavigate?: (url: string, options?: BextNavigateOptions) => Promise<void>;
  bextReload?: () => void;
}

export interface ViewTransitionDocument {
  startViewTransition?: (callback: () => void) => unknown;
}
