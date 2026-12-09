import { runRoute } from "./prism-runtime";
import type { RunRouteArgs } from "./prism-runtime";
import { firstMatch, specificityCmp } from "./prism-match";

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

/** Bun/Fetch entry point. Uses the same route lifecycle as native PRISM. */
export function createStandaloneFetch(options: StandaloneOptions): (request: Request) => Promise<Response> {
  const pages = [...options.pages].sort((a, b) => specificityCmp(a.path, b.path));
  const apiRoutes = [...options.apiRoutes].sort((a, b) => specificityCmp(a.path, b.path));
  return async (request) => {
    try {
      const path = new URL(request.url).pathname.replace(/\/$/, "") || "/";
      const intercepted = await options.middleware?.(request, { path });
      if (intercepted instanceof Response) return intercepted;
      if (path === "/api" || path.startsWith("/api/")) {
        const matchedApi = firstMatch(path, apiRoutes, (r) => r.path);
        if (matchedApi) {
          const { route, params } = matchedApi;
          const method = request.method.toUpperCase();
          const handler = route.handler[method] ?? (method === "HEAD" ? route.handler.GET : undefined) ?? route.handler.default;
          if (typeof handler !== "function") return new Response("Method Not Allowed", { status: 405 });
          const result = await handler(request, { params });
          const response = result instanceof Response ? result : Response.json(result ?? null);
          return method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
        }
        return new Response("Not Found", { status: 404 });
      }
      const matchedPage = firstMatch(path, pages, (r) => r.path);
      if (matchedPage) {
        const { route, params } = matchedPage;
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
