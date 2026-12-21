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

    let build_label = std::env::var("BF_BUILD_LABEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("Release {rel_num}"));

    let version_code = std::env::var("BF_VERSION_CODE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.parse::<u64>().is_ok())
        .unwrap_or_else(|| (rel_num * 1000 + 999).to_string());

    println!("cargo:rustc-env=BF_BUILD_VERSION={build_version}");
    println!("cargo:rustc-env=BF_BUILD_LABEL={build_label}");
    println!("cargo:rustc-env=BF_VERSION_CODE={version_code}");

    tauri_build::build()
}
