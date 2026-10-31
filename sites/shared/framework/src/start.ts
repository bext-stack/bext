import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

/** Launch a built standalone artifact. Native PRISM hosting remains separate. */
export async function start(root = process.cwd(), port = Number(process.env.PORT || 3000)) {
  const artifact = resolve(root, ".bext/standalone.js");
  if (!existsSync(artifact)) throw new Error("Missing standalone build. Run bun run build:standalone first.");
  const app = await import(pathToFileURL(artifact).href);
  if (typeof app.fetch !== "function") throw new Error("The standalone artifact does not export fetch(request)");
  const publicDir = realpathSync(resolve(root, "public"));
  return Bun.serve({ port, hostname: process.env.HOST || "127.0.0.1", async fetch(request) {
    if (request.method === "GET" || request.method === "HEAD") {
      let pathname: string;
      try { pathname = decodeURIComponent(new URL(request.url).pathname); }
      catch { return new Response("Bad Request", { status: 400 }); }
      const candidate = resolve(publicDir, "." + pathname);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        const path = realpathSync(candidate);
        const within = relative(publicDir, path);
        if (within !== ".." && !within.startsWith(".." + sep) && !within.startsWith(sep)) {
          const file = Bun.file(path);
          if (await file.exists()) {
            return new Response(request.method === "HEAD" ? null : file,
              { headers: { "Content-Type": file.type || "application/octet-stream" } });
          }
        }
      }
    }
    return app.fetch(request);
  }});
}

if (import.meta.main) {
  if (process.argv.includes("--dev")) {
    const { createServer } = await import("./serve");
    createServer({ root: process.cwd(), mode: "development" });
  } else {
    const server = await start();
    console.log(`PRISM standalone listening on ${server.url}`);
  }
}
