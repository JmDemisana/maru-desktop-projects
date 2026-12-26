fn main() {
    #[cfg(target_os = "windows")]
    {
        println!("cargo:rustc-link-lib=advapi32");
        let ico = std::path::Path::new("assets/app_icon.ico");
        if ico.exists() {
            let mut res = winres::WindowsResource::new();
            res.set_icon("assets/app_icon.ico");
            res.set("ProductName", "Games Vault");
            res.set("FileDescription", "Consolidated Owned Games & Valuation Database");
            let _ = res.compile();
        }
    }
}
