// @deprecated CLI-05 / SRV-06 temporary filesystem bridge.
// Implementation moved to `../experimental/cells.ts` (`@bext-stack/framework/experimental/cells`).
// Not exported from `package.json` product subpaths or `src/index.ts`.
// Retained strictly until SRV-06 atticks `crates/bext-cells` and removes the
// hardcoded path reads in `crates/bext-server/src/cells_bundle_tests.rs` and
// `crates/bext-server/tests/cells_e2e_support/mod.rs`.
export * from "../experimental/cells";
