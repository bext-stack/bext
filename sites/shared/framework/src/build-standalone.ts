import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";

interface StandaloneEntryOptions {
  appDir: string;
  rootLayoutFile: string;
  pages: Array<{ routePath: string; pagePath: string }>;
  apiRoutes: Array<{ routePath: string; filePath: string }>;
  islandManifest: Record<string, string>;
  signalIslandManifest: Record<string, string>;
}

export function createStandaloneEntry(options: StandaloneEntryOptions): string {
  const imports = [`import { createStandaloneFetch } from ${JSON.stringify(join(import.meta.dir, "standalone.ts"))};`];
  let sequence = 0;
  const moduleFor = (file: string) => {
    const name = `Module${sequence++}`;
    imports.push(`import * as ${name} from ${JSON.stringify(file)};`);
    return name;
  };
  const pages = options.pages.map(page => {
    const directory = dirname(page.pagePath);
    const layouts = [moduleFor(join(options.appDir, options.rootLayoutFile))];
    let ancestor = options.appDir;
    for (const segment of relative(options.appDir, directory).split("/").filter(Boolean)) {
      ancestor = join(ancestor, segment);
      if (existsSync(join(ancestor, "layout.tsx"))) layouts.push(moduleFor(join(ancestor, "layout.tsx")));
    }
    const conventions = [
      ["errorBoundary", "error.tsx"], ["notFoundComponent", "not-found.tsx"],
      ["templateComponent", "template.tsx"], ["loadingComponent", "loading.tsx"],
    ].flatMap(([key, file]) => {
      const path = existsSync(join(directory, file)) ? join(directory, file) : join(options.appDir, file);
      return existsSync(path) ? [`${key}: ${moduleFor(path)}.default`] : [];
    });
    return `{path:${JSON.stringify(page.routePath)},page:${moduleFor(page.pagePath)},layouts:[${layouts}],${conventions.join(",")}}`;
  });
  const apiRoutes = options.apiRoutes.map(route => `{path:${JSON.stringify(route.routePath)},handler:${moduleFor(route.filePath)}}`);
  const middlewarePath = join(options.appDir, "middleware.ts");
  const middleware = existsSync(middlewarePath) ? `${moduleFor(middlewarePath)}.default` : "undefined";
  const loader = `<script type="module">const rm=${JSON.stringify(options.islandManifest)},sm=${JSON.stringify(options.signalIslandManifest)};document.querySelectorAll('bext-island[data-component]').forEach(el=>{const map=el.dataset.runtime==='signals'?sm:rm;const url=map[el.dataset.component];if(url)import(url).then(m=>m.mount?.());});</script>`;
  return `${imports.join("\n")}
export const fetch = createStandaloneFetch({pages:[${pages}],apiRoutes:[${apiRoutes}],middleware:${middleware},islandLoaderHtml:${JSON.stringify(loader)}});
export default { fetch };
`;
}
