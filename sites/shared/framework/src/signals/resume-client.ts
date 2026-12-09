// @deprecated CLI-05 / SRV-06 temporary filesystem bridge.
// Implementation moved to `../../experimental/resumable/resume-client.ts`
// (`@bext-stack/framework/experimental/resumable/client`).
// Not exported from `package.json` product subpaths, `src/index.ts`, or
// `src/signals/index.ts`. Retained strictly until SRV-06 updates or atticks
// the hardcoded path in `crates/bext-server/src/ssr_pipeline/prism.rs:6337`.
export * from "../../experimental/resumable/resume-client";
