use chrono::{DateTime, NaiveDateTime, TimeZone, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "dataset_kind", rename_all = "UPPERCASE")]
pub enum DatasetKind {
    #[serde(rename = "SYNTHETIC")]
    Synthetic,
    #[serde(rename = "REAL")]
    Real,
}

impl DatasetKind {
    pub fn as_str(self) -> &'static str {
        match self {
            DatasetKind::Synthetic => "SYNTHETIC",
            DatasetKind::Real => "REAL",
        }
    }
}

#[derive(Debug, Error)]
pub enum RingWatchError {
    #[error("invalid CSV row {row_num}: {reason}")]
    InvalidCsvRow { row_num: u64, reason: String },
    #[error("invalid timestamp '{raw}': {reason}")]
    InvalidTimestamp { raw: String, reason: String },
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
}

/// Deterministic transaction identifier built strictly from source file name and
/// 1-based data row index. Identical transfer payloads in separate rows keep
/// distinct IDs and are never deduplicated by content.
pub fn make_stable_tx_id(source_file: &str, row_num: u64) -> String {
    format!("{source_file}:{row_num}")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IbmTransferRow {
    pub tx_id: String,
    pub source_file: String,
    pub source_row_num: i64,
    pub event_ts: DateTime<Utc>,
    pub from_bank_code: String,
    pub from_account_ext: String,
    pub to_bank_code: String,
    pub to_account_ext: String,
    pub amount_received: Decimal,
    pub receiving_currency: String,
    pub amount_paid: Decimal,
    pub payment_currency: String,
    pub payment_format: String,
    pub is_laundering: Option<i16>,
}

/// Parses IBM AML timestamp formats such as `2022/09/01 00:20`,
/// `2022/09/01 00:20:05`, or ISO-8601 `2022-09-01 00:20:00`.
pub fn parse_ibm_timestamp(raw: &str) -> Result<DateTime<Utc>, RingWatchError> {
    let trimmed = raw.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Ok(dt.with_timezone(&Utc));
    }

    const FORMATS: [&str; 4] = [
        "%Y/%m/%d %H:%M",
        "%Y/%m/%d %H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
    ];
    for fmt in FORMATS {
        if let Ok(naive) = NaiveDateTime::parse_from_str(trimmed, fmt) {
            return Ok(Utc.from_utc_datetime(&naive));
        }
    }

    Err(RingWatchError::InvalidTimestamp {
        raw: trimmed.to_string(),
        reason: "expected YYYY/MM/DD HH:MM[:SS] or ISO-8601 UTC timestamp".to_string(),
    })
}

/// Parses a single 11-column IBM AML CSV record positionally so duplicate
/// `Account` column headers are mapped unambiguously to sender and receiver.
pub fn parse_ibm_csv_record(
    record: &csv::StringRecord,
    source_file: &str,
    row_num: u64,
) -> Result<IbmTransferRow, RingWatchError> {
    if record.len() < 11 {
        return Err(RingWatchError::InvalidCsvRow {
            row_num,
            reason: format!("expected 11 columns, got {}", record.len()),
        });
    }

    let event_ts = parse_ibm_timestamp(&record[0])?;
    let from_bank_code = record[1].trim().to_string();
    let from_account_ext = record[2].trim().to_string();
    let to_bank_code = record[3].trim().to_string();
    let to_account_ext = record[4].trim().to_string();

    let amount_received = record[5]
        .trim()
        .parse::<Decimal>()
        .map_err(|e| RingWatchError::InvalidCsvRow {
            row_num,
            reason: format!("invalid Amount Received '{}': {e}", &record[5]),
        })?;
    let receiving_currency = record[6].trim().to_string();
    let amount_paid = record[7]
        .trim()
        .parse::<Decimal>()
        .map_err(|e| RingWatchError::InvalidCsvRow {
            row_num,
            reason: format!("invalid Amount Paid '{}': {e}", &record[7]),
        })?;
    let payment_currency = record[8].trim().to_string();
    let payment_format = record[9].trim().to_string();
    let is_laundering = record[10]
        .trim()
        .parse::<i16>()
        .map_err(|e| RingWatchError::InvalidCsvRow {
            row_num,
            reason: format!("invalid Is Laundering '{}': {e}", &record[10]),
        })?;

    if !matches!(is_laundering, 0 | 1) {
        return Err(RingWatchError::InvalidCsvRow {
            row_num,
            reason: format!("Is Laundering must be 0 or 1, got {is_laundering}"),
        });
    }

    let source_row_num = i64::try_from(row_num).map_err(|_| RingWatchError::InvalidCsvRow {
        row_num,
        reason: "row_num exceeds i64".to_string(),
    })?;

    Ok(IbmTransferRow {
        tx_id: make_stable_tx_id(source_file, row_num),
        source_file: source_file.to_string(),
        source_row_num,
        event_ts,
        from_bank_code,
        from_account_ext,
        to_bank_code,
        to_account_ext,
        amount_received,
        receiving_currency,
        amount_paid,
        payment_currency,
        payment_format,
        is_laundering: Some(is_laundering),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_identical_rows_with_distinct_stable_ids() {
        let r1 = csv::StringRecord::from(vec![
            "2022/09/01 00:20",
            "10",
            "8000EBD30",
            "10",
            "8000EBD30",
            "3697.34",
            "US Dollar",
            "3697.34",
            "US Dollar",
            "Reinvestment",
            "0",
        ]);
        let r2 = r1.clone();

        let p1 = parse_ibm_csv_record(&r1, "HI-Small_Trans.csv", 1).expect("row 1 valid");
        let p2 = parse_ibm_csv_record(&r2, "HI-Small_Trans.csv", 2).expect("row 2 valid");

        assert_eq!(p1.tx_id, "HI-Small_Trans.csv:1");
        assert_eq!(p2.tx_id, "HI-Small_Trans.csv:2");
        assert_ne!(p1.tx_id, p2.tx_id);
        assert_eq!(p1.amount_paid, p2.amount_paid);
    }

    #[test]
    fn parses_slash_and_iso_timestamps() {
        let dt1 = parse_ibm_timestamp("2022/09/01 00:20").expect("slash format");
        let dt2 = parse_ibm_timestamp("2022-09-01 00:20:00").expect("iso naive format");
        assert_eq!(dt1, dt2);
    }
}
