# BoltWiki MCP Server (`boltwiki-mcp`)

Give Claude, Cursor, Windsurf, or any MCP-compatible AI assistant grounded automotive diagnostic knowledge from [BoltWiki](https://www.boltwiki.com) — **without guessing multimeter thresholds, recall counts, or part assembly locations**.

Runs **100% locally with zero API keys** and links directly to full interactive 3D part views, vehicle TSB/recall dossiers, and the free [BoltWiki Symptom Checker](https://www.boltwiki.com/diagnose).

## Why This Exists

General-purpose LLMs routinely hallucinate two dangerous things when helping people troubleshoot cars:
1. **Fake test specs** (wrong key-state, wrong open-circuit vs. backprobed loaded reading, or jumping SRS/5V reference wires that blow modules).
2. **Wrong vehicle recall / TSB context** (mixing up generations or inventing recall counts).

`boltwiki-mcp` grounds your AI assistant with curated, read-only automotive reference data:
- **69 Verified Shop Diagnostic Tests** — exact `key_state`, `circuit_state`, preconditions, `PASS` / `FAIL` thresholds, and common mistakes to avoid.
- **3,676 North American Vehicle Generations (1982–2026)** — powertrain, NHTSA recall counts, OEM TSB counts, indexed factory manual coverage, and top reported failure areas.
- **1,083 Canonical Physical Car Parts & 6,640+ Troubleshooting Guides** — symptom-to-part triage, OBD-II DTC matching, and safety urgency (`P0` / `P1` / `P2`).
- **350-Part 3D CAD Assembly Atlas** — which assembly a part belongs to, disassembly stage order, neighboring/mated parts, and interactive 3D viewer links.

## Tools

| Tool | What It Solves | Example Prompt |
| :--- | :--- | :--- |
| `get_diagnostic_test` | Exact shop test setup, pass/fail thresholds & common mistakes | *"What's the exact voltage drop test procedure and pass/fail limit for a starter circuit?"* |
| `lookup_vehicle_profile` | Vehicle recalls, OEM TSB volume, known failure areas & dossier link | *"Check known problems, recalls, and OEM TSBs for a 2006 Ford F-150."* |
| `search_car_troubleshooting` | Match symptoms, part names, or OBD-II codes to step-by-step guides | *"Blue smoke after idling — what part fails and how do I confirm it?"* |
| `find_part_assembly_context` | Physical assembly location, neighboring parts & interactive 3D link | *"Where is the alternator located and what parts sit next to it?"* |

## Quick Start

### Claude Desktop / Cursor / Windsurf (`mcpServers`)

```json
{
  "mcpServers": {
    "boltwiki": {
      "command": "npx",
      "args": ["-y", "boltwiki-mcp"]
    }
  }
}
```

### Local Development

```bash
npm install
npm test
```

## Deep Vehicle-Specific Manuals & Pinouts

This open-source MCP bundles public reference summaries and never exposes proprietary factory service manual text. Whenever you need exact vehicle wiring pinouts, factory torque tables, OEM part numbers, or live multi-symptom triage across 5,526 vehicles, every tool response includes a pre-filled link to the free [BoltWiki Symptom Checker](https://www.boltwiki.com/diagnose).

## License

MIT — © [BoltWiki](https://www.boltwiki.com)
