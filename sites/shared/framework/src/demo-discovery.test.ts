import { describe, expect, test } from "bun:test";
import { demoDiscovery, demoTour, demoFrameSandbox } from "./demo-discovery";
import { SEGMENTS } from "../../../pos-inklura-prism/src/lib/segments";
import { MODULE_CATALOG } from "../../../inklura-v2-prism/src/lib/module-catalog";

describe("whole-product demo discovery", () => {
  const c = demoDiscovery();
  test("covers every canonical niche and module without duplicate or invented IDs", () => {
    expect(c.niches.map(n => n.id)).toEqual(SEGMENTS.map(n => n.id));
    expect(c.modules.map(m => m.id)).toEqual(MODULE_CATALOG.map(m => m.slug));
    expect(new Set(c.niches.map(n => n.id)).size).toBe(c.niches.length);
    expect(c.sectors.length).toBeGreaterThan(2);
    expect(c.targets.length).toBeGreaterThan(2);
  });
  test("keeps planned niches separate from the actual training dataset", () => {
    const cheese = c.niches.find(n => n.id === "fromagerie")!;
    expect(cheese.dedicated).toBe(false);
    expect(cheese.trainingHref).toContain("metier=alimentaire");
    expect(c.niches.find(n => n.id === "commune")?.trainingHref).toBeNull();
    expect(c.niches.find(n => n.id === "padel")?.dedicated).toBe(true);
  });
  test("every sector/module/product link refers to a real existing preview", () => {
    const ids = new Set(c.tools.map(t => t.id));
    for (const list of [...c.sectors.map(s => s.tools), ...c.modules.map(m => m.demos), ...c.products.map(p => p.demos), ...c.constructionTrades.map(t => t.tools), ...c.niches.map(n => n.tools)]) {
      expect(list.every(id => ids.has(id))).toBe(true);
    }
    expect(c.modules.find(m => m.id === "quality")?.demos).toEqual([]);
    expect(c.modules.find(m => m.id === "market")?.demos).toEqual([]);
  });
});

describe("per-métier guided tour", () => {
  const c = demoDiscovery();
  test("opens a métier's own training till first, then its absolute product journeys", () => {
    const padel = c.niches.find(n => n.id === "padel")!;
    const tour = demoTour(padel.tools, [{ kind: padel.kind, title: padel.title }]);
    expect(tour[0].steps[0].src).toBe("https://pos.inklura.fr/demo?metier=padel&embed=1");
    expect(demoFrameSandbox(tour[0].steps[0].src)).toBe("allow-scripts allow-same-origin");
    const journey = tour.slice(1).flatMap(ch => ch.steps);
    expect(journey.length).toBeGreaterThan(0);
    expect(journey.every(s => s.src.startsWith("https://www.inklura.fr/apercu"))).toBe(true);
    expect(journey.every(s => demoFrameSandbox(s.src) === "allow-scripts")).toBe(true);
  });
  test("never invents a till for a kind without a curated dataset", () => {
    expect(demoTour(["crm"], [{ kind: "commune", title: "Commune" }]).map(ch => ch.id)).toEqual(["crm"]);
  });
});

describe("native Manage previews in métier tours", () => {
  const c = demoDiscovery();
  test("construction opens on BTP quotes and worksites, contracts, then field interventions", () => {
    const sector = c.sectors.find(s => s.id === "construction")!;
    const tour = demoTour(sector.tools, []);
    expect(tour.map(ch => ch.id).slice(0, 4)).toEqual(["btp", "pilotage-btp", "marches", "interventions"]);
    expect(tour[0].steps.map(s => s.src)).toContain("https://www.inklura.fr/apercu?module=chantiers");
    expect(tour.flatMap(ch => ch.steps).every(s => demoFrameSandbox(s.src) === "allow-scripts")).toBe(true);
  });
  test("BTP trades get the worksite tour; multi-technical maintenance starts on interventions", () => {
    for (const trade of c.constructionTrades) expect(demoTour(trade.tools, [])[0].id).toBe(trade.id === "maintenance-multitechnique" ? "interventions" : "btp");
  });
});
