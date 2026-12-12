"""
save_peak_classifier.py — productionise the Part 3 peak classifier (single alert flag "expected volume peak").

Run from deliverables/02_forecasting_model after part3_peak_detection.ipynb (it reuses Part 2/3 caches):
    python src/save_peak_classifier.py

Steps
1. Reproducibility: re-fit the classifier exactly as validated in Part 3 (training rows ≤ 30 Jun 2026, early stopping on
   Jul–Aug) for seeds 42 / 7 / 123 and check its validation scores match outputs/part3_peak_detection/classifier_validation.csv.
2. Production: refit per seed on every observed row up to 31 Oct 2026 with the number of trees fixed at the validation
   early-stopping count × 1.1. Inputs: out-of-fold forecasts on the training period; forecasts of the protocol models
   (trained ≤ 30 Jun) on Jul–Oct, which are out-of-sample by construction.
3. Save models_final/peak_clf_h{h}_s{seed}.txt, reload them and check predictions are identical.
4. Add a "peak_alert" section per horizon to models_final/manifest.json (all existing keys unchanged).
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / "src"))
import forecast_lib as fl  # noqa: E402

DATA, CACHE, MODELS, OUT3 = HERE.parent / "03_backend/data/raw", HERE / "cache/final", HERE / "models_final", HERE / "outputs/part3_peak_detection"
TZ = "+01:00"
T = lambda s: pd.Timestamp(s + "T00:00:00" + TZ)
TRAIN_FROM, VAL_START, TEST_START, END = T("2025-01-29"), T("2026-07-01"), T("2026-09-01"), T("2026-11-01")
H, SEEDS, MAX_FAR = fl.HORIZONS, [42, 7, 123], 0.02
FEATS_EXTRA = ["f_p50_over_normal", "f_p90_over_normal", "f_excess_share"]


def _key(*a):
    return hashlib.md5(json.dumps(a, sort_keys=True, default=str).encode()).hexdigest()[:12]


def load(name):
    f = CACHE / f"{name}.npz"
    if not f.exists():
        raise FileNotFoundError(f"{f} missing — run part2_final_pipeline.ipynb and part3_peak_detection.ipynb first")
    return dict(np.load(f))


def main() -> None:
    raw = fl.load_raw(DATA); panel = fl.build_panel(raw); spec = fl.make_spec(raw)
    ts, y = panel.ts, panel.y.values; obs = ~np.isnan(y)
    X = {h: fl.build_features(panel, raw, spec, h) for h in H}
    MASK = {"tr": ((ts >= TRAIN_FROM) & (ts < VAL_START)).values & obs, "va": ((ts >= VAL_START) & (ts < TEST_START)).values & obs,
            "te": ((ts >= TEST_START) & (ts < END)).values & obs}
    sm_series = panel[MASK["tr"]].groupby(["bank_id", "channel"], observed=True).y.mean()
    SM = panel.join(sm_series.rename("sm"), on=["bank_id", "channel"]).sm.values
    part3 = pd.read_csv(OUT3 / "classifier_validation.csv")
    test3 = pd.read_csv(OUT3 / "test_results_by_seed.csv")
    manifest_path = MODELS / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    peak_alert, report = {}, []

    for h in H:
        naive = X[h].lag_w1.fillna(X[h].lag_w2).values
        ev = {s_: np.isfinite(naive[MASK[s_]]) for s_ in MASK}
        norm = {s_: X[h].normal.values[MASK[s_]] for s_ in MASK}
        act = {s_: fl.peak_flags(y[MASK[s_]], norm[s_], SM[MASK[s_]]) for s_ in MASK}
        oof = {q: load(f"oof_h{h}_q{int(q * 100)}")["oof"] for q in (0.5, 0.9)}

        def feats(split, seed):
            x = X[h][MASK[split]].copy()
            if split == "tr":
                p50, p90 = oof[0.5], oof[0.9]
            else:
                p50 = load(f"lgb_h{h}_q50_s{seed}_{_key(None)}")[split]; p90 = load(f"lgb_h{h}_q90_s{seed}_{_key(None)}")[split]
            nm = np.maximum(norm[split], 1.0)
            x["f_p50_over_normal"] = p50 / nm; x["f_p90_over_normal"] = p90 / nm; x["f_excess_share"] = (p50 - norm[split]) / SM[MASK[split]]
            return x

        def scores(prob, thr):
            d = fl.detection_metrics(act["va"][ev["va"]], (prob >= thr)[ev["va"]])
            return {k: d[k] for k in ("precision", "recall", "F1", "false-alarm rate")}

        Xtr = feats("tr", 42); ytr = act["tr"].astype(int); etr = ev["tr"]
        pos = ytr[etr].mean()
        thr_seed, prob_va_proto, files, trees = {}, [], [], {}
        for s in SEEDS:
            prm = dict(objective="binary", learning_rate=0.05, num_leaves=31, min_child_samples=100, feature_fraction=0.8, bagging_fraction=0.8,
                       bagging_freq=1, scale_pos_weight=(1 - pos) / pos, verbose=-1, seed=s)
            Xva = feats("va", s)
            dtr = lgb.Dataset(Xtr[etr], ytr[etr], categorical_feature=["bank_id", "channel"])
            dva = lgb.Dataset(Xva[ev["va"]], act["va"][ev["va"]].astype(int), reference=dtr)
            m = lgb.train({**prm, "metric": "average_precision"}, dtr, 3000, valid_sets=[dva], callbacks=[lgb.early_stopping(100, verbose=False)])
            p_va = m.predict(Xva, num_iteration=m.best_iteration); prob_va_proto.append(p_va)
            ref = part3[(part3.horizon == f"+{h}h") & (part3.seed == s)].iloc[0]
            thr_seed[s] = float(ref.threshold)
            sc = scores(p_va, thr_seed[s])
            report.append({"horizon": f"+{h}h", "seed": s, "trees (validation early stop)": m.best_iteration,
                           **{f"{k} (re-fit)": v for k, v in sc.items()}, "F1 (part 3)": ref.F1,
                           "match": all(abs(sc[k] - ref[k]) < 0.0015 for k in ("precision", "recall", "F1"))})
            # production refit: all observed rows ≤ 31 Oct 2026, trees fixed from validation × 1.1
            Xall = pd.concat([Xtr[etr], Xva[ev["va"]], feats("te", s)[ev["te"]]])
            yall = np.concatenate([ytr[etr], act["va"][ev["va"]].astype(int), act["te"][ev["te"]].astype(int)])
            n_trees = int(round(m.best_iteration * 1.1))
            pos_all = yall.mean()
            mp = lgb.train({**prm, "scale_pos_weight": (1 - pos_all) / pos_all}, lgb.Dataset(Xall, yall, categorical_feature=["bank_id", "channel"]), n_trees)
            fn = MODELS / f"peak_clf_h{h}_s{s}.txt"
            mp.save_model(str(fn))
            reloaded = lgb.Booster(model_file=str(fn))
            same = np.allclose(reloaded.predict(Xva), mp.predict(Xva), atol=1e-12)
            report[-1].update({"production trees": n_trees, "production rows": len(yall), "reload identical": bool(same)})
            files.append(fn.name); trees[fn.name] = n_trees

        thr = float(np.median(list(thr_seed.values())))
        bag_va = np.mean(prob_va_proto, axis=0)
        sc_bag = scores(bag_va, thr)
        t3 = test3[(test3.horizon == f"+{h}h") & (test3.detector == "level 2")]
        tb = test3[(test3.horizon == f"+{h}h") & (test3.detector == "baseline")]
        peak_alert[f"+{h}h"] = {
            "wording": "expected volume peak",
            "design": "single alert level (the two-level design was not confirmed on the test set, part 3)",
            "model_files": files, "trees": trees, "seeds_averaged": SEEDS, "aggregation": "mean of the seed probabilities",
            "decision_threshold": round(thr, 4), "threshold_per_seed_validation": {str(k): v for k, v in thr_seed.items()},
            "features": list(Xtr.columns),
            "derived_features": {"f_p50_over_normal": "P50 / max(normal, 1)", "f_p90_over_normal": "P90 / max(normal, 1)",
                                 "f_excess_share": "(P50 - normal) / series_mean"},
            "normal": "mean of the same hour over the last 4 weeks known at forecast time (feature 'normal' of forecast_lib)",
            "series_mean": {f"{b}|{c}": round(float(v), 3) for (b, c), v in sm_series.items()},
            "validation_bag_at_threshold": {k: round(float(v), 4) for k, v in sc_bag.items()},
            "validation_per_seed_part3": part3[part3.horizon == f"+{h}h"][["seed", "threshold", "precision", "recall", "F1", "false-alarm rate"]].round(4).to_dict("records"),
            "test_part3_classifier_mean_over_seeds": {k: round(float(t3[k].mean()), 4) for k in ("precision", "recall", "F1", "false-alarm rate", "label-window hit rate")},
            "test_part3_baseline_rule_mean_over_seeds": {k: round(float(tb[k].mean()), 4) for k in ("precision", "recall", "F1", "false-alarm rate", "label-window hit rate")},
            "note_test": "test figures = part 3 'level 2' detector (the classifier at its validation threshold for most seeds), scored once",
        }

    rep = pd.DataFrame(report)
    pd.set_option("display.width", 250)
    print(rep.round(4).to_string(index=False))
    if not rep["match"].all():
        raise SystemExit("re-fit validation scores do not match part 3 — manifest NOT updated")
    if not rep["reload identical"].all():
        raise SystemExit("reloaded models differ — manifest NOT updated")
    before = set(manifest.keys())
    manifest["peak_alert"] = peak_alert
    assert before <= set(manifest.keys())
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False, default=str), encoding="utf-8")
    rep.to_csv(HERE / "outputs/part3_peak_detection/peak_classifier_saved_check.csv", index=False)
    print("manifest updated with 'peak_alert'; existing keys kept:", sorted(before))


if __name__ == "__main__":
    main()
