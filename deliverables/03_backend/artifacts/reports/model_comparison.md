# Walk-Forward Backtest & Model Comparison Report

- **Forecasting Grain**: `bank_channel`
- **Causal Evaluation Folds**: `[2, 3, 4]`
- **Best Model**: `lightgbm`
- **Final Ensemble Weights (for Nov 2026)**: `{'seasonal_naive': 0.0046, 'ridge': 0.0, 'hist_gbm': 0.0, 'lightgbm': 0.5399, 'xgboost': 0.3512, 'neural_mlp': 0.1043}`
- **Causal Conformal Uncertainty (OOF)**: `{'empirical_coverage': 0.8303, 'target_coverage': 0.8, 'mean_interval_width': 359.01, 'winkler_score': 552.15, 'pinball_p10': 24.348, 'pinball_p50': 56.646, 'pinball_p90': 30.867, 'evaluated_folds': [3, 4]}`
- **Peak Detection Evaluation (OOF)**: `{'evaluated_channel_hours': 53741, 'labeled_windows_in_range': 27, 'window_hit_rate': 0.9259, 'hourly_anomaly_precision': 0.4715, 'hourly_anomaly_recall': 0.0912, 'hourly_anomaly_f1': 0.1528}`

## Model Comparison (Strictly Out-of-Sample Causal Folds)

| Model | Evaluated Rows | Tx MAE | Tx RMSE | Tx WAPE (%) | Approved MAE | Declined MAE | Amount WAPE (%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lightgbm` | 53,741 | 121.39 | 416.52 | 11.20% | 114.79 | 9.75 | 15.56% |
| `xgboost` | 53,741 | 121.76 | 414.67 | 11.23% | 115.01 | 9.84 | 14.95% |
| `ensemble` | 53,741 | 122.15 | 401.91 | 11.27% | 114.98 | 11.41 | 14.90% |
| `hist_gbm` | 53,741 | 123.66 | 420.68 | 11.41% | 116.93 | 9.74 | 15.99% |
| `seasonal_naive` | 53,741 | 160.97 | 523.42 | 14.85% | 153.14 | 12.16 | 20.78% |
| `neural_mlp` | 53,741 | 178.50 | 714.17 | 16.47% | 164.78 | 23.84 | 16.49% |
| `ridge` | 53,741 | 261.76 | 769.76 | 24.15% | 248.26 | 16.58 | 52.80% |

## Channel Breakdown (`lightgbm`)

| Channel | Evaluated Rows | Tx MAE | Tx WAPE (%) | Amount WAPE (%) |
| --- | ---: | ---: | ---: | ---: |
| ECOMMERCE | 10,744 | 99.98 | 11.54% | 23.85% |
| GAB | 10,754 | 293.97 | 10.79% | 14.67% |
| GUICHET | 10,754 | 6.91 | 14.03% | 16.30% |
| MOBILE | 10,739 | 179.01 | 11.58% | 16.46% |
| TPE | 10,750 | 27.09 | 11.58% | 14.33% |
