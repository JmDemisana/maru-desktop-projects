use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

pub struct AppJsonStore {
    file_path: PathBuf,
    data: Mutex<HashMap<String, Value>>,
}

impl AppJsonStore {
    pub fn load(app_config_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&app_config_dir);
        let file_path = app_config_dir.join("state.json");
        let data = std::fs::read_to_string(&file_path)
            .ok()
            .and_then(|s| serde_json::from_str::<HashMap<String, Value>>(&s).ok())
            .unwrap_or_default();
        Self {
            file_path,
            data: Mutex::new(data),
        }
    }

    pub fn get_all(&self) -> HashMap<String, Value> {
        self.data.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        self.data.lock().ok()?.get(key).cloned()
    }

    pub fn set(&self, key: String, value: Value) -> Result<(), String> {
        let mut guard = self.data.lock().map_err(|_| "Store lock poisoned")?;
        guard.insert(key, value);
        self.persist_locked(&guard)
    }

    pub fn remove(&self, key: &str) -> Result<(), String> {
        let mut guard = self.data.lock().map_err(|_| "Store lock poisoned")?;
        guard.remove(key);
        self.persist_locked(&guard)
    }

    fn persist_locked(&self, map: &HashMap<String, Value>) -> Result<(), String> {
        if let Some(parent) = self.file_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = self.file_path.with_extension("json.tmp");
        let json = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
        std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
        let mut renamed = false;
        for attempt in 0..3 {
            if std::fs::rename(&tmp, &self.file_path).is_ok() {
                renamed = true;
                break;
            }
            if attempt < 2 {
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
        }
        if !renamed {
            std::fs::copy(&tmp, &self.file_path).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_file(&tmp);
        }
        Ok(())
    }
}
