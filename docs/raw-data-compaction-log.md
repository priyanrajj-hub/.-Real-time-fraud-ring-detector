# Raw Data Compaction Log (2026-12-14 11:57 UTC)

Policy: retain raw CSVs for at most `24.0` hours, then compact to Markdown.

### `txs_classes.csv`
- **Original size:** `2.25 MB`
- **Rows:** `203,769` · **Columns:** `2`
- **Schema preview:** `txId` (Int64), `class` (Int64)

- **Retention action:** deleted local copy (age `29701.4h`).

### `txs_edgelist.csv`
- **Original size:** `4.26 MB`
- **Rows:** `234,355` · **Columns:** `2`
- **Schema preview:** `txId1` (Int64), `txId2` (Int64)

- **Retention action:** deleted local copy (age `29701.4h`).

### `txs_features.csv`
- **Original size:** `662.60 MB`
- **Rows:** `203,769` · **Columns:** `184`
- **Schema preview:** `txId` (Int64), `Time step` (Int64), `Local_feature_1` (Float64), `Local_feature_2` (Float64), `Local_feature_3` (Float64), `Local_feature_4` (Float64), `Local_feature_5` (Float64), `Local_feature_6` (Float64), `Local_feature_7` (Float64), `Local_feature_8` (Float64), `Local_feature_9` (Float64), `Local_feature_10` (Float64) ... (+172 more)

- **Retention action:** deleted local copy (age `29701.4h`).
