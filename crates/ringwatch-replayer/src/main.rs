fn main() {
    let _ = std::any::type_name::<anyhow::Error>();
    let _ = std::any::type_name::<clap::Command>();
    let _ = std::any::type_name::<ringwatch_common::DatasetKind>();
    println!(
        "ringwatch-replayer: awaiting Phase 4 (rdkafka version pin linked: {:?})",
        rdkafka::util::get_rdkafka_version()
    );
}
