/**
 * Builds the compact, English-only public knowledge bundle (`data/boltwiki-index.json`)
 * from the public BoltWiki website data files (never touches private factory-manual DBs).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_ROOT = path.resolve(__dirname, "..");
const SITE_DATA = process.env.BOLTWIKI_SITE_DATA || path.resolve(MCP_ROOT, "..", "reflections", "data");
const OUT_FILE = path.join(MCP_ROOT, "data", "boltwiki-index.json");

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(SITE_DATA, rel), "utf8"));

function cleanDtc(raw) {
  if (!raw || typeof raw !== "string") return [];
  const hits = raw.toUpperCase().match(/\b[PBCU][0-9A-F]{4}\b/g) || [];
  return [...new Set(hits)].slice(0, 4);
}

function cleanModelName(name) {
  if (!name) return "";
  const s = String(name).trim();
  if (s === s.toLowerCase()) {
    if (/^[a-z]{1,2}\d/.test(s)) return s.toUpperCase();
    return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }
  return s;
}

function build() {
  const primitivesRaw = readJson("primitives.json");
  const partsRaw = readJson("parts.json");
  const vehiclesRaw = readJson("vehicles.json");
  const crosslinksRaw = readJson("vehicle-crosslinks.json");
  const articlesRaw = readJson("articles.json");
  const trackARaw = readJson("track-a-guides.json");
  const cadRaw = readJson(path.join("cad", "catalog.json"));

  // 1. 69 verified shop diagnostic test primitives (exact key-state, circuit-state & pass/fail metrics)
  const primitives = primitivesRaw.map((p) => ({
    id: p.primitive_id,
    title: p.title,
    cat: p.category,
    parkedOnly: Boolean(p.safety_parked_only),
    meta: p.time_tools_diff || "",
    key: (p.key_state || "").replace(/`/g, ""),
    circuit: (p.circuit_state || "").replace(/`/g, ""),
    pre: p.precondition || "",
    do: p.do_procedure || "",
    pass: p.pass_metric || "",
    fail: p.fail_metric_meaning || "",
    mistake: p.common_mistake || "",
    url: `https://www.boltwiki.com/tests#${p.primitive_id}`,
  }));

  // 2. 350-part 3D CAD assembly map (system, assembly stage order, neighboring parts in same assembly)
  const sysBySlug = new Map();
  for (const s of cadRaw.systems || []) {
    sysBySlug.set(s.slug, {
      slug: s.slug,
      name: s.name_en || s.title_en || s.slug,
      layer: s.layer || "",
      partIds: s.part_ids || [],
    });
  }

  const cadParts = [];
  const cadByPartId = new Map();
  for (const [partId, cp] of Object.entries(cadRaw.parts || {})) {
    const sys = sysBySlug.get(cp.system);
    const slug = cp.bolt_pslug || cp.slug;
    const entry = {
      id: partId,
      name: cp.bolt_name || cp.name_en || partId,
      detailName: cp.name_en || "",
      sysSlug: cp.system,
      sysName: sys?.name || cp.system,
      stage: cp.stage_order ?? null,
      stageId: cp.stage_id || "",
      url3d: `https://www.boltwiki.com/3d/${slug}`,
      partUrl: cp.bolt_part_url ? `https://www.boltwiki.com${cp.bolt_part_url}` : null,
      neighbors: [],
    };
    cadParts.push(entry);
    cadByPartId.set(partId, entry);
  }
  // Populate neighboring parts in the same CAD assembly (ordered by closest stage_order)
  for (const cp of cadParts) {
    const sys = sysBySlug.get(cp.sysSlug);
    if (!sys) continue;
    const peers = sys.partIds
      .filter((pid) => pid !== cp.id && cadByPartId.has(pid))
      .map((pid) => cadByPartId.get(pid))
      .sort((a, b) => Math.abs((a.stage ?? 99) - (cp.stage ?? 99)) - Math.abs((b.stage ?? 99) - (cp.stage ?? 99)))
      .slice(0, 8)
      .map((n) => ({ id: n.id, name: n.name, url3d: n.url3d }));
    cp.neighbors = peers;
  }

  // 3. Canonical physical parts (885 core + extended parts from indexed track-a guides)
  const partsMap = new Map();
  for (const p of partsRaw) {
    const cl = (crosslinksRaw.byPart?.[p.id] || []).slice(0, 4).map((v) => ({
      veh: v.label,
      issue: v.focus,
      nhtsa: v.complaints || 0,
      url: `https://www.boltwiki.com${v.guideUrl || v.genUrl}`,
    }));
    const titlePart = (p.title || "").split(":")[0].trim();
    const displayName =
      titlePart && titlePart.length >= (p.name_en || "").length && titlePart.length <= 70
        ? titlePart
        : p.name_en || p.slug.replace(/-/g, " ");
    partsMap.set(p.id, {
      id: p.id,
      name: displayName,
      sys: p.system_slug,
      url: `https://www.boltwiki.com${p.url}`,
      url3d: cadByPartId.get(p.id)?.url3d || null,
      vehicles: cl,
    });
  }

  // 4. Indexed troubleshooting guides (6,064 articles + curated indexed track-a guides)
  const guides = [];
  const seenUrls = new Set();
  for (const a of articlesRaw) {
    if (!a.url || seenUrls.has(a.url)) continue;
    seenUrls.add(a.url);
    guides.push({
      t: a.title,
      u: a.url,
      pid: a.part_id || "",
      pn: a.part_name || "",
      sys: a.system_slug || "",
      pr: a.priority || "P2",
      dtc: cleanDtc(a.dtc),
    });
  }
  for (const tg of trackARaw) {
    if (tg.noindex || !tg.url || seenUrls.has(tg.url)) continue;
    seenUrls.add(tg.url);
    guides.push({
      t: tg.title,
      u: tg.url,
      pid: tg.part_id || "",
      pn: tg.part_name || "",
      sys: tg.system_slug || "",
      pr: tg.priority || "P2",
      dtc: cleanDtc(tg.dtc),
    });
    if (tg.part_id && !partsMap.has(tg.part_id) && tg.part_slug && tg.system_slug) {
      partsMap.set(tg.part_id, {
        id: tg.part_id,
        name: tg.part_name || tg.part_slug.replace(/-/g, " "),
        sys: tg.system_slug,
        url: `https://www.boltwiki.com/systems/${tg.system_slug}/${tg.part_slug}`,
        url3d: cadByPartId.get(tg.part_id)?.url3d || null,
        vehicles: (crosslinksRaw.byPart?.[tg.part_id] || []).slice(0, 4).map((v) => ({
          veh: v.label,
          issue: v.focus,
          nhtsa: v.complaints || 0,
          url: `https://www.boltwiki.com${v.guideUrl || v.genUrl}`,
        })),
      });
    }
  }

  // 5. 3,676 North American vehicle generations (with TSB, recall, manual-leaf counts & cross-linked issues)
  const focusByRk = new Map();
  for (const list of [...Object.values(crosslinksRaw.byPart || {}), ...Object.values(crosslinksRaw.bySystem || {})]) {
    for (const item of list) {
      if (!item?.rk) continue;
      const arr = focusByRk.get(item.rk) || [];
      if (item.focus && !arr.some((x) => x.focus === item.focus)) {
        arr.push({
          focus: item.focus,
          nhtsa: item.complaints || 0,
          url: item.guideUrl ? `https://www.boltwiki.com${item.guideUrl}` : null,
        });
      }
      focusByRk.set(item.rk, arr);
    }
  }

  const vehicles = [];
  for (const mk of vehiclesRaw) {
    for (const md of mk.models || []) {
      const modelName = cleanModelName(md.name);
      for (const g of md.generations || []) {
        const rk = `${mk.slug}/${md.slug}/${g.slug}`;
        const issues = (focusByRk.get(rk) || []).sort((a, b) => b.nhtsa - a.nhtsa).slice(0, 4);
        vehicles.push({
          rk,
          mk: mk.name,
          md: modelName,
          yr: g.years,
          pt: g.powertrain || "gas",
          tsbs: g.tsbs || 0,
          recalls: g.recalls || 0,
          leaves: g.diag_leaves || 0,
          guides: g.guides || 0,
          issues,
        });
      }
    }
  }

  const bundle = {
    version: "1.0.0",
    source: "https://www.boltwiki.com",
    generatedAt: new Date().toISOString(),
    stats: {
      primitives: primitives.length,
      parts: partsMap.size,
      guides: guides.length,
      vehicles: vehicles.length,
      cadParts: cadParts.length,
    },
    primitives,
    parts: [...partsMap.values()],
    guides,
    vehicles,
    cadParts,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(bundle), "utf8");
  const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(1);
  console.log(`[boltwiki-mcp] Built ${OUT_FILE} (${kb} KB):`, bundle.stats);
}

build();
