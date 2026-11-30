"""Exact nearest-neighbour retrieval and retrieval diagnostics."""

import numpy as np


def cosine_topk(Q, G, k=5):
    """Q (nq, D), G (ng, D) unit vectors -> (idx (nq, k), sim (nq, k)) exact, sorted by decreasing similarity."""
    S = Q @ G.T
    idx = np.argsort(-S, axis=1, kind="stable")[:, :k]
    return idx, np.take_along_axis(S, idx, 1)



def jaccard(a, b):
    a, b = set(a), set(b)
    return len(a & b) / len(a | b) if a | b else 0.0


def hubness(topk_idx):
    """Counts how often each gallery item appears in the union of all queries' top-k lists."""
    u, c = np.unique(np.asarray(topk_idx).ravel(), return_counts=True)
    return {"unique": int(len(u)), "total": int(np.asarray(topk_idx).size), "max_count": int(c.max()),
            "frac_unique": float(len(u) / np.asarray(topk_idx).size)}
