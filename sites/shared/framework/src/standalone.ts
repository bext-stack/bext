import { runRoute } from "./prism-runtime";
import type { RunRouteArgs } from "./prism-runtime";

type Module = Record<string, any>;
export interface StandalonePage {
  path: string;
  page: Module;
  layouts: Module[];
  errorBoundary?: RunRouteArgs["errorBoundary"];
  notFoundComponent?: RunRouteArgs["notFoundComponent"];
  templateComponent?: RunRouteArgs["templateComponent"];
  loadingComponent?: RunRouteArgs["loadingComponent"];
}
export interface StandaloneOptions {
  pages: StandalonePage[];
  apiRoutes: Array<{ path: string; handler: Module }>;
  middleware?: (request: Request, context: { path: string }) => Response | void | Promise<Response | void>;
  islandLoaderHtml: string;
}

function paramsFor(path: string, pattern: string): Record<string, string> | null {
  const parts = path.split("/").filter(Boolean);
  const segments = pattern.split("/").filter(Boolean);
  const params: Record<string, string> = Object.create(null);
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const optional = segment.startsWith("[[...");
    if (optional || segment.startsWith("[...")) {
      if (!optional && i >= parts.length) return null;
      params[segment.slice(optional ? 5 : 4, optional ? -2 : -1)] = parts.slice(i).map(decodeURIComponent).join("/");
      return params;
    }
    if (i >= parts.length) return null;
    if (segment.startsWith("[")) params[segment.slice(1, -1)] = decodeURIComponent(parts[i]);
    else if (segment !== parts[i]) return null;
  }
  return parts.length === segments.length ? params : null;
}

function precedence(a: { path: string }, b: { path: string }): number {
  const left = a.path.split("/").filter(Boolean), right = b.path.split("/").filter(Boolean);
  const rank = (part: string) => part.startsWith("[[...") ? 0 : part.startsWith("[...") ? 1 : part.startsWith("[") ? 2 : 3;
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = rank(right[i]) - rank(left[i]);
    if (difference) return difference;
  }
  return left.length - right.length;
}

/** Bun/Fetch entry point. Uses the same route lifecycle as native PRISM. */
export function createStandaloneFetch(options: StandaloneOptions): (request: Request) => Promise<Response> {
  const pages = [...options.pages].sort(precedence);
  const apiRoutes = [...options.apiRoutes].sort(precedence);
  return async (request) => {
    try {
      const path = new URL(request.url).pathname.replace(/\/$/, "") || "/";
      const intercepted = await options.middleware?.(request, { path });
      if (intercepted instanceof Response) return intercepted;
      if (path === "/api" || path.startsWith("/api/")) {
        for (const route of apiRoutes) {
          const params = paramsFor(path, route.path);
          if (!params) continue;
          const method = request.method.toUpperCase();
          const handler = route.handler[method] ?? (method === "HEAD" ? route.handler.GET : undefined) ?? route.handler.default;
          if (typeof handler !== "function") return new Response("Method Not Allowed", { status: 405 });
          const result = await handler(request, { params });
          const response = result instanceof Response ? result : Response.json(result ?? null);
          return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
        }
        return new Response("Not Found", { status: 404 });
      }
      for (const route of pages) {
        const params = paramsFor(path, route.path);
        if (!params) continue;
        const url = new URL(request.url);
        const searchParams: Record<string, string | string[]> = Object.create(null);
        for (const [key, value] of url.searchParams) {
          const prior = searchParams[key];
          searchParams[key] = prior === undefined ? value : Array.isArray(prior) ? [...prior, value] : [prior, value];
        }
        const result = await runRoute({
          Page: route.page.default,
          layouts: route.layouts.map(layout => layout.default),
          layoutMetadata: route.layouts,
          loader: route.page.getServerData ?? route.page.loader,
          action: route.page.action,
          staticMetadata: route.page.metadata,
          generateMetadata: route.page.generateMetadata,
          dynamic: route.page.dynamic,
          revalidate: route.page.revalidate,
          errorBoundary: route.errorBoundary,
          notFoundComponent: route.notFoundComponent,
          templateComponent: route.templateComponent,
          loadingComponent: route.loadingComponent,
          islandLoaderHtml: options.islandLoaderHtml,
          envelope: { params, searchParams, request: { url: request.url, method: request.method,
            headers: Object.fromEntries(request.headers),
            body: request.method === "GET" || request.method === "HEAD" ? null : await request.text() } },
        });
        if (result.kind === "response") {
          const bytes = result.body_encoding === "base64" ? Uint8Array.from(atob(result.body), char => char.charCodeAt(0)) : result.body;
          return new Response(request.method === "HEAD" || [204, 205, 304].includes(result.status) ? null : bytes,
            { status: result.status, headers: result.headers });
        }
        return new Response(request.method === "HEAD" ? null : String(result.body),
          { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
      return new Response("Not Found", { status: 404 });
    } catch (error) {
      if (error instanceof Response) return error;
      console.error("[prism:standalone]", error);
      return new Response("Internal Server Error", { status: 500 });
    }
  };
}
