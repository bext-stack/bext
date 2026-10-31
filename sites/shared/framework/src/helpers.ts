/**
 * Lightweight page helpers — can be safely imported from client code.
 * No Node.js builtins, no heavy dependencies.
 */

export class Redirect {
  constructor(public url: string, public status: 301 | 302 | 307 | 308 = 302) {}
}

export class NotFound {}

export function redirect(url: string, status: 301 | 302 | 307 | 308 = 302): never {
  throw new Redirect(url, status);
}

export function notFound(): never {
  throw new NotFound();
}

// The Bun dev server (serve.ts) registers its cache invalidation here when it
// loads, so these work under `createServer` without the barrel importing the
// 120 KB server into every PRISM bundle. Elsewhere they are no-ops; bext's own
// tag invalidation is `revalidateTag` from `@bext-stack/framework/cache`.
type ServeRevalidate = { path(path: string): void; tag(tag: string): void };

export function revalidatePath(path: string) {
  (globalThis as { __bextServeRevalidate?: ServeRevalidate }).__bextServeRevalidate?.path(path);
}

export function revalidateTag(tag: string) {
  (globalThis as { __bextServeRevalidate?: ServeRevalidate }).__bextServeRevalidate?.tag(tag);
}
