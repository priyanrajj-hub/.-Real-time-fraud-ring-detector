//! DAA temporal graph algorithms (Phase 2).

use ringwatch_common::DatasetKind;

pub fn phase_status(kind: DatasetKind) -> String {
    format!("ringwatch-graph ({}) awaiting Phase 2 implementation", kind.as_str())
}
