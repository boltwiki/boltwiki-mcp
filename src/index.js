#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, "..", "data", "boltwiki-index.json");
const SITE = "https://www.boltwiki.com";

const DB = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "when", "after", "before", "while", "during",
  "how", "why", "what", "check", "test", "car", "auto", "not", "does", "wont", "cant",
  "my", "your", "this", "that", "into", "out", "off", "over", "under", "still",
]);

const tokenize = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/([a-z])-(\d)/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => (t.length >= 2 || /^\d$/.test(t)) && !STOP_WORDS.has(t));

const compactText = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function parseYearRange(yr) {
  const m = String(yr || "").match(/(\d{4})\D+(\d{4})/);
  if (m) return [Number(m[1]), Number(m[2])];
  const s = String(yr || "").match(/(\d{4})/);
  return s ? [Number(s[1]), Number(s[1])] : [0, 9999];
}

// Precompute lightweight search strings once at startup (~5ms)
const PRIM_INDEX = DB.primitives.map((p) => ({
  item: p,
  hay: `${p.id} ${p.title} ${p.cat} ${p.key} ${p.circuit} ${p.do} ${p.pass} ${p.fail}`.toLowerCase(),
}));

const PART_INDEX = DB.parts.map((p) => ({
  item: p,
  hay: `${p.id} ${p.name} ${p.sys} ${(p.vehicles || []).map((v) => `${v.veh} ${v.issue}`).join(" ")}`.toLowerCase(),
}));

const GUIDE_INDEX = DB.guides.map((g) => ({
  item: g,
  hay: `${g.t} ${g.pn} ${g.sys} ${(g.dtc || []).join(" ")}`.toLowerCase(),
}));

const VEH_INDEX = DB.vehicles.map((v) => {
  const [y1, y2] = parseYearRange(v.yr);
  const raw = `${v.mk} ${v.md} ${v.yr} ${v.pt} ${v.rk}`.toLowerCase();
  return {
    item: v,
    y1,
    y2,
    hay: `${raw} ${raw.replace(/([a-z])[\s-]+(\d)/g, "$1$2")}`,
    compact: compactText(`${v.mk} ${v.md}`),
  };
});

const PART_BY_ID = new Map(DB.parts.map((p) => [p.id, p]));

const CAD_INDEX = DB.cadParts.map((c) => ({
  item: c,
  hay: `${c.id} ${c.name} ${c.detailName} ${c.sysName} ${c.sysSlug} ${(c.neighbors || []).map((n) => n.name).join(" ")}`.toLowerCase(),
}));

function scoreHay(hay, tokens, titleBoostHay = "") {
  if (!tokens.length) return 0;
  let hits = 0;
  let score = 0;
  for (const t of tokens) {
    if (hay.includes(t)) {
      hits += 1;
      score += 10;
      if (titleBoostHay && titleBoostHay.includes(t)) score += 6;
    }
  }
  if (hits === 0) return 0;
  if (hits === tokens.length) score += 20;
  return score;
}

const server = new McpServer({
  name: "boltwiki-mcp",
  version: "1.0.0",
});

// Tool 1: Verified shop diagnostic test procedures & exact pass/fail thresholds
server.tool(
  "get_diagnostic_test",
  "Look up standardized automotive shop test procedures with exact key-state, circuit-state, preconditions, pass/fail meter thresholds, and common testing mistakes (69 verified diagnostic primitives). Use this before guessing multimeter voltage/resistance/pressure specs.",
  {
    query: z
      .string()
      .describe("Test name, symptom, or measurement type (e.g. 'voltage drop', 'parasitic draw', 'fuel pressure', 'hall effect sensor', 'alternator ripple', 'coolant pressure')"),
    limit: z.number().int().min(1).max(8).optional().default(4),
  },
  async ({ query, limit }) => {
    const tokens = tokenize(query);
    const scored = PRIM_INDEX.map((row) => ({
      item: row.item,
      score: scoreHay(row.hay, tokens, `${row.item.title} ${row.item.cat}`.toLowerCase()),
    }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    if (!scored.length) {
      return {
        content: [
          {
            type: "text",
            text: `No exact test primitive matched "${query}". Browse all 69 verified shop diagnostic tests at ${SITE}/tests or run a vehicle-specific check at ${SITE}/diagnose.`,
          },
        ],
      };
    }

    const blocks = scored.map(({ item: p }) => {
      const lines = [
        `### ${p.title} (${p.id})`,
        `- **Category**: ${p.cat}${p.parkedOnly ? " | Parked-Only Safety Test" : ""}${p.meta ? ` | ${p.meta}` : ""}`,
        `- **Setup**: Key \`${p.key}\` · Circuit \`${p.circuit}\``,
        p.pre ? `- **Precondition**: ${p.pre}` : "",
        `- **Procedure**: ${p.do}`,
        `- **PASS Threshold**: ${p.pass}`,
        `- **FAIL Meaning**: ${p.fail}`,
        p.mistake ? `- **Common Mistake to Avoid**: ${p.mistake}` : "",
        `- **Reference**: ${p.url}`,
      ].filter(Boolean);
      return lines.join("\n");
    });

    return {
      content: [
        {
          type: "text",
          text:
            blocks.join("\n\n") +
            `\n\n---\nNeed exact vehicle-specific pinouts, wiring tolerances, or OEM TSBs? Check your car free in BoltWiki Symptom Checker: ${SITE}/diagnose`,
        },
      ],
    };
  },
);

// Tool 2: Vehicle reliability profile (TSB counts, safety recalls, indexed manual coverage, top known issues)
server.tool(
  "lookup_vehicle_profile",
  "Look up a North American vehicle generation (3,676 models, 1982-2026) to get official OEM TSB counts, NHTSA safety recall counts, indexed factory manual coverage, known failure areas, and direct links to the full vehicle dossier and Symptom Checker.",
  {
    vehicle: z
      .string()
      .describe("Year, make, and model (e.g. '2006 Ford F-150', '2019 Toyota RAV4', '2018 Honda CR-V', '2011 Corolla')"),
    limit: z.number().int().min(1).max(6).optional().default(4),
  },
  async ({ vehicle, limit }) => {
    const tokens = tokenize(vehicle);
    const yearTok = tokens.find((t) => /^(19|20)\d{2}$/.test(t));
    const targetYear = yearTok ? Number(yearTok) : null;
    const textTokens = tokens.filter((t) => t !== yearTok);

    const scored = [];
    for (const row of VEH_INDEX) {
      if (targetYear !== null && (targetYear < row.y1 || targetYear > row.y2)) continue;
      let score = targetYear !== null ? 25 : 0;
      let matchedAll = true;
      for (const tok of textTokens) {
        if (row.hay.includes(tok) || row.compact.includes(tok)) {
          score += 14;
        } else {
          matchedAll = false;
          break;
        }
      }
      if (!matchedAll && textTokens.length > 0) continue;
      if (score === 0) continue;
      score += Math.min(10, Math.log10(1 + row.item.tsbs + row.item.leaves) * 2);
      scored.push({ item: row.item, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);

    if (!top.length) {
      return {
        content: [
          {
            type: "text",
            text: `No matching vehicle generation found for "${vehicle}". Browse all 3,676 North American generations at ${SITE}/vehicles or search in Symptom Checker at ${SITE}/diagnose.`,
          },
        ],
      };
    }

    const blocks = top.map(({ item: v }) => {
      const label = `${v.yr} ${v.mk} ${v.md}`;
      const dossierUrl = `${SITE}/vehicles/${v.rk}`;
      const agentUrl = `${SITE}/diagnose?v=${encodeURIComponent(v.rk)}`;
      const lines = [
        `### ${label}`,
        `- **Powertrain**: ${String(v.pt || "gas").toUpperCase()}`,
        `- **Official Records**: ${v.recalls} safety recalls · ${v.tsbs.toLocaleString("en-US")} OEM TSBs · ${v.leaves.toLocaleString("en-US")} indexed factory manual procedures`,
        v.issues?.length
          ? `- **Top Reported Issues**:\n` +
            v.issues
              .map(
                (i) =>
                  `  - ${i.focus}${i.nhtsa ? ` (${i.nhtsa} NHTSA reports)` : ""}${i.url ? ` — ${i.url}` : ""}`,
              )
              .join("\n")
          : "",
        `- **Full Vehicle Dossier (Recalls, TSBs, Specs)**: ${dossierUrl}`,
        `- **Ask BoltWiki Symptom Checker (Factory Manuals & Exact OEM Parts)**: ${agentUrl}`,
      ].filter(Boolean);
      return lines.join("\n");
    });

    return {
      content: [{ type: "text", text: blocks.join("\n\n") }],
    };
  },
);

// Tool 3: Symptom, OBD-II DTC & part troubleshooting search across 1,083 parts & 6,640+ guides
server.tool(
  "search_car_troubleshooting",
  "Search BoltWiki's 1,083 canonical physical car parts and 6,640+ step-by-step troubleshooting guides by symptom, part name, or OBD-II trouble code (e.g. P0171, blue smoke after idling, seat belt buckle switch, alternator whine). Returns urgency level, matching diagnostic guides, affected vehicles, and 3D viewer links.",
  {
    query: z
      .string()
      .describe("Symptom, car part name, or OBD-II DTC code (e.g. 'P0171', 'blue smoke after idling', 'starter keeps running', 'choke pull-off')"),
    limit: z.number().int().min(1).max(10).optional().default(6),
  },
  async ({ query, limit }) => {
    const tokens = tokenize(query);
    const dtcHits = (query.toUpperCase().match(/\b[PBCU][0-9A-F]{4}\b/g) || []);

    const matchedGuides = GUIDE_INDEX.map((row) => {
      let score = scoreHay(row.hay, tokens, row.item.t.toLowerCase());
      for (const code of dtcHits) {
        if ((row.item.dtc || []).includes(code)) score += 40;
      }
      return { item: row.item, score };
    })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    // Prefer parts whose name matches query as whole words, otherwise derive from top matched guides
    const directParts = PART_INDEX.map((row) => {
      const words = new Set(tokenize(row.item.name));
      const hits = tokens.filter((t) => words.has(t)).length;
      return { item: row.item, score: hits > 0 ? hits * 20 + (hits === tokens.length ? 30 : 0) : 0 };
    })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    const matchedParts = [];
    const seenPartIds = new Set();
    for (const dp of directParts.slice(0, 3)) {
      seenPartIds.add(dp.item.id);
      matchedParts.push(dp);
    }
    for (const mg of matchedGuides) {
      if (matchedParts.length >= 3) break;
      const p = PART_BY_ID.get(mg.item.pid);
      if (p && !seenPartIds.has(p.id)) {
        seenPartIds.add(p.id);
        matchedParts.push({ item: p, score: mg.score });
      }
    }

    if (!matchedParts.length && !matchedGuides.length) {
      return {
        content: [
          {
            type: "text",
            text: `No troubleshooting guides matched "${query}". Try searching with a simpler symptom or part name, or run a live vehicle diagnosis at ${SITE}/diagnose?q=${encodeURIComponent(query)}.`,
          },
        ],
      };
    }

    const sections = [];

    if (matchedParts.length) {
      sections.push(
        "## Matching Car Parts\n" +
          matchedParts
            .map(({ item: p }) => {
              const lines = [
                `- **${p.name}** (${p.sys}) — Part Hub: ${p.url}${p.url3d ? ` | Interactive 3D: ${p.url3d}` : ""}`,
              ];
              if (p.vehicles?.length) {
                lines.push(
                  `  - Notable vehicle cases: ` +
                    p.vehicles.map((v) => `${v.veh} (${v.issue}${v.nhtsa ? `, ${v.nhtsa} NHTSA` : ""})`).join("; "),
                );
              }
              return lines.join("\n");
            })
            .join("\n"),
      );
    }

    if (matchedGuides.length) {
      sections.push(
        "## Step-by-Step Diagnostic Guides\n" +
          matchedGuides
            .map(({ item: g }) => {
              const prio = g.pr === "P0" ? "P0 Safety Stop" : g.pr;
              const dtcStr = g.dtc?.length ? ` | Codes: ${g.dtc.join(", ")}` : "";
              return `- **[${prio}] ${g.t}** (${g.pn}${dtcStr})\n  - Guide: ${SITE}${g.u}`;
            })
            .join("\n"),
      );
    }

    sections.push(
      `---\nFor vehicle-specific factory manuals, wiring pinouts, TSBs, and OEM part numbers, open BoltWiki Symptom Checker: ${SITE}/diagnose?q=${encodeURIComponent(query)}`,
    );

    return {
      content: [{ type: "text", text: sections.join("\n\n") }],
    };
  },
);

// Tool 4: Physical location & assembly neighbor lookup across BoltWiki's 350-part 3D CAD car atlas
server.tool(
  "find_part_assembly_context",
  "Find where a car part sits inside its physical mechanical assembly, its assembly/disassembly stage, and what neighboring/mated parts surround it (350-part CAD assembly atlas). Returns a direct link to the interactive 3D viewer.",
  {
    part: z
      .string()
      .describe("Car part name (e.g. 'alternator', 'crankshaft', 'water pump', 'brake caliper', 'oil cooler', 'starter')"),
    limit: z.number().int().min(1).max(6).optional().default(4),
  },
  async ({ part, limit }) => {
    const tokens = tokenize(part);
    const scored = CAD_INDEX.map((row) => ({
      item: row.item,
      score: scoreHay(row.hay, tokens, `${row.item.name} ${row.item.detailName}`.toLowerCase()),
    }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    if (!scored.length) {
      return {
        content: [
          {
            type: "text",
            text: `No 3D assembly entry matched "${part}". Browse all 350 interactive 3D parts at ${SITE}/3d.`,
          },
        ],
      };
    }

    const blocks = scored.map(({ item: c }) => {
      const lines = [
        `### ${c.name}`,
        c.detailName && c.detailName !== c.name ? `- **Reference Component**: ${c.detailName}` : "",
        `- **System Assembly**: ${c.sysName}${c.stage != null ? ` (Assembly Stage #${c.stage})` : ""}`,
        c.neighbors?.length
          ? `- **Neighboring / Related Parts in Same Assembly**: ${c.neighbors.map((n) => n.name).join(", ")}`
          : "",
        `- **Interactive 3D Location Viewer**: ${c.url3d}`,
        c.partUrl ? `- **Failure Signs & Test Guides**: ${c.partUrl}` : "",
      ].filter(Boolean);
      return lines.join("\n");
    });

    return {
      content: [
        {
          type: "text",
          text:
            blocks.join("\n\n") +
            `\n\n---\nExplore the full interactive 3D car assembly atlas at ${SITE}/3d`,
        },
      ],
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("boltwiki-mcp fatal error:", err);
  process.exit(1);
});
