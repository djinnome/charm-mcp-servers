import pytest

from y0_mcp.identify import GraphError, identify, implied_independencies


def test_backdoor_identifiable():
    # Z -> X -> Y, Z -> Y (observed confounder): back-door adjustment
    r = identify([["Z", "X"], ["X", "Y"], ["Z", "Y"]], [], ["X"], ["Y"])
    assert r["verdict"] == "Identifiable"
    assert r["engine"] == "id"
    assert "Z" in r["estimand"]
    assert r["proposition"] == "Identifiable(P(Y | do(X)))"


def test_frontdoor_identifiable():
    # X -> M -> Y with X <-> Y latent confounding: front-door
    r = identify([["X", "M"], ["M", "Y"]], [["X", "Y"]], ["X"], ["Y"])
    assert r["verdict"] == "Identifiable"
    assert "M" in r["estimand"]


def test_bow_arc_unidentifiable_with_hedge():
    # X -> Y with X <-> Y: the canonical bow-arc hedge
    r = identify([["X", "Y"]], [["X", "Y"]], ["X"], ["Y"])
    assert r["verdict"] == "Unidentifiable"
    assert r["estimand"] is None
    assert r["hedge"]["F"], r["hedge"]


def test_conditional_query_uses_idc():
    r = identify([["X", "Y"], ["Y", "W"]], [], ["X"], ["Y"], conditions=["W"])
    assert r["engine"] == "idc"
    assert r["proposition"] == "Identifiable(P(Y | do(X), W))"


def test_query_hash_is_order_independent():
    a = identify([["Z", "X"], ["X", "Y"], ["Z", "Y"]], [], ["X"], ["Y"])
    b = identify([["X", "Y"], ["Z", "Y"], ["Z", "X"]], [], ["X"], ["Y"])
    assert a["query_sha256"] == b["query_sha256"]


def test_cycle_rejected():
    with pytest.raises(GraphError, match="acyclic"):
        identify([["X", "Y"], ["Y", "X"]], [], ["X"], ["Y"])


def test_unknown_variable_rejected():
    with pytest.raises(GraphError, match="not in graph"):
        identify([["X", "Y"]], [], ["Q"], ["Y"])


def test_chain_implies_independence():
    r = implied_independencies([["A", "B"], ["B", "C"]], [])
    assert {"left": "A", "right": "C", "given": ["B"]} in r["independencies"]
