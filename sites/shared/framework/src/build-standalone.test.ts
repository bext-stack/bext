import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { build } from "./build";
import { start } from "./start";
import { createServer } from "./serve";

const root = mkdtempSync(join(tmpdir(), "prism-standalone-"));
const write = (name: string, text: string) => {
  const path = join(root, name); mkdirSync(resolve(path, ".."), { recursive: true }); writeFileSync(path, text);
};
let fetchApp: (request: Request) => Promise<Response>;
let fetchNative: (request: string) => string;
const request = (path: string, init?: RequestInit) => new Request("https://fixture.test" + path, init);

beforeAll(async () => {
  mkdirSync(join(root, "node_modules/@bext-stack"), { recursive: true });
  symlinkSync(resolve(import.meta.dir, ".."), join(root, "node_modules/@bext-stack/framework"));
  const source = (text: string) => 'import { h } from "@bext-stack/framework/jsx-runtime";\n' + text;
  write("package.json", '{"type":"module"}');
  write("public/asset.txt", "built asset");
  write("private.txt", "Must not be served");
  symlinkSync("../private.txt", join(root, "public/leak.txt"));
  write("src/app/layout.tsx", source('export default ({children,route}:any)=>h("html",{lang:route.pathname.startsWith("/en")?"en":"fr"},h("head",null,h("title",null,"Default")),h("body",null,children));'));
  write("src/app/page.tsx", source('export const metadata={title:"Built page"};export default ()=>h("h1",null,"Ready");'));
  write("src/app/en/page.tsx", source('export const loader=async ({request}:any)=>({name:new URL(request.url).pathname});export default ({data}:any)=>h("h1",null,data.name);'));
  write("src/app/items/[id]/page.tsx", source('export const loader=async ({params,request}:any)=>({name:params.id+":"+new URL(request.url).searchParams.get("name")});export default ({data}:any)=>h("h1",null,data.name);'));
  write("src/app/items/new/page.tsx", source('export default ()=>h("h1",null,"Static wins");'));
  write("src/app/private/page.tsx", source('export const loader=async ()=>{throw new Response(null,{status:302,headers:{location:"/login"}})};export default ()=>h("h1",null,"Must not render");'));
  write("src/app/form/page.tsx", source('export const action=async ({request}:any)=>({value:(await request.formData()).get("name")});export default ({actionData}:any)=>h("h1",null,actionData?.value||"Form");'));
  write("src/app/(group)/layout.tsx", source('export default ({children}:any)=>h("section",{id:"group-layout"},children);'));
  write("src/app/(group)/grouped/page.tsx", source('export default ()=>h("h1",null,"Grouped route");'));
  write("src/app/broken/page.tsx", source('export const loader=async ()=>{throw new Error("Fixture error")};export default ()=>h("h1",null,"Must not render");'));
  write("src/app/broken/error.tsx", source('export default ({error}:any)=>h("h1",null,error.message);'));
  write("src/app/bytes/page.tsx", source('export const loader=()=>new Response(new Uint8Array([0,1,2,255]),{headers:{"content-type":"image/png"}});export default ()=>h("h1",null,"Unused");'));
  write("src/app/empty/page.tsx", source('export const loader=()=>new Response(null,{status:204});export default ()=>h("h1",null,"Unused");'));
  write("src/app/middleware.ts", 'export default (_request:Request,{path}:any)=>path==="/blocked"?new Response("Intercepted",{status:418}):undefined;');
  write("src/app/api/items/[id]/route.ts", 'export async function POST(request:Request,{params}:any){return Response.json({id:params.id,input:await request.json()},{status:201})}');
  write("src/app/api/binary/route.ts", 'export function GET(){return new Response(new Uint8Array([0,1,2,255]),{headers:{"content-type":"image/png"}})}');
  await build({ root, target: "bun" });
  fetchApp = (await import(join(root, ".bext/standalone.js"))).fetch;
  await build({ root, target: "native" });
  await import(join(root, ".bext/production.js"));
  fetchNative = (globalThis as any).__fetch;
}, 15000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the actual built artifact renders PRISM HTML and metadata instead of escaped React text", async () => {
  const response = await fetchApp(request("/"));
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(html).toStartWith("<!DOCTYPE html>");
  expect(html).toContain("<h1>Ready</h1>");
  expect(html).toContain("<title>Built page</title>");
  expect(html).not.toContain("&lt;html");
  expect(html).not.toContain("<!-- -->");
});
test("async loaders receive the real request, locale, decoded params and query without caching another request", async () => {
  const english = await (await fetchApp(request("/en"))).text();
  expect(english).toContain('lang="en"');
  expect(english).toContain("<h1>/en</h1>");
  for (const name of ["<script>one</script>", "two"]) {
    const response = await fetchApp(request("/items/a%20b?name="+encodeURIComponent(name)));
    const html = await response.text();
    expect(html).toContain("a b:");
    expect(html).not.toContain("<script>one</script>");
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect(await (await fetchApp(request("/items/new"))).text()).toContain("Static wins");
});
test("loader redirects and form actions keep their HTTP semantics", async () => {
  const response = await fetchApp(request("/private"));
  expect(response.status).toBe(302); expect(response.headers.get("location")).toBe("/login");
  const form = await fetchApp(request("/form",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:"name=Submitted"}));
  expect(await form.text()).toContain("<h1>Submitted</h1>");
  const empty=await fetchApp(request("/empty"));expect(empty.status).toBe(204);expect(await empty.text()).toBe("");
});
test("route groups, nested layouts, error boundaries and middleware work in the built artifact", async () => {
  const grouped=await (await fetchApp(request("/grouped"))).text();
  expect(grouped).toContain('<section id="group-layout"><h1>Grouped route</h1></section>');
  const error=await fetchApp(request("/broken"));expect(error.status).toBe(500);expect(await error.text()).toContain("Fixture error");
  const blocked=await fetchApp(request("/blocked"));expect(blocked.status).toBe(418);expect(await blocked.text()).toBe("Intercepted");
});
test("native synchronous artifacts render strings without React escaping and reject unsupported loaders", () => {
  const page=JSON.parse(fetchNative(JSON.stringify({pathname:"/",method:"GET",headers:[]})));
  expect(page.body).toStartWith("<!DOCTYPE html>");expect(page.body).toContain("<h1>Ready</h1>");
  expect(page.body).not.toContain("<!-- -->");
  const privatePage=JSON.parse(fetchNative(JSON.stringify({pathname:"/private",method:"GET",headers:[]})));
  expect(privatePage.status).toBe(500);expect(privatePage.body).not.toContain("Must not render");
});
test("async dynamic API handlers retain status, payload and binary bytes", async () => {
  const response = await fetchApp(request("/api/items/abc",{method:"POST",headers:{"content-type":"application/json"},body:'{"name":"test"}'}));
  expect(response.status).toBe(201);expect(await response.json()).toEqual({id:"abc",input:{name:"test"}});
  const binary=await fetchApp(request("/api/binary"));
  expect(new Uint8Array(await binary.arrayBuffer())).toEqual(new Uint8Array([0,1,2,255]));
});
test("the production launcher serves the built artifact and its assets", async () => {
  const server=await start(root,0);
  try {
    const page=await fetch(server.url);expect(page.status).toBe(200);expect(await page.text()).toContain("<h1>Ready</h1>");
    const asset=await fetch(new URL("/asset.txt",server.url));expect(await asset.text()).toBe("built asset");
    const head=await fetch(server.url,{method:"HEAD"});expect(await head.text()).toBe("");
    const leak=await fetch(new URL("/leak.txt",server.url));expect(leak.status).toBe(404);expect(await leak.text()).not.toContain("Must not be served");
  } finally { await server.stop(true); }
});
test("the Bun PRISM server reads framed responses without a global JSON workaround", async () => {
  expect((globalThis as any).__bext_skip_binary_resp).toBeUndefined();
  const server=createServer({root,port:0,hostname:"127.0.0.1",mode:"production"});
  try {
    const page=await fetch(server.url);expect(page.status).toBe(200);expect(await page.text()).toContain("<h1>Ready</h1>");
    const bytes=await fetch(new URL("/bytes",server.url));
    expect(new Uint8Array(await bytes.arrayBuffer())).toEqual(new Uint8Array([0,1,2,255]));
    const empty=await fetch(new URL("/empty",server.url));expect(empty.status).toBe(204);expect(await empty.text()).toBe("");
  } finally { await server.stop(true); }
});
