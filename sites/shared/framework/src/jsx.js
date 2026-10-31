"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeHtml = escapeHtml;
exports.asAsyncIterable = asAsyncIterable;
exports.collect = collect;
exports.h = h;
exports.Raw = Raw;
exports.Fragment = Fragment;
exports.jsx = _jsx;
exports.jsxs = _jsx;
exports.jsxDEV = _jsx;
const VOID_ELEMENTS = new Set([
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
]);
const ATTR_ALIASES = {
    className: "class",
    htmlFor: "for",
    httpEquiv: "http-equiv",
    tabIndex: "tabindex",
    crossOrigin: "crossorigin",
    autoComplete: "autocomplete",
    autoFocus: "autofocus",
};
// Exported so the build-time PRISM compile pass (bext-core's
// `prism_compile`) can import this exact function and avoid a
// per-file inline helper. Keeping the implementation small and
// match-exact-with-formatAttrs is the load-bearing equivalence
// guarantee for compiled output.
//
// indexOf bail-out: if the input has none of the 4 special chars
// we'd replace, the whole function is a no-op. Saves 4 regex
// allocations on the cold path (most Tailwind class strings, most
// leaf labels).
const ESC_RE = /[&<>"]/;
function escapeHtml(s) {
    if (!ESC_RE.test(s))
        return s;
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
/** Recursively flatten arrays + drop nullish/booleans, BUT preserve
 *  Promises and AsyncIterables (don't coerce them to "[object Promise]"). */
function flat(children) {
    const result = [];
    for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child == null || child === false || child === true)
            continue;
        if (Array.isArray(child))
            result.push(...flat(child));
        else
            result.push(child);
    }
    return result;
}
function isAsync(v) {
    if (v == null)
        return false;
    const t = typeof v;
    if (t === "string" || t === "number" || t === "boolean")
        return false;
    if (t === "object" || t === "function") {
        if (typeof v.then === "function")
            return true;
        if (typeof v[Symbol.asyncIterator] === "function")
            return true;
    }
    return false;
}
function formatStyle(style) {
    let out = "";
    let first = true;
    for (const k in style) {
        if (!first)
            out += ";";
        first = false;
        out += k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase()) + ":" + style[k];
    }
    return out;
}
function formatAttrs(props) {
    if (!props)
        return "";
    let out = "";
    for (const key in props) {
        if (key === "children" || key === "key" || key === "ref")
            continue;
        if (key === "dangerouslySetInnerHTML")
            continue;
        const value = props[key];
        if (value == null || value === false)
            continue;
        const attr = ATTR_ALIASES[key] ?? key;
        if (value === true) {
            out += " " + attr;
        }
        else if (key === "style" && typeof value === "object") {
            out += ` style="${escapeHtml(formatStyle(value))}"`;
        }
        else if (typeof value === "string") {
            out += ` ${attr}="${escapeHtml(value)}"`;
        }
        else {
            out += ` ${attr}="${escapeHtml(String(value))}"`;
        }
    }
    return out;
}
/** Coerce any Renderable into AsyncIterable<string>. The host iterator
 *  pumps these into the HTTP response body. Pure adapter — order of
 *  yields exactly matches the order the engine reaches the values. */
async function* asAsyncIterable(value) {
    if (value == null || value === false || value === true)
        return;
    if (typeof value === "string") {
        yield value;
        return;
    }
    if (typeof value === "number") {
        yield String(value);
        return;
    }
    if (Array.isArray(value)) {
        for (const v of value)
            yield* asAsyncIterable(v);
        return;
    }
    // Promise<Renderable>
    if (typeof value.then === "function") {
        const resolved = await value;
        yield* asAsyncIterable(resolved);
        return;
    }
    // AsyncIterable<Renderable>
    if (typeof value[Symbol.asyncIterator] === "function") {
        for await (const item of value) {
            yield* asAsyncIterable(item);
        }
        return;
    }
    // Defensive — shouldn't reach here for well-typed components.
    yield escapeHtml(String(value));
}
/** Drain an AsyncIterable<string> into a single string. Used by tests
 *  and by the host's non-streaming fallback. Streaming consumers should
 *  iterate directly via `for await`. */
async function collect(iter) {
    let out = "";
    for await (const chunk of iter)
        out += chunk;
    return out;
}
/** The JSX factory.
 *
 *  Returns a string when the entire subtree resolves synchronously
 *  (zero allocations beyond the existing string concat). Returns an
 *  `AsyncIterable<string>` (or `Promise<string>` from a component) as
 *  soon as anything async is encountered, so the streaming host can
 *  pipe chunks to the response without buffering. */
function h(tag, props, ...children) {
    // Component invocation. We don't know yet whether the result is
    // sync or async — pass it back to the caller as-is. The runtime
    // adapters (`asAsyncIterable`) handle either.
    if (typeof tag === "function") {
        if (children.length === 0) {
            // No children — pass props directly, skip the {...props} clone.
            return tag(props ?? {});
        }
        const merged = { ...props };
        const flatChildren = flat(children);
        merged.children = flatChildren.length === 1 ? flatChildren[0] : flatChildren;
        return tag(merged);
    }
    const attrs = formatAttrs(props);
    // dangerouslySetInnerHTML — sync, regardless of children (which are dropped).
    if (props?.dangerouslySetInnerHTML?.__html != null) {
        return `<${tag}${attrs}>${props.dangerouslySetInnerHTML.__html}</${tag}>`;
    }
    // Void elements (self-closing) — sync.
    if (VOID_ELEMENTS.has(tag)) {
        return `<${tag}${attrs}>`;
    }
    // Element body. Fast-path the common cases: zero/one primitive
    // children, then all-primitive children (skip flat() allocation
    // and Array.join entirely). Fall through to the general path for
    // arrays / mixed / async children.
    const len = children.length;
    if (len === 0)
        return `<${tag}${attrs}></${tag}>`;
    if (len === 1) {
        const c = children[0];
        if (c == null || c === false || c === true)
            return `<${tag}${attrs}></${tag}>`;
        const t = typeof c;
        if (t === "string")
            return `<${tag}${attrs}>${c}</${tag}>`;
        if (t === "number" || t === "boolean")
            return `<${tag}${attrs}>${c}</${tag}>`;
        // else fall through to general path
    }
    let allPrimitive = true;
    for (let i = 0; i < len; i++) {
        const c = children[i];
        if (c == null || c === false || c === true)
            continue;
        if (Array.isArray(c)) {
            allPrimitive = false;
            break;
        }
        const t = typeof c;
        if (t !== "string" && t !== "number") {
            allPrimitive = false;
            break;
        }
    }
    if (allPrimitive) {
        let body = "";
        for (let i = 0; i < len; i++) {
            const c = children[i];
            if (c == null || c === false || c === true)
                continue;
            body += c; // implicit toString for numbers
        }
        return `<${tag}${attrs}>${body}</${tag}>`;
    }
    // General path: handle arrays + falsy + Promises/iters.
    const flatChildren = flat(children);
    let anyAsync = false;
    for (let i = 0; i < flatChildren.length; i++) {
        if (isAsync(flatChildren[i])) {
            anyAsync = true;
            break;
        }
    }
    if (!anyAsync) {
        return `<${tag}${attrs}>${flatChildren.join("")}</${tag}>`;
    }
    return asyncElement(tag, attrs, flatChildren);
}
async function* asyncElement(tag, attrs, children) {
    yield `<${tag}${attrs}>`;
    for (const child of children)
        yield* asAsyncIterable(child);
    yield `</${tag}>`;
}
/** Pass-through HTML, no escape applied. The opt-out for the
 *  auto-escape default introduced alongside `[render] auto_escape_children`.
 *
 *  Today bext's JSX runtime treats string children as already-rendered
 *  HTML (passthrough). When auto-escape is enabled (config flag) string
 *  children are escaped by default; `Raw` is the explicit "I really do
 *  mean HTML" opt-out:
 *
 *    <p>{user.bio}</p>                  // escaped (when flag is on)
 *    <p><Raw html={renderedMarkdown} /></p>  // passthrough
 *
 *  Use sparingly. The argument MUST be a string the caller has already
 *  vetted as safe HTML — otherwise this is an XSS primitive. Async
 *  values are accepted (Promise<string> / AsyncIterable<string>) so a
 *  streamed-MDX child works without a wrapper. */
function Raw(props) {
    const v = props?.html;
    if (v == null)
        return "";
    if (typeof v === "string")
        return v;
    if (typeof v.then === "function") {
        return (async function* () {
            const s = await v;
            yield s == null ? "" : String(s);
        })();
    }
    if (typeof v[Symbol.asyncIterator] === "function") {
        return (async function* () {
            for await (const chunk of v) yield String(chunk);
        })();
    }
    return String(v);
}
/** JSX `<>...</>` fragment. Same sync-vs-async logic as element children. */
function Fragment(props) {
    const c = props.children;
    if (c == null)
        return "";
    const arr = Array.isArray(c) ? flat(c) : [c];
    let anyAsync = false;
    for (let i = 0; i < arr.length; i++) {
        if (isAsync(arr[i])) {
            anyAsync = true;
            break;
        }
    }
    if (!anyAsync)
        return arr.join("");
    return (async function* () {
        for (const child of arr) yield* asAsyncIterable(child);
    })();
}
// ── Automatic JSX runtime exports ──────────────────────────────────────
// SWC / tsc-rs's `jsx: "react-jsx"` mode emits
//   `import { jsx, jsxs, Fragment } from "<jsxImportSource>/jsx-runtime"`
// at every JSX call site. We provide those bindings HERE (instead of in
// a separate `jsx-runtime.ts`) so a single bundled module satisfies
// both the framework's primitives and the compiled-JSX import target.
//
// Why merged: bext-turbopack's closure walker only inlines a module
// once into `globalThis.__modules`. The page's compiled code emits
// `require("/abs/.../jsx-runtime.ts")`; resolving that to the SAME
// abs path the walker already inlined (jsx.ts) means the runtime
// finds the bindings without needing a second registry entry.
// Package.json `./jsx-runtime` re-points to `./src/jsx.ts` for this
// reason.
function _jsx(tag, props, _key) {
    const { children, ...rest } = props || {};
    if (children != null) {
        if (Array.isArray(children))
            return h(tag, rest, ...children);
        return h(tag, rest, children);
    }
    return h(tag, rest);
}
