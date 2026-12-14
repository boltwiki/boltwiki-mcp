import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, "..", "src", "index.js");

const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
const responses = new Map();

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  const lines = buf.split("\n");
  buf = lines.pop() || "";
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.id != null) responses.set(msg.id, msg);
    } catch {
      // ignore non-json
    }
  }
});

child.stderr.on("data", (d) => process.stderr.write(d));

function send(obj) {
  child.stdin.write(JSON.stringify(obj) + "\n");
}

async function waitFor(id, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (responses.has(id)) return responses.get(id);
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timeout waiting for response id=${id}`);
}

async function run() {
  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "smoke-test", version: "1.0.0" },
    },
  });
  await waitFor(1);
  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const toolsRes = await waitFor(2);
  console.log("Tools registered:", toolsRes.result.tools.map((t) => t.name));

  const cases = [
    [3, "get_diagnostic_test", { query: "voltage drop starter", limit: 2 }],
    [4, "lookup_vehicle_profile", { vehicle: "2006 Ford F-150", limit: 2 }],
    [5, "search_car_troubleshooting", { query: "blue smoke after idling", limit: 3 }],
    [6, "find_part_assembly_context", { part: "alternator", limit: 2 }],
  ];

  for (const [id, name, args] of cases) {
    send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const res = await waitFor(id);
    const txt = res.result?.content?.[0]?.text || "";
    console.log(`\n=== ${name} (${txt.length} chars) ===`);
    console.log(txt.slice(0, 420) + (txt.length > 420 ? "\n..." : ""));
  }

  child.kill();
}

run().catch((e) => {
  console.error(e);
  child.kill();
  process.exit(1);
});
