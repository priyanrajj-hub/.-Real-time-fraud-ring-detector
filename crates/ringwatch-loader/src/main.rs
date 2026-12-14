use std::path::PathBuf;

use anyhow::Result;
use clap::{Parser, Subcommand};
use ringwatch_loader::{
    DEFAULT_BATCH_SIZE, connect_pool, inspect_ibm_dates, load_elliptic_tx_graph, load_ibm_csv,
    run_migrations, run_sql_benchmarks,
};

#[derive(Debug, Parser)]
#[command(name = "ringwatch-loader", about = "RingWatch DB migrations & idempotent COPY loader")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Run embedded SQL migrations against PostgreSQL
    Migrate {
        #[arg(long, env = "DATABASE_URL")]
        database_url: String,
    },
    /// Load IBM AML CSV idempotently using stable source_file:row_num IDs and COPY
    LoadIbm {
        #[arg(long, env = "DATABASE_URL")]
        database_url: String,
        #[arg(long, default_value = "ibm_aml_hi_small")]
        dataset_id: String,
        #[arg(long)]
        csv: PathBuf,
        #[arg(long, default_value_t = DEFAULT_BATCH_SIZE)]
        batch_size: usize,
    },
    /// Load REAL Elliptic++ Bitcoin transaction-flow graph idempotently (class=3 stored as NULL)
    LoadElliptic {
        #[arg(long, env = "DATABASE_URL")]
        database_url: String,
        #[arg(long, default_value = "elliptic_pp_tx")]
        dataset_id: String,
        #[arg(long)]
        data_dir: PathBuf,
        #[arg(long, default_value_t = DEFAULT_BATCH_SIZE)]
        batch_size: usize,
    },
    /// Print per-day row & laundering distribution for chronological split inspection
    InspectDates {
        #[arg(long)]
        csv: PathBuf,
    },
    /// Run EXPLAIN (ANALYZE, BUFFERS) comparisons before/after indexes
    BenchSql {
        #[arg(long, env = "DATABASE_URL")]
        database_url: String,
        #[arg(long)]
        dataset_id: Option<String>,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "ringwatch_loader=info".into()),
        )
        .init();

    let cli = Cli::parse();
    match cli.command {
        Command::Migrate { database_url } => {
            let pool = connect_pool(&database_url, 4).await?;
            run_migrations(&pool).await?;
            println!("Migrations applied cleanly.");
        }
        Command::LoadIbm {
            database_url,
            dataset_id,
            csv,
            batch_size,
        } => {
            let pool = connect_pool(&database_url, 6).await?;
            run_migrations(&pool).await?;
            let summary = load_ibm_csv(&pool, &dataset_id, &csv, batch_size).await?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Command::LoadElliptic {
            database_url,
            dataset_id,
            data_dir,
            batch_size,
        } => {
            let pool = connect_pool(&database_url, 6).await?;
            run_migrations(&pool).await?;
            let summary = load_elliptic_tx_graph(&pool, &dataset_id, &data_dir, batch_size).await?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Command::InspectDates { csv } => {
            let (min_day, max_day, rows, total_rows) = inspect_ibm_dates(&csv)?;
            println!("File: {} | Total rows: {} | Range: {} .. {}", csv.display(), total_rows, min_day, max_day);
            println!("{:<12} {:>12} {:>14} {:>12}", "Date", "Total", "Laundering", "Rate %");
            for r in rows {
                println!(
                    "{:<12} {:>12} {:>14} {:>11.4}%",
                    r.day, r.total_txs, r.laundering_txs, r.laundering_rate_pct
                );
            }
        }
        Command::BenchSql {
            database_url,
            dataset_id,
        } => {
            let pool = connect_pool(&database_url, 4).await?;
            run_sql_benchmarks(&pool, dataset_id.as_deref()).await?;
        }
    }

    Ok(())
}
