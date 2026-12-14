mod store;

use base64::Engine;
use std::fs;
use std::process::Command;
use std::time::Duration;
use store::{
    default_downloads_dir, default_store_dir, delete_receipt_in, directory_fingerprint,
    ensure_store_dir, list_receipts_in, sanitize_png_filename, save_receipt_in, Receipt,
    ReceiptsPayload,
};
use tauri::Emitter;

#[tauri::command]
fn list_receipts() -> Result<ReceiptsPayload, String> {
    let dir = default_store_dir();
    let downloads = default_downloads_dir();
    let receipts = list_receipts_in(&dir)?;
    Ok(ReceiptsPayload {
        receipts,
        store_dir: dir.to_string_lossy().to_string(),
        downloads_dir: downloads.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn save_receipt(receipt: Receipt) -> Result<Receipt, String> {
    let dir = default_store_dir();
    save_receipt_in(&dir, receipt)
}

#[tauri::command]
fn delete_receipt(id: String) -> Result<(), String> {
    let dir = default_store_dir();
    delete_receipt_in(&dir, &id)
}

#[tauri::command]
fn save_png_export(filename: String, data_base64: String) -> Result<String, String> {
    let clean_b64 = data_base64
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&data_base64);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64)
        .map_err(|e| format!("Invalid PNG payload: {e}"))?;

    let downloads = default_downloads_dir();
    fs::create_dir_all(&downloads)
        .map_err(|e| format!("Failed to prepare Downloads folder: {e}"))?;
    let safe_name = sanitize_png_filename(&filename);
    let out_path = downloads.join(safe_name);
    fs::write(&out_path, bytes)
        .map_err(|e| format!("Failed to write PNG file: {e}"))?;
    Ok(out_path.to_string_lossy().to_string())
}

#[tauri::command]
fn copy_png_to_clipboard(data_base64: String) -> Result<(), String> {
    let clean_b64 = data_base64
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(&data_base64);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64)
        .map_err(|e| format!("Invalid PNG payload: {e}"))?;

    let tmp_path = std::env::temp_dir().join("nanami_receipt_clipboard.png");
    fs::write(&tmp_path, bytes)
        .map_err(|e| format!("Failed to stage PNG for clipboard: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let escaped = tmp_path.to_string_lossy().replace('\'', "''");
        let ps = format!(
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; \
             $img = [System.Drawing.Image]::FromFile('{escaped}'); \
             [System.Windows.Forms.Clipboard]::SetImage($img); \
             $img.Dispose()"
        );
        let status = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", &ps])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("Failed to invoke clipboard helper: {e}"))?;
        if !status.success() {
            return Err("Windows clipboard helper failed to copy PNG.".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
fn open_receipts_folder() -> Result<(), String> {
    let dir = default_store_dir();
    ensure_store_dir(&dir)?;
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn reveal_file(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| format!("Failed to reveal file: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let store_dir = default_store_dir();
            let _ = ensure_store_dir(&store_dir);

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut prev = directory_fingerprint(&store_dir);
                loop {
                    std::thread::sleep(Duration::from_millis(1500));
                    let next = directory_fingerprint(&store_dir);
                    if next != prev {
                        prev = next;
                        let _ = handle.emit("receipts:changed", ());
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_receipts,
            save_receipt,
            delete_receipt,
            save_png_export,
            copy_png_to_clipboard,
            open_receipts_folder,
            reveal_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Nanami Receipts");
}
