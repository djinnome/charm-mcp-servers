# charm-mcp-servers

Biomedical and scientific [Model Context Protocol](https://modelcontextprotocol.io/) servers for CHARM tools and agents. Compatible with any stdio MCP client.

## Included Servers

See [`registry.json`](registry.json) for each server's declared epistemic class (`observation`, `literature`, `compute`) and effect (`read`):

| Server | Directory | Epistemic Class | Runtime |
|---|---|---|---|
| `medik` | `medik-mcp/` | `observation` | Node |
| `id-finder` | `id-finder-mcp/` | `observation` | Node |
| `chembl` | `chembl-mcp/` | `observation` | Node |
| `clinical-trials` | `clinicalTrialGov-mcp/` | `observation` | Node |
| `hpa` | `hpa-mcp/` | `observation` | Node |
| `dgidb` | `dgidb-mcp/` | `observation` | Node |
| `string-db` | `string-db-mcp/` | `observation` | Node |
| `variant-domain` | `variant-domain-mcp/` | `observation` | Node |
| `pubmed` | `pubmed-mcp/` | `literature` | Node |
| `python` | `python-mcp/` | `compute` | Node + Docker |
| `tooluniverse` | `tooluniverse-mcp/` | `observation` (+ literature overrides) | Python (`uv`) |
| `wrn-corpus` | `wrn-corpus-mcp/` | `literature` | Node (reads a local Eigenius checkout) |
| `dismech` | `dismech-mcp/` | `literature` | Node (reads a local DisMech checkout) |
| `y0` | `y0-mcp/` | `compute` | Python (`uv`) |
| `eigenius` | — (remote) | `literature`, read-only | Streamable HTTP (`url`) |

### Registry entry transports

An entry either spawns a local stdio server (`command` + `args`) or connects to an
already-running Streamable HTTP MCP endpoint (`url`, optional `headers`). `${VAR}` and
`${VAR:-default}` in `url`/`headers` are expanded from the environment.
`excludeTools` (glob list) hides upstream tools from CharmDec entirely: they are neither
listed nor callable. The `eigenius` entry uses it to keep kernel-mutating tools
(`eigenius_load`, `eigenius_formalize_document`, `eigenius_run_program*`) out of reach;
promotion still goes through `charmdec_prepare_promotion` / `charmdec_record_promotion`.

### Local data for the IV&V pilot servers

| Server | Environment variable | Default |
|---|---|---|
| `wrn-corpus` | `EIGENIUS_WRN_DIR` (repo root), or `WRN_CORPUS_PATH` + `WRN_READER_BUNDLE_PATH` | `~/Projects/Proposals/ARPA-H/eigenius` |
| `dismech` | `DISMECH_ROOT` | `~/Projects/Proposals/ARPA-H/dismech` |
| `eigenius` | `EIGENIUS_MCP_URL` | `http://localhost:8080/mcp` |

- **`wrn-corpus`** serves Chan et al. 2019 (PMC6580861). `fetch_manuscript` fails closed on a sha256 mismatch against the pinned Eigenius slice. `fetch_argument_dag` returns the argument nodes and warrant lanes of Hans-Martin Will's Eigenius WRN encoding.
- **`dismech`** serves Monarch DisMech disorder YAML (`content`, sha256-pinned) plus the same YAML parsed as JSON (`parsed`), so claims can use exact `jsonpath` anchors.
- **`y0`** wraps [y0](https://github.com/y0-causal-inference/y0) ID/IDC.
  - `identify_effect` returns an estimand, or a hedge witness when the effect is not identifiable.
  - `implied_conditional_independencies` returns the testable implications of a graph.
  - Tests: `cd y0-mcp && uv run pytest`.

## Building Node MCP Servers

```bash
npm run install:all
```

For `python-mcp`, ensure the `my-python-mcp` Docker image is available:

```bash
docker pull namin/my-python-mcp && docker tag namin/my-python-mcp my-python-mcp
```
