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

## Building Node MCP Servers

```bash
npm run install:all
```

For `python-mcp`, ensure the `my-python-mcp` Docker image is available:

```bash
docker pull namin/my-python-mcp && docker tag namin/my-python-mcp my-python-mcp
```
