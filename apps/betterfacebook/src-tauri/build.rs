const RELEASE_EPOCH_BASE: u64 = 10_000_000;
const RELEASE_STRIDE: u64 = 10_000;
const STABLE_OFFSET: u64 = 9_999;

fn derive_from_version(ver: &str, fallback_rel: u64) -> (String, u64) {
    let trimmed = ver.trim();
    if !trimmed.is_empty() && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(rel) = trimmed.parse::<u64>() {
            let code = RELEASE_EPOCH_BASE
                .saturating_add(rel.saturating_mul(RELEASE_STRIDE))
                .saturating_add(STABLE_OFFSET);
            return (format!("Release {rel}"), code);
        }
    }
    if let Some((rel_s, seq_s)) = trimmed.split_once("-rotator.") {
        if let (Ok(rel), Ok(seq)) = (rel_s.trim().parse::<u64>(), seq_s.trim().parse::<u64>()) {
            let clamped_seq = seq.min(STABLE_OFFSET.saturating_sub(1));
            let code = RELEASE_EPOCH_BASE
                .saturating_add(rel.saturating_mul(RELEASE_STRIDE))
                .saturating_add(clamped_seq);
            return (format!("Rotator {rel}-{seq_s}"), code);
        }
    }
    let code = RELEASE_EPOCH_BASE
        .saturating_add(fallback_rel.saturating_mul(RELEASE_STRIDE))
        .saturating_add(STABLE_OFFSET);
    (format!("Release {fallback_rel}"), code)
}

fn main() {
    println!("cargo:rerun-if-env-changed=BF_BUILD_VERSION");
    println!("cargo:rerun-if-env-changed=BF_BUILD_LABEL");
    println!("cargo:rerun-if-env-changed=BF_VERSION_CODE");
    println!("cargo:rerun-if-changed=../BETTERFACEBOOK_RELEASE");

    let rel_num: u64 = std::fs::read_to_string("../BETTERFACEBOOK_RELEASE")
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .filter(|&n| n > 0)
        .unwrap_or(5);

    let build_version = std::env::var("BF_BUILD_VERSION")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| rel_num.to_string());

    let (derived_label, derived_code) = derive_from_version(&build_version, rel_num);

    let build_label = std::env::var("BF_BUILD_LABEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(derived_label);

    let version_code = std::env::var("BF_VERSION_CODE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.parse::<u64>().ok().is_some_and(|n| n > 0))
        .unwrap_or_else(|| derived_code.to_string());

    println!("cargo:rustc-env=BF_BUILD_VERSION={build_version}");
    println!("cargo:rustc-env=BF_BUILD_LABEL={build_label}");
    println!("cargo:rustc-env=BF_VERSION_CODE={version_code}");

    tauri_build::build()
}
