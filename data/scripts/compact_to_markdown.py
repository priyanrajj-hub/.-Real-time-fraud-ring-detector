"""1-day local raw-data retention helper.

Summarizes local CSV files under data/raw/ into a compact Markdown report (KB)
and removes raw files older than --max-age-hours (default 24h), or immediately
with --purge-after-summary, keeping laptop storage minimal.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path

import polars as pl


def summarize_csv(path: Path) -> str:
    size_mb = path.stat().st_size / (1024 * 1024)
    lf = pl.scan_csv(path, infer_schema_length=5000)
    schema = lf.collect_schema()
    row_count = lf.select(pl.len()).collect().item()
    cols = ", ".join(f"`{k}` ({v})" for k, v in list(schema.items())[:12])
    extra = f" ... (+{len(schema) - 12} more)" if len(schema) > 12 else ""
    return (
        f"### `{path.name}`\n"
        f"- **Original size:** `{size_mb:.2f} MB`\n"
        f"- **Rows:** `{row_count:,}` · **Columns:** `{len(schema)}`\n"
        f"- **Schema preview:** {cols}{extra}\n"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw-dir", type=Path, default=Path("data/raw"))
    parser.add_argument("--out-md", type=Path, default=Path("docs/raw-data-compaction-log.md"))
    parser.add_argument("--max-age-hours", type=float, default=24.0)
    parser.add_argument("--purge-after-summary", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    csvs = sorted(args.raw_dir.rglob("*.csv")) if args.raw_dir.exists() else []
    if not csvs:
        print(f"No raw CSVs found under {args.raw_dir}.")
        return

    sections = [
        f"# Raw Data Compaction Log ({now.strftime('%Y-%m-%d %H:%M UTC')})\n",
        f"Policy: retain raw CSVs for at most `{args.max_age_hours}` hours, then compact to Markdown.\n",
    ]
    reclaimed_bytes = 0
    for p in csvs:
        age_hours = (now.timestamp() - p.stat().st_mtime) / 3600.0
        sections.append(summarize_csv(p))
        should_delete = args.purge_after_summary or age_hours >= args.max_age_hours
        if should_delete and not args.dry_run:
            reclaimed_bytes += p.stat().st_size
            p.unlink()
            sections.append(f"- **Retention action:** deleted local copy (age `{age_hours:.1f}h`).\n")
        elif should_delete:
            sections.append(f"- **Retention action:** dry-run (would delete, age `{age_hours:.1f}h`).\n")
        else:
            sections.append(f"- **Retention action:** kept temporarily (age `{age_hours:.1f}h < {args.max_age_hours}h`).\n")

    args.out_md.parent.mkdir(parents=True, exist_ok=True)
    args.out_md.write_text("\n".join(sections))
    print(f"Wrote {args.out_md} ({args.out_md.stat().st_size / 1024:.1f} KB); reclaimed {reclaimed_bytes / (1024*1024):.1f} MB.")


if __name__ == "__main__":
    main()
