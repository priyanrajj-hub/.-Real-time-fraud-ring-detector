fn main() {
    let _ = std::any::type_name::<anyhow::Error>();
    let _ = std::any::type_name::<ort::session::Session>();
    let _ = std::any::type_name::<rdkafka::consumer::StreamConsumer>();
    println!(
        "ringwatch-scorer: awaiting Phase 4 ({})",
        ringwatch_graph::phase_status(ringwatch_common::DatasetKind::Synthetic)
    );
}
