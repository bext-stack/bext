/** Discovery joins canonical product taxonomies; it never grants capabilities.
 * Private workspace readiness remains authoritative in the demo backend. */
import { INDUSTRY_CATALOGUE } from "../../../inklura-v2-prism/src/lib/industry-catalogue";
import { BTP_TRADES } from "../../../inklura-v2-prism/src/lib/btp-offer";
import { DEMO_CATALOGUE, DEMO_GROUPS } from "../../../inklura-v2-prism/src/lib/demo-catalogue";
import { MODULE_CATALOG } from "../../../inklura-v2-prism/src/lib/module-catalog";
import { PRODUCTS, PACKAGES, TARGETS, productName } from "../../../inklura-v2-prism/src/lib/offer";
import { FAMILIES, SEGMENTS } from "../../../pos-inklura-prism/src/lib/segments";
import { DEMO_SHOP_BY_KIND, trainingDemoHref } from "../../../pos-inklura-prism/src/lib/demo-entry";

const byModule: Record<string, string[]> = {
  crm: ["crm", "contrats", "pipeline"], projects: ["projets", "btp"], accounting: ["factures", "devis", "comptabilite"], pos: ["pos", "restaurant", "cuisine", "stocks"],
  ecommerce: ["commandes", "approvisionnement", "collect", "stocks"], "resource-booking": ["planning", "reservations"], events: ["evenements", "groupes", "tickets"],
  hr: ["equipe", "conges", "pointages"], "field-service": ["interventions", "tournees"], helpdesk: ["support"], equipment: ["interventions"], maintenance: ["maintenance", "interventions"],
  manufacturing: ["fabrication"], reviews: ["avis"], automation: ["automatisations"],
  communications: ["campagnes", "mail", "sms"], loyalty: ["fidelite", "tickets", "cadeaux"], engagement: ["engagement", "carte"], cms: ["site"], "site-builder": ["site"], helpdesk: ["aide"],
  magazine: ["editions", "editeur", "liseuse"], "press-center": ["editeur"], contributions: ["editeur"],
};
const byIndustry: Record<string, { tools: string[]; training: string[] }> = {
  construction: { tools: ["btp", "pilotage-btp", "marches", "interventions", "tournees", "devis", "crm", "factures", "pointages"], training: [] },
  "professional-services": { tools: ["crm", "devis", "contrats", "projets", "factures", "support", "comptabilite", "automatisations", "pipeline", "site"], training: [] },
  "presse-magazines": { tools: ["editions", "editeur", "liseuse", "campagnes", "mail", "sms"], training: [] },
  retail: { tools: ["commandes", "approvisionnement", "stocks", "fidelite", "collect", "avis", "tickets", "cadeaux", "site"], training: ["boutique", "alimentaire"] },
  "cultural-tourism": { tools: ["evenements", "groupes", "tickets", "cadeaux", "site"], training: ["musee", "spectacle"] },
  sports: { tools: ["planning", "reservations", "tickets", "groupes", "aide"], training: ["padel", "squash", "football", "handball"] },
  leisure: { tools: ["planning", "evenements", "reservations", "fidelite", "groupes", "tickets"], training: ["musee", "spectacle"] },
  education: { tools: ["planning", "evenements", "groupes", "reservations", "site"], training: [] },
  healthcare: { tools: ["crm", "factures", "site", "aide"], training: [] },
  logistics: { tools: ["interventions", "tournees", "maintenance", "approvisionnement", "commandes", "stocks", "crm", "pointages"], training: [] },
  manufacturing: { tools: ["fabrication", "approvisionnement", "stocks", "commandes", "maintenance", "crm", "pointages"], training: [] },
};
// Curated datasets are narrower than the onboarding taxonomy. Every other
// segment remains planned, with an explicitly labelled related family example.
const sampleSegment: Record<string, string> = { restaurant: "restaurant", bar: "cafe", boutique: "mode", alimentaire: "boulangerie", musee: "musee", spectacle: "theatre", football: "football", handball: "handball", squash: "squash", padel: "padel" };
const familyExamples: Record<string, string[]> = { restauration: ["restaurant", "cuisine", "reservations", "fidelite", "avis", "carte"], bars: ["restaurant", "fidelite", "cadeaux", "carte"], alimentaire: ["commandes", "approvisionnement", "stocks", "fidelite", "collect"], boutiques: ["commandes", "stocks", "fidelite", "collect", "avis", "tickets", "site"], culture: ["evenements", "groupes", "tickets", "site"], sport: ["planning", "reservations", "tickets", "aide"], public: ["evenements", "planning", "groupes", "reservations", "site"] };

const WWW = "https://www.inklura.fr";
export type DemoTourChapter = { id: string; title: string; icon: string; steps: { label: string; hint: string; src: string }[] };
/** Hosted products keep their own storage; marketing previews stay opaque. */
export function demoFrameSandbox(src: string): string {
  return /^https:\/\/(pos|liseuse)\.inklura\.fr\//.test(src) ? "allow-scripts allow-same-origin" : "allow-scripts";
}
/** The guided preview for one métier: its curated training till first (the
 * same hosted frame as the inklura.fr hero), then the related product journeys. */
export function demoTour(tools: string[], training: { kind: string; title: string }[]): DemoTourChapter[] {
  const tills = training.filter(t => trainingDemoHref(t.kind)).slice(0, 2).map(t => ({ id: "pos-" + t.kind, title: "Caisse · " + t.title, icon: "monitor",
    steps: [{ label: "Encaissement", hint: "Choisissez un profil de formation et essayez une commande. Ventes non comptabilisées.", src: trainingDemoHref(t.kind)! + "&embed=1" }] }));
  const journeys = tools.filter(id => id !== "pos").flatMap(id => DEMO_CATALOGUE.filter(d => d.id === id)).map(d => ({ id: d.id, title: d.label, icon: d.icon,
    steps: d.steps.map(s => ({ label: s.label, hint: s.hint, src: s.src.startsWith("/") ? WWW + s.src : s.src })) }));
  return [...tills, ...journeys];
}

export function demoDiscovery() {
  const tools = DEMO_CATALOGUE.map(d => ({ id: d.id, group: d.group, title: d.label, description: d.description, steps: d.steps.length, href: "https://www.inklura.fr/demos?demo=" + d.id }));
  return {
    sectors: INDUSTRY_CATALOGUE.map(s => {
      const id = s.href.split("/").pop()!;
      return { id, title: s.title, description: s.desc, href: "https://www.inklura.fr" + s.href, ...(byIndustry[id] || { tools: [], training: [] }) };
    }),
    families: FAMILIES.map(f => ({ id: f.id, title: f.label, description: f.hint })),
    niches: SEGMENTS.map(s => ({ id: s.id, title: s.label, description: s.hint, family: s.family, kind: s.kind,
      dedicated: sampleSegment[s.kind] === s.id && !!DEMO_SHOP_BY_KIND[s.kind],
      trainingHref: trainingDemoHref(s.kind), sampleTitle: SEGMENTS.find(n => n.id === sampleSegment[s.kind])?.label || null,
      tools: familyExamples[s.family] || [],
    })),
    constructionTrades: BTP_TRADES.map(t => ({ id: t.slug, title: t.name, description: t.lead, dedicated: false, href: "https://www.inklura.fr/industries/construction/" + t.slug, tools: t.slug === "maintenance-multitechnique" ? ["interventions", "tournees", "maintenance", "devis", "factures", "pointages"] : ["btp", "marches", "interventions", "tournees", "devis", "factures", "pointages"] })),
    groups: DEMO_GROUPS.map(g => ({ id: g.id, title: g.label })), tools,
    modules: MODULE_CATALOG.map(m => ({ id: m.slug, title: m.name, featureCount: m.features.length, demos: byModule[m.slug] || [] })),
    products: PRODUCTS.map(p => ({ id: p.slug, title: productName(p), status: p.status, modules: p.modules, demos: [...new Set(p.modules.flatMap(m => byModule[m] || []))] })),
    packages: PACKAGES.map(p => ({ id: p.slug, title: p.name, products: p.products })),
    targets: TARGETS.map(t => ({ title: t.name, package: t.pack, description: t.need })),
  };
}
