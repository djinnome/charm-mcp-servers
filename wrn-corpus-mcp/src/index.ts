#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

interface KnownManuscript {
  path: string;
  expectedSha256: string;
  pmid: string;
  doi: string;
  citation: string;
  readerBundlePath: string;
}

const HOME = process.env.HOME || "";
const EIGENIUS_WRN =
  process.env.EIGENIUS_WRN_DIR ||
  resolve(HOME, "Projects/Proposals/ARPA-H/eigenius");

const KNOWN: Record<string, KnownManuscript> = {
  "6580861": {
    path:
      process.env.WRN_CORPUS_PATH ||
      resolve(
        EIGENIUS_WRN,
        "experiments/publications/wrn-helicase/data/slices/PMC6580861.txt"
      ),
    expectedSha256:
      "b023c39cd76a53097cba111747d6eab208435b8d5fea24f2703c71ea75abed33",
    pmid: "30971823",
    doi: "10.1038/s41586-019-1102-x",
    citation:
      "Chan EM, Shibue T, McFarland JM, et al. WRN helicase is a synthetic lethal target in microsatellite unstable cancers. Nature 568, 551-556 (2019).",
    readerBundlePath:
      process.env.WRN_READER_BUNDLE_PATH ||
      resolve(EIGENIUS_WRN, "website/public/data/wrn-epistemic-reader.json"),
  },
};

interface ArgumentNodeSlim {
  id: string;
  code: string;
  title: string;
  label: string;
  stage: string;
  warrant: string;
  tier: string;
  rejected: boolean;
  premise: string;
  chain_anchor: string;
  lanes: Array<{
    id: string;
    label: string;
    requires: string[];
    warrants: Array<{ id: string; label: string; desc: string }>;
  }>;
  units: Array<{
    unit_curie: string;
    locator: string;
    prose: string;
  }>;
}

interface ArgumentDag {
  pmc_id: string;
  pmid: string;
  doi: string;
  publication: unknown;
  stages: unknown[];
  argument_nodes: ArgumentNodeSlim[];
  argument_edges: unknown[];
  warrants: Record<string, unknown>;
  summary: {
    node_count: number;
    edge_count: number;
    warrant_count: number;
    stage_count: number;
  };
}

function loadArgumentDag(entry: KnownManuscript, pmcId: string): ArgumentDag {
  const raw = JSON.parse(readFileSync(entry.readerBundlePath, "utf-8")) as {
    publication: unknown;
    stages: unknown[];
    argument_nodes: Array<Record<string, unknown>>;
    argument_edges: unknown[];
    warrants: Record<string, unknown>;
  };
  const nodes: ArgumentNodeSlim[] = raw.argument_nodes.map(n => ({
    id: String(n.id),
    code: String(n.code),
    title: String(n.title),
    label: String(n.label),
    stage: String(n.stage),
    warrant: String(n.warrant),
    tier: String(n.tier),
    rejected: Boolean(n.rejected),
    premise: String(n.premise),
    chain_anchor: String(n.chain_anchor),
    lanes: ((n.lanes as unknown[]) || []).map(raw => {
      const l = raw as Record<string, unknown>;
      return {
        id: String(l.id),
        label: String(l.label),
        requires: ((l.requires as unknown[]) || []).map(String),
        warrants: ((l.warrants as unknown[]) || []).map(raw => {
          const w = raw as Record<string, unknown>;
          return {
            id: String(w.id),
            label: String(w.label),
            desc: String(w.desc),
          };
        }),
      };
    }),
    units: ((n.units as unknown[]) || []).map(raw => {
      const u = raw as Record<string, unknown>;
      return {
        unit_curie: String(u.unit_curie),
        locator: String(u.locator),
        prose: String(u.prose),
      };
    }),
  }));
  return {
    pmc_id: pmcId,
    pmid: entry.pmid,
    doi: entry.doi,
    publication: raw.publication,
    stages: raw.stages,
    argument_nodes: nodes,
    argument_edges: raw.argument_edges,
    warrants: raw.warrants,
    summary: {
      node_count: nodes.length,
      edge_count: Array.isArray(raw.argument_edges)
        ? raw.argument_edges.length
        : 0,
      warrant_count: Object.keys(raw.warrants || {}).length,
      stage_count: Array.isArray(raw.stages) ? raw.stages.length : 0,
    },
  };
}

const server = new Server(
  { name: "wrn-corpus", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "fetch_manuscript",
      description:
        "Return the full locator-tagged plain text of a PMC author manuscript, sha256-pinned to its Eigenius artifact. " +
        "Each paragraph is prefixed by a stable locator (e.g. [abstract.p0], [body.p3], [methods/<title>.p0], [fig1 p0], [ed-fig5 pN]). " +
        "Use these locators as span-anchor targets when submitting claims. " +
        "Currently serves PMC6580861 (Chan 2019 WRN helicase synthetic lethal MSI, Nature 568:551-556, PMID 30971823).",
      inputSchema: {
        type: "object",
        properties: {
          pmc_id: {
            type: "string",
            description:
              'PMC ID without the "PMC" prefix (e.g. "6580861" for PMC6580861).',
          },
        },
        required: ["pmc_id"],
      },
    },
    {
      name: "fetch_argument_dag",
      description:
        "Return the Eigenius Epistemic Reader argument DAG for this PMC manuscript: the ~28 argument nodes (each with code, title, stage, warrant-kind, opaque premise, chain anchor, and the paper sentences that back it with wdoc:uNNNN CURIEs and locators), the directed edges, the warrant dictionary, and the stage list. " +
        "Use this as the agent's reading guide to pick headline claims. For each node, submit a CharmDec claim against the manuscript (E# from fetch_manuscript) with anchor { type: \"span\", quote: <first ~60 chars of a backing unit's prose> } and statement: node.title. " +
        "Multi-lane warrants (node.lanes[]) map naturally onto CharmDec premiseGroups (DNF), one group per lane.",
      inputSchema: {
        type: "object",
        properties: {
          pmc_id: {
            type: "string",
            description:
              'PMC ID without the "PMC" prefix (e.g. "6580861" for PMC6580861).',
          },
        },
        required: ["pmc_id"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args } = request.params;
  const pmcId = String(
    ((args as Record<string, unknown>) || {}).pmc_id || ""
  ).trim();
  const entry = KNOWN[pmcId];
  if (!entry) {
    throw new Error(
      `Unknown PMC ID: ${pmcId}. Served IDs: ${Object.keys(KNOWN).join(", ")}.`
    );
  }

  if (name === "fetch_manuscript") {
    if (!existsSync(entry.path)) {
      throw new Error(
        `Manuscript file missing at ${entry.path}. Set WRN_CORPUS_PATH or run eigenius data/fetch.sh.`
      );
    }
    const text = readFileSync(entry.path, "utf-8");
    const actualSha256 = createHash("sha256").update(text).digest("hex");
    if (actualSha256 !== entry.expectedSha256) {
      throw new Error(
        `sha256 mismatch for PMC${pmcId}: got ${actualSha256}, expected ${entry.expectedSha256}. ` +
          `The on-disk copy drifted from the Eigenius-pinned artifact.`
      );
    }
    return { content: [{ type: "text", text }] };
  }

  if (name === "fetch_argument_dag") {
    if (!existsSync(entry.readerBundlePath)) {
      throw new Error(
        `Reader bundle missing at ${entry.readerBundlePath}. Set WRN_READER_BUNDLE_PATH or run eigenius build_reader_bundle.py.`
      );
    }
    const dag = loadArgumentDag(entry, pmcId);
    return {
      content: [
        { type: "text", text: JSON.stringify(dag, null, 2) },
      ],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
server.connect(transport).catch(err => {
  console.error("[wrn-corpus] connect failed:", err);
  process.exit(1);
});
