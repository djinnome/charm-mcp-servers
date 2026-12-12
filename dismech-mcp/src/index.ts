#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { resolve, join, basename } from "node:path";

const HOME = process.env.HOME || "";
const DISMECH_ROOT =
  process.env.DISMECH_ROOT || resolve(HOME, "Projects/Proposals/ARPA-H/dismech");
const KB_DIR = resolve(DISMECH_ROOT, "kb");
const DISORDERS_DIR = resolve(KB_DIR, "disorders");
const HYPOTHESES_DIR = resolve(KB_DIR, "hypotheses");
const MODULES_DIR = resolve(KB_DIR, "modules");

function assertKbExists(): void {
  if (!existsSync(DISORDERS_DIR)) {
    throw new Error(
      `DisMech kb/disorders not found at ${DISORDERS_DIR}. Set DISMECH_ROOT to the dismech checkout.`
    );
  }
}

interface DisorderListEntry {
  name: string;
  file: string;
  sizeBytes: number;
  category?: string;
  firstLineDescription?: string;
}

function sanitizeName(raw: string): string {
  // Allow a user to pass either "Asthma" or "Asthma.yaml" or "kb/disorders/Asthma.yaml"
  const b = basename(raw).replace(/\.yaml$|\.yml$/i, "");
  if (!/^[A-Za-z0-9_.\-]+$/.test(b)) {
    throw new Error(
      `Invalid disorder identifier "${raw}": only [A-Za-z0-9_.-] allowed.`
    );
  }
  return b;
}

function listDisorders(opts: {
  query?: string;
  category?: string;
  limit?: number;
  offset?: number;
}): { total: number; matched: number; items: DisorderListEntry[] } {
  assertKbExists();
  const all = readdirSync(DISORDERS_DIR)
    .filter(f => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  const q = (opts.query || "").trim().toLowerCase();
  const wantCat = (opts.category || "").trim().toLowerCase();
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 500));
  const offset = Math.max(0, opts.offset ?? 0);

  const matched: DisorderListEntry[] = [];
  for (const f of all) {
    const name = f.replace(/\.yaml$|\.yml$/i, "").replace(/_/g, " ");
    if (q && !name.toLowerCase().includes(q)) continue;
    const fullPath = join(DISORDERS_DIR, f);

    let category: string | undefined;
    if (wantCat) {
      try {
        const head = readFileSync(fullPath, "utf-8").slice(0, 2048);
        const m = head.match(/\ncategory:\s*(.+)/);
        category = m ? m[1].trim() : undefined;
        if (!category || category.toLowerCase() !== wantCat) continue;
      } catch {
        continue;
      }
    }

    matched.push({
      name,
      file: f,
      sizeBytes: statSync(fullPath).size,
      category,
    });
  }
  return {
    total: all.length,
    matched: matched.length,
    items: matched.slice(offset, offset + limit),
  };
}

function fetchDisorder(nameOrFile: string): {
  name: string;
  file: string;
  path: string;
  sha256: string;
  bytes: number;
  content: string;
  parsed: unknown;
} {
  assertKbExists();
  const base = sanitizeName(nameOrFile);
  const candidates = [
    join(DISORDERS_DIR, `${base}.yaml`),
    join(DISORDERS_DIR, `${base}.yml`),
  ];
  const path = candidates.find(p => existsSync(p));
  if (!path) {
    throw new Error(
      `Unknown disorder "${base}". Looked in ${DISORDERS_DIR}. Use list_disorders first.`
    );
  }
  const content = readFileSync(path, "utf-8");
  const sha256 = createHash("sha256").update(content).digest("hex");
  return {
    name: base.replace(/_/g, " "),
    file: basename(path),
    path,
    sha256,
    bytes: content.length,
    content,
    // Structured copy of the same YAML (same sha256) so claims can use exact
    // `jsonpath` anchors such as $.parsed.pathophysiology[3].evidence[0].snippet
    // instead of span-matching folded YAML text.
    parsed: parseYaml(content),
  };
}

interface HypothesisEntry {
  disorder: string;
  files: Array<{ file: string; sizeBytes: number }>;
}

function listHypotheses(opts: {
  query?: string;
  limit?: number;
  offset?: number;
}): { total: number; matched: number; items: HypothesisEntry[] } {
  if (!existsSync(HYPOTHESES_DIR)) {
    return { total: 0, matched: 0, items: [] };
  }
  const dirs = readdirSync(HYPOTHESES_DIR)
    .filter(d => {
      const p = join(HYPOTHESES_DIR, d);
      return statSync(p).isDirectory();
    })
    .sort();
  const q = (opts.query || "").trim().toLowerCase();
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 500));
  const offset = Math.max(0, opts.offset ?? 0);

  const matched: HypothesisEntry[] = [];
  for (const d of dirs) {
    const disorder = d.replace(/_/g, " ");
    if (q && !disorder.toLowerCase().includes(q)) continue;
    const dirPath = join(HYPOTHESES_DIR, d);
    const files = readdirSync(dirPath)
      .filter(f => f.endsWith(".yaml") || f.endsWith(".yml") || f.endsWith(".md"))
      .map(f => ({
        file: f,
        sizeBytes: statSync(join(dirPath, f)).size,
      }));
    matched.push({ disorder: d, files });
  }
  return {
    total: dirs.length,
    matched: matched.length,
    items: matched.slice(offset, offset + limit),
  };
}

function fetchHypothesis(
  disorder: string,
  file?: string
): {
  disorder: string;
  file: string;
  path: string;
  sha256: string;
  bytes: number;
  content: string;
} {
  const safe = sanitizeName(disorder);
  const dirPath = join(HYPOTHESES_DIR, safe);
  if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
    throw new Error(
      `Unknown hypothesis dir "${safe}". Use list_hypotheses first.`
    );
  }
  let target: string;
  if (file) {
    const safeFile = basename(file);
    if (!/^[A-Za-z0-9_.\-]+\.(yaml|yml|md)$/i.test(safeFile)) {
      throw new Error(
        `Invalid hypothesis file "${file}": must be a .yaml/.yml/.md leaf name.`
      );
    }
    target = join(dirPath, safeFile);
  } else {
    const files = readdirSync(dirPath).filter(
      f => f.endsWith(".yaml") || f.endsWith(".yml") || f.endsWith(".md")
    );
    if (files.length === 0) {
      throw new Error(`No hypothesis files in ${dirPath}.`);
    }
    target = join(dirPath, files[0]);
  }
  if (!existsSync(target)) {
    throw new Error(`Hypothesis file ${target} not found.`);
  }
  const content = readFileSync(target, "utf-8");
  const sha256 = createHash("sha256").update(content).digest("hex");
  return {
    disorder: safe.replace(/_/g, " "),
    file: basename(target),
    path: target,
    sha256,
    bytes: content.length,
    content,
  };
}

const server = new Server(
  { name: "dismech", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "list_disorders",
      description:
        "List DisMech curated disorder YAML files (Monarch Initiative dismech, ~4200 entries). " +
        "Each row is a disorder with PMID-cited evidence, HP/GO/MONDO/NCIT ontology bindings, " +
        "mechanisms, phenotypes, treatments, and genes. Supports substring search over the name " +
        "and optional `category` filter (e.g. 'Complex', 'Mendelian'). Use before fetch_disorder.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Case-insensitive substring to match against the disorder name (spaces and underscores interchangeable).",
          },
          category: {
            type: "string",
            description:
              "Exact `category:` field value in the YAML (e.g. 'Complex', 'Mendelian', 'Infectious').",
          },
          limit: {
            type: "integer",
            description: "Maximum rows returned (default 50, cap 500).",
          },
          offset: {
            type: "integer",
            description: "Pagination offset (default 0).",
          },
        },
      },
    },
    {
      name: "fetch_disorder",
      description:
        "Return the full DisMech disorder YAML content, sha256-pinned. Each `evidence:` entry has a " +
        "PMID reference, an exact `snippet:` from the abstract, and a `supports: SUPPORT|CONTRADICT` tag; " +
        "pathophysiology steps, phenotypes (HP:), biological_processes (GO:), treatments (NCIT:), and " +
        "genes carry CURIE bindings. The response includes `content` (raw YAML, sha256-pinned) and `parsed` " +
        "(the same YAML as JSON): anchor CharmDec declared claims with jsonpath anchors into `parsed`, e.g. " +
        "$.parsed.pathophysiology[3].evidence[0].snippet.",
      inputSchema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description:
              'Disorder base name as listed by list_disorders (e.g. "Asthma"), with or without a .yaml extension. Underscores and spaces are both accepted; the server resolves to the exact file.',
          },
        },
        required: ["name"],
      },
    },
    {
      name: "list_hypotheses",
      description:
        "List DisMech `kb/hypotheses/<Disorder>/` directories. Each is a per-disorder hypothesis bundle " +
        "(formal mechanistic hypotheses with cited evidence, closer to IGoR TA1 'comprehensive disease models' " +
        "than the flat disorder pages). Use before fetch_hypothesis.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Case-insensitive substring to match against the disorder directory name.",
          },
          limit: {
            type: "integer",
            description: "Maximum rows returned (default 50, cap 500).",
          },
          offset: {
            type: "integer",
            description: "Pagination offset (default 0).",
          },
        },
      },
    },
    {
      name: "fetch_hypothesis",
      description:
        "Return one DisMech hypothesis file (YAML or Markdown), sha256-pinned. Omit `file` to fetch the " +
        "first hypothesis file in that disorder's directory.",
      inputSchema: {
        type: "object",
        properties: {
          disorder: {
            type: "string",
            description:
              'Disorder directory name as listed by list_hypotheses (e.g. "Alzheimer_Disease").',
          },
          file: {
            type: "string",
            description:
              "Optional leaf filename inside the disorder's hypotheses directory. Must end in .yaml / .yml / .md.",
          },
        },
        required: ["disorder"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args } = request.params;
  const a = (args as Record<string, unknown>) || {};

  try {
    if (name === "list_disorders") {
      const out = listDisorders({
        query: typeof a.query === "string" ? a.query : undefined,
        category: typeof a.category === "string" ? a.category : undefined,
        limit: typeof a.limit === "number" ? a.limit : undefined,
        offset: typeof a.offset === "number" ? a.offset : undefined,
      });
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    }

    if (name === "fetch_disorder") {
      const n = typeof a.name === "string" ? a.name : "";
      if (!n) throw new Error("fetch_disorder requires `name`.");
      const out = fetchDisorder(n);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(out, null, 2),
          },
        ],
      };
    }

    if (name === "list_hypotheses") {
      const out = listHypotheses({
        query: typeof a.query === "string" ? a.query : undefined,
        limit: typeof a.limit === "number" ? a.limit : undefined,
        offset: typeof a.offset === "number" ? a.offset : undefined,
      });
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    }

    if (name === "fetch_hypothesis") {
      const d = typeof a.disorder === "string" ? a.disorder : "";
      const f = typeof a.file === "string" ? a.file : undefined;
      if (!d) throw new Error("fetch_hypothesis requires `disorder`.");
      const out = fetchHypothesis(d, f);
      return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Error: ${msg}` }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
server.connect(transport).catch(err => {
  console.error("[dismech] connect failed:", err);
  process.exit(1);
});
