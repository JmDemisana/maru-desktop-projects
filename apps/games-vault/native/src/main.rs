#![windows_subsystem = "windows"]

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::time::{Duration, Instant};

use tao::dpi::{LogicalSize, PhysicalPosition};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoop};
use tao::window::{Icon, WindowBuilder};
use wry::{WebContext, WebViewBuilder};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const APP_ICON_PNG: &[u8] = include_bytes!("../assets/app_icon.png");

struct ServerGuard {
    child: Child,
    stdin: Option<ChildStdin>,
    port: u16,
    closed: bool,
}

impl ServerGuard {
    fn shutdown(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;

        if let Ok(mut stream) = TcpStream::connect_timeout(
            &format!("127.0.0.1:{}", self.port).parse().unwrap(),
            Duration::from_millis(350),
        ) {
            let _ = stream.set_write_timeout(Some(Duration::from_millis(350)));
            let req = format!(
                "POST /api/exit HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                self.port
            );
            let _ = stream.write_all(req.as_bytes());
        }

        self.stdin.take();

        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = self.child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for ServerGuard {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn find_server_script() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let next_to_exe = dir.join("ui_server.py");
            if next_to_exe.is_file() {
                return next_to_exe;
            }
        }
    }
    let repo_path = PathBuf::from(r"D:\projects\maru-desktop-projects\apps\games-vault\ui_server.py");
    if repo_path.is_file() {
        return repo_path;
    }
    repo_path
}

fn spawn_backend() -> Result<ServerGuard, String> {
    let script = find_server_script();
    let mut cmd = Command::new("py");
    cmd.arg("-u")
        .arg(&script)
        .arg("--embedded")
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);

    if let Some(parent) = script.parent() {
        cmd.current_dir(parent);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start Python backend ({}): {}", script.display(), e))?;

    let stdin = child.stdin.take();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Backend stdout unavailable".to_string())?;

    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let mut port: Option<u16> = None;

    for _ in 0..40 {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("READY ") {
                    if let Ok(p) = rest.trim().parse::<u16>() {
                        port = Some(p);
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }

    let port = match port {
        Some(p) => p,
        None => {
            let _ = child.kill();
            return Err("Backend did not report READY port.".to_string());
        }
    };

    std::thread::spawn(move || {
        let mut sink = Vec::with_capacity(256);
        while reader.read_until(b'\n', &mut sink).unwrap_or(0) > 0 {
            sink.clear();
        }
    });

    Ok(ServerGuard {
        child,
        stdin,
        port,
        closed: false,
    })
}

fn load_window_icon() -> Option<Icon> {
    let img = image::load_from_memory(APP_ICON_PNG).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

fn webview_data_dir() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("GamesVault").join("WebView2");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn main() {
    let mut backend = match spawn_backend() {
        Ok(b) => b,
        Err(_) => return,
    };

    let url = format!("http://127.0.0.1:{}/", backend.port);
    let event_loop = EventLoop::new();

    let mut wb = WindowBuilder::new()
        .with_title("Games Vault")
        .with_inner_size(LogicalSize::new(1320.0, 840.0))
        .with_min_inner_size(LogicalSize::new(920.0, 600.0))
        .with_visible(false);

    if let Some(icon) = load_window_icon() {
        wb = wb.with_window_icon(Some(icon));
    }

    let window = match wb.build(&event_loop) {
        Ok(w) => w,
        Err(_) => {
            backend.shutdown();
            return;
        }
    };

    if let Some(monitor) = window.primary_monitor().or_else(|| window.current_monitor()) {
        let m_pos = monitor.position();
        let m_size = monitor.size();
        let w_size = window.outer_size();
        let x = m_pos.x + (m_size.width as i32 - w_size.width as i32) / 2;
        let y = m_pos.y + (m_size.height as i32 - w_size.height as i32) / 2;
        window.set_outer_position(PhysicalPosition::new(x.max(m_pos.x), y.max(m_pos.y)));
    }

    let mut web_context = WebContext::new(Some(webview_data_dir()));
    let _webview = match WebViewBuilder::with_web_context(&mut web_context)
        .with_url(&url)
        .with_background_color((15, 29, 51, 255))
        .with_devtools(false)
        .build(&window)
    {
        Ok(wv) => wv,
        Err(_) => {
            backend.shutdown();
            return;
        }
    };

    window.set_visible(true);
    window.set_focus();

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                backend.shutdown();
                *control_flow = ControlFlow::Exit;
            }
            Event::LoopDestroyed => {
                backend.shutdown();
            }
            _ => {}
        }
    });
}
