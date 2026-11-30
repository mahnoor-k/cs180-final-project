"""Phase 1A: exact top-k retrieval for every query and method, plus diagnostics.

Non-feature baselines (seeded per query):
  random          uniform over the gallery
  random_amusing  uniform over gallery items annotated 'Amusing? = Yes'
  expr_random     uniform over items whose annotated emotion equals the query's posed expression
                  (London 'neutral' -> FIT 'Neutral', 'smiling' -> 'Happy')
  expr_amusing    same pool, ranked Amusing Yes > Somewhat > No, ties broken randomly
Feature methods: cosine similarity on cached unit-norm descriptors (configs/phase1.yaml).

Domain centring (configs/phase1.yaml: domain_center): every feature method is also run as "<name>+dc", with the
human-domain mean (from data_manifest/human_ref.csv: London participants disjoint from the queries) subtracted
from queries and the gallery mean subtracted from gallery items, then re-normalised.

Diagnostics per method (no human judgement involved; these are NOT quality measures):
  expression agreement @1/@5, amusing rate @5 (Yes / Yes+Somewhat), hubness (unique items in all top-5 lists,
  max repeats), category diversity (entropy of automatic CLIP categories of top-1 across queries),
  top-5 overlap (Jaccard) for: same participant different expression, different participants same expression,
  different participants different expression (front view only), mean query time.

Outputs: results/phase1/retrieval/{topk.csv, diagnostics.csv, method_overlap.csv, config.yaml, env.json},
         CACHE_DIR/retrieval/sims.npz (query x gallery similarities for every method)
Usage: python scripts/run_retrieval.py
"""

import json
import sys
import time
from itertools import combinations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import numpy as np
import pandas as pd

from src.data import load_gallery, load_queries
from src.features import l2n
from src.retrieval import hubness, jaccard
from src.utils import CACHE_DIR, RESULTS, load_config, set_seed, write_run_info

FEAT = CACHE_DIR / "features"
AMUSE_RANK = {"Yes": 0, "Somewhat": 1, "No": 2}


def load_feat(set_name, variant, desc):
    return np.load(FEAT / set_name / variant / f"{desc}.npy").astype(np.float32)


def entropy(labels):
    p = pd.Series(labels).value_counts(normalize=True).values
    return float(-(p * np.log2(p)).sum())


def main():
    cfg = load_config("configs/phase1.yaml")
    set_seed(cfg["seed"])
    out = RESULTS / "retrieval"
    write_run_info(out, cfg)
    k = cfg["k"]
    G = load_gallery()
    Q = load_queries()
    assert (FEAT / "gallery" / "ids.txt").read_text().split("\n") == list(G.file), "gallery cache out of date"
    assert (FEAT / "queries" / "ids.txt").read_text().split("\n") == list(Q.query_id), "query cache out of date"
    n = len(G)
    amuse = G["Amusing?"].map(AMUSE_RANK).fillna(2).values
    emo = G["Emotion?"].fillna("NA").to_numpy(dtype=object)

    tops, sims, timing = {}, {}, {}
    # ---- non-feature baselines
    for name in ["random", "random_amusing", "expr_random", "expr_amusing"]:
        idx = []
        for qi, q in Q.iterrows():
            rng = np.random.default_rng(1000 * cfg["seed"] + qi)
            if name == "random":
                pool = np.arange(n)
            elif name == "random_amusing":
                pool = np.where(amuse == 0)[0]
            else:
                pool = np.where(emo == q.expression_fit_label)[0]
            pool = pool[rng.permutation(len(pool))]
            if name == "expr_amusing":
                pool = pool[np.argsort(amuse[pool], kind="stable")]
            idx.append(pool[:k])
        tops[name] = (np.array(idx), np.full((len(Q), k), np.nan))
    # ---- feature methods
    for name, (variant, desc) in cfg["methods"].items():
        try:
            Xg, Xq = load_feat("gallery", variant, desc), load_feat("queries", variant, desc)
        except FileNotFoundError:
            print("missing features, skipped:", name)
            continue
        variants = [(name, Xq, Xg)]
        if cfg.get("domain_center"):
            # Domain centring: remove each domain's mean descriptor (human mean from the disjoint London reference
            # participants, never from the queries; object mean from the gallery), then re-normalise.
            mu_h = load_feat("humanref", variant, desc).mean(0)
            mu_g = Xg.mean(0)
            variants.append((name + "+dc", l2n(Xq - mu_h), l2n(Xg - mu_g)))
        for nm, A, B in variants:
            t0 = time.time()
            S = A @ B.T
            idx = np.argsort(-S, 1, kind="stable")[:, :k]
            timing[nm] = (time.time() - t0) / len(Q)
            sims[nm] = S.astype(np.float32)
            tops[nm] = (idx, np.take_along_axis(S, idx, 1))
    (CACHE_DIR / "retrieval").mkdir(parents=True, exist_ok=True)
    np.savez_compressed(CACHE_DIR / "retrieval" / "sims.npz", **sims)

    rows = []
    for name, (idx, s) in tops.items():
        for qi, q in Q.iterrows():
            for r in range(k):
                g = G.iloc[idx[qi, r]]
                rows.append({"query_id": q.query_id, "method": name, "rank": r + 1, "file": g.file,
                             "sim": None if np.isnan(s[qi, r]) else round(float(s[qi, r]), 5),
                             "emotion": g["Emotion?"], "amusing": g["Amusing?"], "design": g["Accident or design?"],
                             "category": g.clip_category})
    topk = pd.DataFrame(rows)
    topk.to_csv(out / "topk.csv", index=False)

    # ---- diagnostics
    front = Q[Q.view == "front"]
    pairs = {"same_person_diff_expr": [], "diff_person_same_expr": [], "diff_person_diff_expr": []}
    for a, b in combinations(front.index, 2):
        qa, qb = Q.loc[a], Q.loc[b]
        if qa.participant == qb.participant:
            pairs["same_person_diff_expr"].append((a, b))
        elif qa.expression == qb.expression:
            pairs["diff_person_same_expr"].append((a, b))
        else:
            pairs["diff_person_diff_expr"].append((a, b))
    diag = []
    for name, (idx, _) in tops.items():
        e = emo[idx]
        qe = Q.expression_fit_label.to_numpy(dtype=object)[:, None]
        h = hubness(idx)
        d = {"method": name, "expr_agree@1": float((e[:, 0] == qe[:, 0]).mean()), "expr_agree@5": float((e == qe).mean()),
             "amusing_yes@5": float((amuse[idx] == 0).mean()), "amusing_yes_or_somewhat@5": float((amuse[idx] <= 1).mean()),
             "design@5": float((G["Accident or design?"].to_numpy(dtype=object)[idx] == "Design").mean()),
             "unique_frac_top5": h["frac_unique"], "max_repeats_top5": h["max_count"],
             "top1_category_entropy_bits": entropy(G.clip_category.to_numpy(dtype=object)[idx[:, 0]]),
             "top1_unique": int(len(set(idx[:, 0]))),
             "query_ms": round(1000 * timing.get(name, np.nan), 3)}
        for pk, pl in pairs.items():
            d[f"jaccard5_{pk}"] = float(np.mean([jaccard(idx[a], idx[b]) for a, b in pl]))
        diag.append(d)
    diag = pd.DataFrame(diag)
    diag.to_csv(out / "diagnostics.csv", index=False)
    # pairwise top-5 overlap between feature methods (mean over queries)
    names = [m for m in tops if m in sims]
    M = pd.DataFrame([[np.mean([jaccard(tops[a][0][q], tops[b][0][q]) for q in range(len(Q))]) for b in names] for a in names],
                     index=names, columns=names)
    M.round(3).to_csv(out / "method_overlap.csv")
    (out / "pairs.json").write_text(json.dumps({k2: len(v) for k2, v in pairs.items()}))
    pd.set_option("display.width", 250)
    print(diag.round(3).to_string(index=False))


if __name__ == "__main__":
    main()
