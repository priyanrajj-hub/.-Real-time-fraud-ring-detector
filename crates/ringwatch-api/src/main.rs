fn main() {
    let _ = std::any::type_name::<axum::Router>();
    let _ = std::any::type_name::<tower_http::cors::CorsLayer>();
    let _ = std::any::type_name::<ringwatch_common::DatasetKind>();
    let _ = std::any::type_name::<anyhow::Error>();
    let _ = std::any::type_name::<tracing_subscriber::EnvFilter>();
    println!("ringwatch-api: awaiting Phase 5 (axum + tower-http pins verified)");
}
