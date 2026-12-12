"""FastMCP stdio server exposing y0 causal identification to CharmDec.

Registered in ``registry.json`` as ``toolClass: "compute"``: results are
deterministic derivations over an agent-supplied graph, so CharmDec certifies
claims backed by them as ``derived`` (never ``observed``).
"""

from __future__ import annotations

import json
from typing import Annotated, Any

from fastmcp import FastMCP
from pydantic import Field

from .identify import GraphError, identify, implied_independencies

mcp = FastMCP("y0")

Edge = Annotated[list[str], Field(min_length=2, max_length=2, description="[source, target]")]


def _dump(obj: dict[str, Any]) -> str:
    return json.dumps(obj, indent=2, sort_keys=True)


@mcp.tool()
def identify_effect(
    directed: Annotated[list[Edge], Field(description="Causal arrows [cause, effect] of the ADMG")],
    treatments: Annotated[list[str], Field(description="Intervened variables X in do(X)")],
    outcomes: Annotated[list[str], Field(description="Outcome variables Y")],
    bidirected: Annotated[
        list[Edge] | None,
        Field(description="Latent-confounding pairs [A, B] (A <-> B)"),
    ] = None,
    conditions: Annotated[
        list[str] | None,
        Field(description="Conditioning variables Z for P(Y | do(X), Z) (uses IDC)"),
    ] = None,
    nodes: Annotated[list[str] | None, Field(description="Extra isolated nodes")] = None,
) -> str:
    """Decide whether P(outcomes | do(treatments)[, conditions]) is identifiable from
    observational data under the given ADMG (Shpitser-Pearl ID / IDC via y0).

    Returns JSON with `verdict` ("Identifiable" | "Unidentifiable"), the y0
    `estimand` when identifiable, the `hedge` witness (C-forests F, F') when not,
    and `query_sha256` over the canonical query. An Unidentifiable verdict is a
    valid result, not an error: the hedge names the confounded district that an
    experiment (intervention, mediator, instrument) must break.
    """
    try:
        return _dump(identify(directed, bidirected or [], treatments, outcomes, conditions, nodes))
    except GraphError as e:
        return _dump({"error": f"Invalid identification query: {e}"})


@mcp.tool()
def implied_conditional_independencies(
    directed: Annotated[list[Edge], Field(description="Causal arrows [cause, effect]")],
    bidirected: Annotated[list[Edge] | None, Field(description="Latent-confounding pairs")] = None,
    nodes: Annotated[list[str] | None, Field(description="Extra isolated nodes")] = None,
    max_conditions: Annotated[int | None, Field(ge=0, description="Max conditioning-set size")] = None,
) -> str:
    """List the conditional independencies the ADMG implies (m-separation).

    These are the graph's testable implications: data that violates one falsifies
    the mechanism model (an IV&V finding).
    """
    try:
        return _dump(implied_independencies(directed, bidirected or [], nodes, max_conditions))
    except GraphError as e:
        return _dump({"error": f"Invalid graph: {e}"})


def main() -> None:
    mcp.run()


if __name__ == "__main__":
    main()
