"""Pure identification core, independent of the MCP transport (unit-testable).

Input graphs are acyclic directed mixed graphs (ADMGs): ``directed`` edges are
causal arrows, ``bidirected`` edges encode latent confounding between two
variables. Every result is deterministic and carries a sha256 of its canonical
query so CharmDec evidence records are content-addressed.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from typing import Any

import networkx as nx
from y0.algorithm.conditional_independencies import get_conditional_independencies
from y0.algorithm.identify import Identification, Query, Unidentifiable, idc
from y0.algorithm.identify import identify as id_algorithm
from y0.dsl import Variable
from y0.graph import NxMixedGraph

try:
    from y0.version import get_version as _get_version

    Y0_VERSION = _get_version()
except Exception:  # pragma: no cover - version helper moved between releases
    try:
        from importlib.metadata import version as _pkg_version

        Y0_VERSION = _pkg_version("y0")
    except Exception:
        Y0_VERSION = "unknown"


class GraphError(ValueError):
    """Raised for malformed graphs or queries (surfaced to the agent as an error)."""


def _pairs(edges: Iterable[Any], kind: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for e in edges or []:
        if not isinstance(e, (list, tuple)) or len(e) != 2:
            raise GraphError(f"{kind} edge must be a [source, target] pair, got {e!r}")
        a, b = str(e[0]).strip(), str(e[1]).strip()
        if not a or not b:
            raise GraphError(f"{kind} edge has an empty endpoint: {e!r}")
        if a == b:
            raise GraphError(f"{kind} edge is a self-loop: {e!r}")
        out.append((a, b))
    return out


def canonical_graph(
    directed: Iterable[Any],
    bidirected: Iterable[Any],
    nodes: Iterable[str] | None = None,
) -> dict[str, Any]:
    d = sorted(set(_pairs(directed, "directed")))
    b = sorted({tuple(sorted(p)) for p in _pairs(bidirected, "bidirected")})
    all_nodes = sorted({n for e in d for n in e} | {n for e in b for n in e} | {str(n) for n in (nodes or [])})
    return {"nodes": all_nodes, "directed": [list(e) for e in d], "bidirected": [list(e) for e in b]}


def canonical_query(
    directed: Iterable[Any],
    bidirected: Iterable[Any],
    treatments: Iterable[str],
    outcomes: Iterable[str],
    conditions: Iterable[str] | None = None,
    nodes: Iterable[str] | None = None,
) -> dict[str, Any]:
    q = canonical_graph(directed, bidirected, nodes)
    q["treatments"] = sorted({str(t) for t in treatments})
    q["outcomes"] = sorted({str(o) for o in outcomes})
    q["conditions"] = sorted({str(c) for c in (conditions or [])})
    if not q["treatments"]:
        raise GraphError("at least one treatment is required")
    if not q["outcomes"]:
        raise GraphError("at least one outcome is required")
    missing = [v for v in q["treatments"] + q["outcomes"] + q["conditions"] if v not in q["nodes"]]
    if missing:
        raise GraphError(f"query variables not in graph: {missing}")
    overlap = set(q["treatments"]) & set(q["outcomes"])
    if overlap:
        raise GraphError(f"variables cannot be both treatment and outcome: {sorted(overlap)}")
    return q


def query_sha256(q: dict[str, Any]) -> str:
    return hashlib.sha256(json.dumps(q, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def build_graph(q: dict[str, Any]) -> NxMixedGraph:
    dg = nx.DiGraph()
    dg.add_nodes_from(Variable(n) for n in q["nodes"])
    dg.add_edges_from((Variable(a), Variable(b)) for a, b in q["directed"])
    if not nx.is_directed_acyclic_graph(dg):
        cycle = nx.find_cycle(dg)
        raise GraphError(
            "directed part must be acyclic for ID/IDC; found cycle "
            + " -> ".join(str(u) for u, _ in cycle)
            + ". Time-unroll the feedback loop or collapse it into one node."
        )
    ug = nx.Graph()
    ug.add_nodes_from(Variable(n) for n in q["nodes"])
    ug.add_edges_from((Variable(a), Variable(b)) for a, b in q["bidirected"])
    return NxMixedGraph(directed=dg, undirected=ug)


def _names(s: Iterable[Any]) -> list[str]:
    return sorted(str(v) for v in s)


def _hedge_payload(exc: Unidentifiable) -> dict[str, Any]:
    """Serialize y0's line-5 failure (Shpitser & Pearl 2006, Thm 4 hedge).

    ``args[0]`` is the C-forest F (all nodes of the failing subgraph, or its
    single district) and ``args[1]`` the treatment-free districts F'.
    """
    witness: dict[str, Any] = {"message": str(exc)}
    if len(exc.args) >= 2:
        f, f_prime = exc.args[0], exc.args[1]

        def as_sets(x: Any) -> list[list[str]]:
            items = list(x)
            if items and all(isinstance(i, (set, frozenset)) for i in items):
                return sorted(_names(i) for i in items)
            return [_names(items)]

        witness["F"] = as_sets(f)
        witness["F_prime"] = as_sets(f_prime)
        fs = sorted({n for grp in witness["F"] for n in grp})
        fps = sorted({n for grp in witness["F_prime"] for n in grp})
        witness["explanation"] = (
            f"Hedge (Shpitser & Pearl 2006): the latent-confounded district {fs} contains "
            f"treatment(s) {sorted(set(fs) - set(fps))} outside the outcome-side district {fps}. "
            "Breaking it needs new information: intervene on a treatment, measure a mediator "
            "that blocks the confounded path, or add an instrument."
        )
    return witness


def identify(
    directed: Iterable[Any],
    bidirected: Iterable[Any],
    treatments: Iterable[str],
    outcomes: Iterable[str],
    conditions: Iterable[str] | None = None,
    nodes: Iterable[str] | None = None,
) -> dict[str, Any]:
    q = canonical_query(directed, bidirected, treatments, outcomes, conditions, nodes)
    graph = build_graph(q)
    engine = "idc" if q["conditions"] else "id"
    t = {Variable(v) for v in q["treatments"]}
    o = {Variable(v) for v in q["outcomes"]}
    c = {Variable(v) for v in q["conditions"]} or None
    cond = (", " + ", ".join(q["conditions"])) if q["conditions"] else ""
    proposition = f"Identifiable(P({', '.join(q['outcomes'])} | do({', '.join(q['treatments'])}){cond}))"
    result: dict[str, Any] = {
        "proposition": proposition,
        "engine": engine,
        "y0_version": Y0_VERSION,
        "query": q,
        "query_sha256": query_sha256(q),
    }
    try:
        # Call ID / IDC directly (not identify_outcomes) so the Unidentifiable
        # exception -- which carries the hedge -- is not swallowed.
        identification = Identification(graph=graph, query=Query(treatments=t, outcomes=o, conditions=c))
        estimand = idc(identification) if c else id_algorithm(identification)
    except Unidentifiable as exc:
        result["verdict"] = "Unidentifiable"
        result["estimand"] = None
        result["hedge"] = _hedge_payload(exc)
        return result
    result["verdict"] = "Identifiable"
    result["estimand"] = estimand.to_y0()
    try:
        result["estimand_latex"] = estimand.to_latex()
    except Exception:  # pragma: no cover
        pass
    return result


def implied_independencies(
    directed: Iterable[Any],
    bidirected: Iterable[Any],
    nodes: Iterable[str] | None = None,
    max_conditions: int | None = None,
) -> dict[str, Any]:
    """Testable implications of the graph (falsification targets for IV&V)."""
    q = canonical_graph(directed, bidirected, nodes)
    graph = build_graph(q)
    cis = get_conditional_independencies(graph, max_conditions=max_conditions)
    items = sorted(
        (
            {"left": str(j.left), "right": str(j.right), "given": _names(j.conditions)}
            for j in cis
        ),
        key=lambda x: (x["left"], x["right"], x["given"]),
    )
    return {
        "y0_version": Y0_VERSION,
        "graph": q,
        "graph_sha256": query_sha256(q),
        "independencies": items,
        "count": len(items),
    }
