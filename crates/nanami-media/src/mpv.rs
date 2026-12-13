use libloading::{Library, Symbol};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const MPV_FORMAT_INT64: c_int = 4;

type MpvCreateFn = unsafe extern "C" fn() -> *mut c_void;
type MpvInitializeFn = unsafe extern "C" fn(*mut c_void) -> c_int;
type MpvSetOptionFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *const c_void) -> c_int;
type MpvSetOptionStringFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type MpvCommandFn = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
type MpvSetPropertyStringFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type MpvGetPropertyStringFn = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char;
type MpvWaitEventFn = unsafe extern "C" fn(*mut c_void, f64) -> *const MpvEvent;
type MpvFreeFn = unsafe extern "C" fn(*mut c_void);
type MpvTerminateDestroyFn = unsafe extern "C" fn(*mut c_void);

#[repr(C)]
struct MpvEvent {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct MpvEventEndFile {
    reason: c_int,
    error: c_int,
}

const MPV_EVENT_NONE: c_int = 0;
const MPV_EVENT_SHUTDOWN: c_int = 1;
const MPV_EVENT_END_FILE: c_int = 7;
const MPV_END_FILE_REASON_ERROR: c_int = 4;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub visible: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvTrackInfo {
    pub id: i64,
    pub track_type: String,
    pub title: Option<String>,
    pub lang: Option<String>,
    pub codec: Option<String>,
    pub selected: bool,
    pub external: bool,
    #[serde(default)]
    pub external_filename: Option<String>,
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MpvStateSnapshot {
    pub ready: bool,
    pub loaded: bool,
    pub position: f64,
    pub duration: f64,
    pub buffered: f64,
    pub paused: bool,
    pub buffering: bool,
    pub eof: bool,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub audio_tracks: Vec<MpvTrackInfo>,
    pub sub_tracks: Vec<MpvTrackInfo>,
    pub video_width: i64,
    pub video_height: i64,
    pub cache_buffering_state: i64,
    pub cache_speed_bps: f64,
    pub video_bitrate_bps: f64,
    pub demuxer_cache_duration: f64,
    pub available: bool,
    pub error: Option<String>,
}

struct MpvSymbols {
    _lib: Library,
    create: MpvCreateFn,
    initialize: MpvInitializeFn,
    set_option: MpvSetOptionFn,
    set_option_string: MpvSetOptionStringFn,
    command: MpvCommandFn,
    set_property_string: MpvSetPropertyStringFn,
    get_property_string: MpvGetPropertyStringFn,
    wait_event: MpvWaitEventFn,
    free: MpvFreeFn,
    terminate_destroy: MpvTerminateDestroyFn,
}

// libmpv C symbols are process-global function pointers inside a loaded DLL.
unsafe impl Send for MpvSymbols {}
unsafe impl Sync for MpvSymbols {}

struct MpvRuntime {
    syms: Arc<MpvSymbols>,
    handle: *mut c_void,
    child_hwnd: isize,
    owner_hwnd: isize,
    has_media: bool,
    current_media_url: Option<String>,
    external_sub_url: Option<String>,
    last_error: Option<String>,
}

// libmpv explicitly documents its mpv_handle API as thread-safe; we also guard it behind a Mutex.
unsafe impl Send for MpvRuntime {}

impl MpvRuntime {
    fn set_opt_str(&self, key: &str, val: &str) {
        if let (Ok(k), Ok(v)) = (CString::new(key), CString::new(val)) {
            unsafe {
                (self.syms.set_option_string)(self.handle, k.as_ptr(), v.as_ptr());
            }
        }
    }

    fn set_prop_str(&self, key: &str, val: &str) -> Result<(), String> {
        let k = CString::new(key).map_err(|_| "Invalid property name")?;
        let v = CString::new(val).map_err(|_| "Invalid property value")?;
        let code = unsafe { (self.syms.set_property_string)(self.handle, k.as_ptr(), v.as_ptr()) };
        if code < 0 {
            Err(format!("mpv set_property({key}) failed with code {code}"))
        } else {
            Ok(())
        }
    }

    fn get_prop_str(&self, key: &str) -> Option<String> {
        let k = CString::new(key).ok()?;
        unsafe {
            let ptr = (self.syms.get_property_string)(self.handle, k.as_ptr());
            if ptr.is_null() {
                return None;
            }
            let out = CStr::from_ptr(ptr).to_string_lossy().into_owned();
            (self.syms.free)(ptr as *mut c_void);
            Some(out)
        }
    }

    fn run_command(&self, args: &[&str]) -> Result<(), String> {
        let c_args: Vec<CString> = args
            .iter()
            .map(|a| CString::new(*a).map_err(|_| "Invalid mpv command arg".to_string()))
            .collect::<Result<Vec<_>, _>>()?;
        let mut ptrs: Vec<*const c_char> = c_args.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        let code = unsafe { (self.syms.command)(self.handle, ptrs.as_ptr()) };
        if code < 0 {
            Err(format!("mpv command({:?}) failed with code {code}", args.first()))
        } else {
            Ok(())
        }
    }

    fn drain_events(&mut self) {
        if self.handle.is_null() {
            return;
        }
        for _ in 0..32 {
            let ev_ptr = unsafe { (self.syms.wait_event)(self.handle, 0.0) };
            if ev_ptr.is_null() {
                break;
            }
            let ev = unsafe { &*ev_ptr };
            if ev.event_id == MPV_EVENT_NONE {
                break;
            }
            if ev.event_id == MPV_EVENT_END_FILE && !ev.data.is_null() {
                let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                if end.reason == MPV_END_FILE_REASON_ERROR {
                    let msg = match end.error {
                        -13 => "Video stream failed to load (network or codec error).".to_string(),
                        -14 => "Unsupported video or container format.".to_string(),
                        code => format!("Video playback failed (mpv error {code})."),
                    };
                    self.last_error = Some(msg);
                }
            }
        }
    }
}

impl Drop for MpvRuntime {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                (self.syms.terminate_destroy)(self.handle);
            }
            self.handle = std::ptr::null_mut();
        }
        #[cfg(target_os = "windows")]
        if self.child_hwnd != 0 {
            unsafe {
                use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
                use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
                let _ = PostMessageW(
                    Some(HWND(self.child_hwnd as *mut c_void)),
                    WM_CLOSE,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
        }
    }
}

static MPV_EVENT_APP: OnceLock<AppHandle> = OnceLock::new();
static MPV_START_INSTANT: OnceLock<Instant> = OnceLock::new();
static MPV_CHILD_HWND_GLOBAL: AtomicIsize = AtomicIsize::new(0);
static MPV_OWNER_HWND_GLOBAL: AtomicIsize = AtomicIsize::new(0);
static MPV_HUD_HWND_GLOBAL: AtomicIsize = AtomicIsize::new(0);
static MPV_PIP_HUD_HWND_GLOBAL: AtomicIsize = AtomicIsize::new(0);
static MPV_MAIN_THREAD_ID: AtomicU32 = AtomicU32::new(0);
static MPV_LAST_MOUSEMOVE_MS: AtomicU64 = AtomicU64::new(0);
static MPV_PIP_ACTIVE: AtomicBool = AtomicBool::new(false);
static MPV_FULLSCREEN_VIDEO: AtomicBool = AtomicBool::new(false);

fn monotonic_ms() -> u64 {
    let origin = MPV_START_INSTANT.get_or_init(Instant::now);
    origin.elapsed().as_millis() as u64
}

pub fn register_main_thread() {
    #[cfg(target_os = "windows")]
    unsafe {
        let tid = windows::Win32::System::Threading::GetCurrentThreadId();
        MPV_MAIN_THREAD_ID.store(tid, Ordering::SeqCst);
    }
}

#[cfg(target_os = "windows")]
fn is_on_main_thread() -> bool {
    let main_tid = MPV_MAIN_THREAD_ID.load(Ordering::SeqCst);
    if main_tid == 0 {
        return false;
    }
    unsafe { windows::Win32::System::Threading::GetCurrentThreadId() == main_tid }
}

#[cfg(target_os = "windows")]
unsafe fn dpi_scale_for_hwnd(hwnd: windows::Win32::Foundation::HWND) -> f32 {
    let dpi = windows::Win32::UI::HiDpi::GetDpiForWindow(hwnd);
    if dpi >= 48 {
        (dpi as f32) / 96.0
    } else {
        1.0
    }
}

#[cfg(target_os = "windows")]
unsafe fn apply_dwm_corner_pref(hwnd: windows::Win32::Foundation::HWND, rounded: bool) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DWMWCP_ROUND,
    };
    let pref = if rounded {
        DWMWCP_ROUND
    } else {
        DWMWCP_DONOTROUND
    };
    let _ = DwmSetWindowAttribute(
        hwnd,
        DWMWA_WINDOW_CORNER_PREFERENCE,
        &pref as *const _ as *const c_void,
        std::mem::size_of_val(&pref) as u32,
    );
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn mpv_child_wndproc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::Foundation::{HWND, LRESULT, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{FillRect, GetStockObject, BLACK_BRUSH, HBRUSH};
    use windows::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, GetClientRect, GetCursorPos, GetWindowRect, IsWindowVisible,
        SetForegroundWindow, SetWindowPos, ShowWindow, HTBOTTOM, HTBOTTOMLEFT, HTBOTTOMRIGHT,
        HTCLIENT, HTLEFT, HTRIGHT, HTTOP, HTTOPLEFT, HTTOPRIGHT, HWND_TOPMOST, MA_NOACTIVATE,
        MINMAXINFO, SWP_NOACTIVATE, SW_HIDE, SW_SHOW, WM_APPCOMMAND, WM_CLOSE, WM_ERASEBKGND,
        WM_EXITSIZEMOVE, WM_GETMINMAXINFO, WM_KEYDOWN, WM_LBUTTONDBLCLK, WM_LBUTTONUP,
        WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_NCCALCSIZE, WM_NCHITTEST,
        WM_WINDOWPOSCHANGED, WM_XBUTTONUP,
    };

    match msg {
        WM_NCCALCSIZE => {
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) && wparam.0 != 0 {
                LRESULT(0)
            } else {
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
        }
        WM_GETMINMAXINFO => {
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) && lparam.0 != 0 {
                let scale = dpi_scale_for_hwnd(hwnd);
                let mmi = &mut *(lparam.0 as *mut MINMAXINFO);
                mmi.ptMinTrackSize = POINT {
                    x: (320.0 * scale).round() as i32,
                    y: (180.0 * scale).round() as i32,
                };
                mmi.ptMaxTrackSize = POINT {
                    x: (960.0 * scale).round() as i32,
                    y: (540.0 * scale).round() as i32,
                };
                LRESULT(0)
            } else {
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
        }
        WM_NCHITTEST => {
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) {
                let mut rc = RECT::default();
                if GetWindowRect(hwnd, &mut rc).is_ok() {
                    let x = (lparam.0 & 0xFFFF) as i16 as i32;
                    let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
                    let scale = dpi_scale_for_hwnd(hwnd);
                    let b = (8.0 * scale).round().max(6.0) as i32;
                    let left = x < rc.left + b;
                    let right = x >= rc.right - b;
                    let top = y < rc.top + b;
                    let bottom = y >= rc.bottom - b;
                    let hit = match (left, right, top, bottom) {
                        (true, _, true, _) => HTTOPLEFT,
                        (_, true, true, _) => HTTOPRIGHT,
                        (true, _, _, true) => HTBOTTOMLEFT,
                        (_, true, _, true) => HTBOTTOMRIGHT,
                        (true, _, _, _) => HTLEFT,
                        (_, true, _, _) => HTRIGHT,
                        (_, _, true, _) => HTTOP,
                        (_, _, _, true) => HTBOTTOM,
                        _ => HTCLIENT,
                    };
                    return LRESULT(hit as isize);
                }
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_WINDOWPOSCHANGED => {
            let res = DefWindowProcW(hwnd, msg, wparam, lparam);
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) {
                let hud_raw = MPV_PIP_HUD_HWND_GLOBAL.load(Ordering::Relaxed);
                if hud_raw != 0 {
                    let hud_h = HWND(hud_raw as *mut c_void);
                    if IsWindowVisible(hud_h).as_bool() {
                        let mut rc = RECT::default();
                        if GetWindowRect(hwnd, &mut rc).is_ok() {
                            let w = (rc.right - rc.left).max(1);
                            let h = (rc.bottom - rc.top).max(1);
                            let _ = SetWindowPos(
                                hud_h,
                                Some(HWND_TOPMOST),
                                rc.left,
                                rc.top,
                                w,
                                h,
                                SWP_NOACTIVATE,
                            );
                        }
                    }
                }
            }
            res
        }
        WM_EXITSIZEMOVE => {
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) {
                let mut rc = RECT::default();
                let mut pt = POINT::default();
                if GetWindowRect(hwnd, &mut rc).is_ok() && GetCursorPos(&mut pt).is_ok() {
                    let inside =
                        pt.x >= rc.left && pt.x < rc.right && pt.y >= rc.top && pt.y < rc.bottom;
                    if !inside {
                        if let Some(app) = MPV_EVENT_APP.get() {
                            let _ = app.emit("mpv:pip-leave", ());
                        }
                    }
                }
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_MOUSEACTIVATE => {
            if MPV_PIP_ACTIVE.load(Ordering::Relaxed) {
                DefWindowProcW(hwnd, msg, wparam, lparam)
            } else {
                LRESULT(MA_NOACTIVATE as isize)
            }
        }
        WM_CLOSE => {
            if MPV_PIP_ACTIVE.swap(false, Ordering::SeqCst) {
                let pip_hud = MPV_PIP_HUD_HWND_GLOBAL.load(Ordering::Relaxed);
                if pip_hud != 0 {
                    let _ = ShowWindow(HWND(pip_hud as *mut c_void), SW_HIDE);
                }
                let owner = MPV_OWNER_HWND_GLOBAL.load(Ordering::SeqCst);
                if owner != 0 {
                    let owner_h = HWND(owner as *mut c_void);
                    let _ = ShowWindow(owner_h, SW_SHOW);
                    let _ = SetForegroundWindow(owner_h);
                }
                if let Some(app) = MPV_EVENT_APP.get() {
                    if let Some(main_win) = app.get_webview_window("main") {
                        let _ = main_win.set_skip_taskbar(false);
                    }
                    let _ = app.emit("mpv:pip-closed", ());
                }
            }
            LRESULT(0)
        }
        WM_ERASEBKGND => {
            let mut rc = std::mem::zeroed();
            if GetClientRect(hwnd, &mut rc).is_ok() {
                let brush = HBRUSH(GetStockObject(BLACK_BRUSH).0);
                let _ = FillRect(
                    windows::Win32::Graphics::Gdi::HDC(wparam.0 as *mut c_void),
                    &rc,
                    brush,
                );
            }
            LRESULT(1)
        }
        WM_APPCOMMAND => {
            let cmd = ((lparam.0 as usize >> 16) & 0x0FFF) as u32;
            let media_act = match cmd {
                14 => Some("toggle"),    // APPCOMMAND_MEDIA_PLAY_PAUSE
                46 => Some("play"),      // APPCOMMAND_MEDIA_PLAY
                47 => Some("pause"),     // APPCOMMAND_MEDIA_PAUSE
                13 => Some("stop"),      // APPCOMMAND_MEDIA_STOP
                11 => Some("next"),      // APPCOMMAND_MEDIA_NEXTTRACK
                12 => Some("prev"),      // APPCOMMAND_MEDIA_PREVIOUSTRACK
                49 => Some("seek-fwd"),  // APPCOMMAND_MEDIA_FAST_FORWARD
                50 => Some("seek-back"), // APPCOMMAND_MEDIA_REWIND
                _ => None,
            };
            if let Some(act) = media_act {
                if let Some(app) = MPV_EVENT_APP.get() {
                    let _ = app.emit("mpv:media-key", act);
                }
                return LRESULT(1);
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_KEYDOWN => {
            let vk = wparam.0 as u32;
            if let Some(media_act) = match vk {
                0xB3 => Some("toggle"), // VK_MEDIA_PLAY_PAUSE
                0xB2 => Some("stop"),   // VK_MEDIA_STOP
                0xB0 => Some("next"),   // VK_MEDIA_NEXT_TRACK
                0xB1 => Some("prev"),   // VK_MEDIA_PREV_TRACK
                _ => None,
            } {
                if let Some(app) = MPV_EVENT_APP.get() {
                    let _ = app.emit("mpv:media-key", media_act);
                }
                return LRESULT(0);
            }
            let action = match vk {
                0x1B => Some("escape"),              // VK_ESCAPE
                0x20 | 0x4B => Some("toggle-pause"), // VK_SPACE | 'K'
                0x46 => Some("toggle-fs"),           // 'F'
                0x25 | 0x4A => Some("seek-back"),    // VK_LEFT | 'J'
                0x27 | 0x4C => Some("seek-fwd"),     // VK_RIGHT | 'L'
                0x26 => Some("vol-up"),              // VK_UP
                0x28 => Some("vol-down"),            // VK_DOWN
                0x4D => Some("mute"),                // 'M'
                0x53 => Some("skip"),                // 'S'
                0x43 => Some("toggle-subs"),         // 'C'
                0x4E => Some("next-ep"),             // 'N'
                0x50 => Some("prev-ep"),             // 'P'
                0xDB => Some("speed-down"),          // '['
                0xDD => Some("speed-up"),            // ']'
                0x30 => Some("seek-pct-0"),
                0x31 => Some("seek-pct-1"),
                0x32 => Some("seek-pct-2"),
                0x33 => Some("seek-pct-3"),
                0x34 => Some("seek-pct-4"),
                0x35 => Some("seek-pct-5"),
                0x36 => Some("seek-pct-6"),
                0x37 => Some("seek-pct-7"),
                0x38 => Some("seek-pct-8"),
                0x39 => Some("seek-pct-9"),
                _ => None,
            };
            if let Some(act) = action {
                if let Some(app) = MPV_EVENT_APP.get() {
                    let _ = app.emit("mpv:video-key", act);
                }
                return LRESULT(0);
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_XBUTTONUP => {
            let xbtn = ((wparam.0 >> 16) & 0xFFFF) as u16;
            if xbtn == 1 {
                if let Some(app) = MPV_EVENT_APP.get() {
                    let _ = app.emit("mpv:video-key", "escape");
                }
                return LRESULT(1);
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        WM_LBUTTONUP => {
            if !MPV_PIP_ACTIVE.load(Ordering::Relaxed) {
                let owner = MPV_OWNER_HWND_GLOBAL.load(Ordering::SeqCst);
                if owner != 0 {
                    let _ = SetForegroundWindow(HWND(owner as *mut c_void));
                }
            }
            if let Some(app) = MPV_EVENT_APP.get() {
                let _ = app.emit("mpv:video-click", ());
            }
            LRESULT(0)
        }
        WM_LBUTTONDBLCLK => {
            if let Some(app) = MPV_EVENT_APP.get() {
                let _ = app.emit("mpv:video-dblclick", ());
            }
            LRESULT(0)
        }
        WM_MOUSEWHEEL => {
            let delta = ((wparam.0 >> 16) as i16) as i32;
            let step = if delta > 0 { 5 } else { -5 };
            if let Some(app) = MPV_EVENT_APP.get() {
                let _ = app.emit("mpv:video-wheel", step);
            }
            LRESULT(0)
        }
        WM_MOUSEMOVE => {
            let now_ms = monotonic_ms();
            let is_pip = MPV_PIP_ACTIVE.load(Ordering::Relaxed);
            let min_gap = if is_pip { 120 } else { 200 };
            let prev = MPV_LAST_MOUSEMOVE_MS.load(Ordering::Relaxed);
            if now_ms.saturating_sub(prev) >= min_gap {
                MPV_LAST_MOUSEMOVE_MS.store(now_ms, Ordering::Relaxed);
                if let Some(app) = MPV_EVENT_APP.get() {
                    if is_pip {
                        let _ = app.emit("mpv:pip-hover", ());
                    } else {
                        let _ = app.emit("mpv:video-mousemove", ());
                    }
                }
            }
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

#[cfg(target_os = "windows")]
fn create_child_host_hwnd(owner_raw: isize) -> Result<isize, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{HINSTANCE, HWND, POINT};
    use windows::Win32::Graphics::Gdi::{ClientToScreen, GetStockObject, BLACK_BRUSH, HBRUSH};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, RegisterClassW, CS_DBLCLKS, CS_HREDRAW, CS_VREDRAW, WNDCLASSW,
        WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
    };

    register_main_thread();
    unsafe {
        let hmodule = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW failed: {e}"))?;
        let hinstance = HINSTANCE(hmodule.0);
        let class_name: Vec<u16> = "NanamiMpvVideoHost\0".encode_utf16().collect();
        let wc = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS,
            lpfnWndProc: Some(mpv_child_wndproc),
            hInstance: hinstance,
            hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
            lpszClassName: PCWSTR::from_raw(class_name.as_ptr()),
            ..Default::default()
        };
        let _ = RegisterClassW(&wc);

        let owner = HWND(owner_raw as *mut c_void);
        let mut init_pt = POINT { x: 0, y: 0 };
        let _ = ClientToScreen(owner, &mut init_pt);

        // Owned top-level WS_POPUP (NOT WS_CHILD) so DWM composites libmpv's GPU swapchain
        // ABOVE WebView2's DirectComposition visual tree while staying strictly owned by main_hwnd.
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR::from_raw(class_name.as_ptr()),
            PCWSTR::null(),
            WS_POPUP | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
            init_pt.x,
            init_pt.y,
            640,
            360,
            Some(owner),
            None,
            Some(hinstance),
            None,
        )
        .map_err(|e| format!("CreateWindowExW failed: {e}"))?;

        let raw = hwnd.0 as isize;
        MPV_CHILD_HWND_GLOBAL.store(raw, Ordering::SeqCst);
        MPV_OWNER_HWND_GLOBAL.store(owner_raw, Ordering::SeqCst);
        Ok(raw)
    }
}

#[cfg(not(target_os = "windows"))]
fn create_child_host_hwnd(_parent_raw: isize) -> Result<isize, String> {
    Err("Native embedded libmpv child HWND is only implemented for Windows.".into())
}

fn find_libmpv_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        paths.push(res_dir.join("lib").join("libmpv-2.dll"));
        paths.push(res_dir.join("libmpv-2.dll"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join("lib").join("libmpv-2.dll"));
            paths.push(dir.join("libmpv-2.dll"));
        }
    }
    paths.push(PathBuf::from("libmpv-2.dll"));
    paths
}

fn load_mpv_symbols(app: &AppHandle) -> Result<Arc<MpvSymbols>, String> {
    let candidates = find_libmpv_candidates(app);
    let mut last_err = String::from("libmpv-2.dll not found");
    for path in candidates {
        match unsafe { Library::new(&path) } {
            Ok(lib) => unsafe {
                let create: Symbol<MpvCreateFn> = lib.get(b"mpv_create\0").map_err(|e| e.to_string())?;
                let initialize: Symbol<MpvInitializeFn> = lib.get(b"mpv_initialize\0").map_err(|e| e.to_string())?;
                let set_option: Symbol<MpvSetOptionFn> = lib.get(b"mpv_set_option\0").map_err(|e| e.to_string())?;
                let set_option_string: Symbol<MpvSetOptionStringFn> = lib.get(b"mpv_set_option_string\0").map_err(|e| e.to_string())?;
                let command: Symbol<MpvCommandFn> = lib.get(b"mpv_command\0").map_err(|e| e.to_string())?;
                let set_property_string: Symbol<MpvSetPropertyStringFn> = lib.get(b"mpv_set_property_string\0").map_err(|e| e.to_string())?;
                let get_property_string: Symbol<MpvGetPropertyStringFn> = lib.get(b"mpv_get_property_string\0").map_err(|e| e.to_string())?;
                let wait_event: Symbol<MpvWaitEventFn> = lib.get(b"mpv_wait_event\0").map_err(|e| e.to_string())?;
                let free: Symbol<MpvFreeFn> = lib.get(b"mpv_free\0").map_err(|e| e.to_string())?;
                let terminate_destroy: Symbol<MpvTerminateDestroyFn> = lib.get(b"mpv_terminate_destroy\0").map_err(|e| e.to_string())?;

                let syms = MpvSymbols {
                    create: *create,
                    initialize: *initialize,
                    set_option: *set_option,
                    set_option_string: *set_option_string,
                    command: *command,
                    set_property_string: *set_property_string,
                    get_property_string: *get_property_string,
                    wait_event: *wait_event,
                    free: *free,
                    terminate_destroy: *terminate_destroy,
                    _lib: lib,
                };
                return Ok(Arc::new(syms));
            },
            Err(e) => {
                last_err = format!("{}: {e}", path.display());
            }
        }
    }
    Err(format!("Could not load libmpv-2.dll ({last_err})"))
}

pub struct NativeMpvPlayer {
    runtime: Arc<Mutex<Option<MpvRuntime>>>,
    polling: Arc<AtomicBool>,
    init_error: Arc<Mutex<Option<String>>>,
    last_rect: Arc<Mutex<Option<MpvRect>>>,
    pip_mode: Arc<AtomicBool>,
    was_fullscreen_before_pip: Arc<AtomicBool>,
    clip_cancel: Arc<AtomicBool>,
    clip_busy: Arc<AtomicBool>,
}

impl Default for NativeMpvPlayer {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeMpvPlayer {
    pub fn new() -> Self {
        Self {
            runtime: Arc::new(Mutex::new(None)),
            polling: Arc::new(AtomicBool::new(false)),
            init_error: Arc::new(Mutex::new(None)),
            last_rect: Arc::new(Mutex::new(None)),
            pip_mode: Arc::new(AtomicBool::new(false)),
            was_fullscreen_before_pip: Arc::new(AtomicBool::new(true)),
            clip_cancel: Arc::new(AtomicBool::new(false)),
            clip_busy: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn is_pip_active(&self) -> bool {
        self.pip_mode.load(Ordering::SeqCst)
    }

    pub fn remember_pre_pip_fullscreen(&self, was_fs: bool) {
        self.was_fullscreen_before_pip.store(was_fs, Ordering::SeqCst);
    }

    pub fn pre_pip_fullscreen(&self) -> bool {
        self.was_fullscreen_before_pip.load(Ordering::SeqCst)
    }

    pub fn set_fullscreen_video_flag(&self, fs: bool) {
        MPV_FULLSCREEN_VIDEO.store(fs, Ordering::SeqCst);
    }

    pub fn ensure_initialized(&self, app: &AppHandle, window: &WebviewWindow) -> Result<(), String> {
        {
            let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
            if guard.is_some() {
                return Ok(());
            }
        }
        let _ = MPV_EVENT_APP.set(app.clone());

        let syms = match load_mpv_symbols(app) {
            Ok(s) => s,
            Err(e) => {
                if let Ok(mut err_guard) = self.init_error.lock() {
                    *err_guard = Some(e.clone());
                }
                return Err(e);
            }
        };

        #[cfg(target_os = "windows")]
        let parent_raw = window
            .hwnd()
            .map_err(|e| format!("Could not get main window HWND: {e}"))?
            .0 as isize;
        #[cfg(not(target_os = "windows"))]
        let parent_raw: isize = 0;

        #[cfg(target_os = "windows")]
        let child_hwnd = if is_on_main_thread() {
            create_child_host_hwnd(parent_raw)?
        } else {
            let (tx, rx) = std::sync::mpsc::channel::<Result<isize, String>>();
            app.run_on_main_thread(move || {
                let _ = tx.send(create_child_host_hwnd(parent_raw));
            })
            .map_err(|e| format!("Failed to dispatch HWND creation: {e}"))?;
            rx.recv_timeout(Duration::from_secs(5))
                .map_err(|_| "Timed out creating native video host window.".to_string())??
        };
        #[cfg(not(target_os = "windows"))]
        let child_hwnd = create_child_host_hwnd(parent_raw)?;

        let handle = unsafe { (syms.create)() };
        if handle.is_null() {
            return Err("mpv_create returned null.".into());
        }

        let rt = MpvRuntime {
            syms: syms.clone(),
            handle,
            child_hwnd,
            owner_hwnd: parent_raw,
            has_media: false,
            current_media_url: None,
            external_sub_url: None,
            last_error: None,
        };

        let wid_val = child_hwnd as i64;
        if let Ok(k) = CString::new("wid") {
            unsafe {
                (rt.syms.set_option)(
                    rt.handle,
                    k.as_ptr(),
                    MPV_FORMAT_INT64,
                    &wid_val as *const i64 as *const c_void,
                );
            }
        }
        rt.set_opt_str("vo", "gpu");
        rt.set_opt_str("gpu-api", "auto");
        rt.set_opt_str("hwdec", "auto-safe");
        rt.set_opt_str("keep-open", "yes");
        rt.set_opt_str("idle", "yes");
        rt.set_opt_str("osc", "no");
        rt.set_opt_str("osd-level", "0");
        rt.set_opt_str("input-default-bindings", "no");
        rt.set_opt_str("input-vo-keyboard", "no");
        rt.set_opt_str("sub-auto", "fuzzy");
        rt.set_opt_str("slang", "en,eng,english");
        rt.set_opt_str("alang", "en,eng,english,ja,jpn");
        rt.set_opt_str("cache", "yes");
        rt.set_opt_str("demuxer-max-bytes", "150MiB");
        rt.set_opt_str("demuxer-max-back-bytes", "50MiB");
        rt.set_opt_str("demuxer-readahead-secs", "30");
        rt.set_opt_str(
            "stream-lavf-o",
            "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
        );
        rt.set_opt_str("force-seekable", "yes");
        rt.set_opt_str("sub-back-color", "#BE000000");
        rt.set_opt_str("sub-border-size", "2");
        rt.set_opt_str("sub-shadow-offset", "1");
        rt.set_opt_str("volume", "100");

        let init_code = unsafe { (rt.syms.initialize)(rt.handle) };
        if init_code < 0 {
            return Err(format!("mpv_initialize failed with error code {init_code}"));
        }

        {
            let mut guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
            *guard = Some(rt);
        }
        if let Ok(mut err_guard) = self.init_error.lock() {
            *err_guard = None;
        }

        self.start_poller(app.clone());
        Ok(())
    }

    fn start_poller(&self, app: AppHandle) {
        if self.polling.swap(true, Ordering::SeqCst) {
            return;
        }
        let runtime = self.runtime.clone();
        let polling = self.polling.clone();
        std::thread::spawn(move || {
            while polling.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(250));
                let snap = {
                    let mut guard = match runtime.lock() {
                        Ok(g) => g,
                        Err(_) => continue,
                    };
                    let Some(rt) = guard.as_mut() else {
                        continue;
                    };
                    rt.drain_events();
                    if !rt.has_media {
                        continue;
                    }
                    read_snapshot_locked(rt)
                };
                let _ = app.emit("mpv:state", snap);
            }
        });
    }

    pub fn shutdown_poller(&self) {
        self.polling.store(false, Ordering::SeqCst);
    }

    fn apply_popup_rect(&self, app: &AppHandle, hwnd_raw: isize, owner_raw: isize, rect: MpvRect) {
        if hwnd_raw == 0 || owner_raw == 0 || self.pip_mode.load(Ordering::SeqCst) {
            return;
        }
        #[cfg(target_os = "windows")]
        {
            let task = move || unsafe {
                use windows::Win32::Foundation::{HWND, POINT, RECT};
                use windows::Win32::Graphics::Gdi::ClientToScreen;
                use windows::Win32::UI::WindowsAndMessaging::{
                    BeginDeferWindowPos, DeferWindowPos, EndDeferWindowPos, GetClientRect,
                    GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
                    SetWindowLongPtrW, SetWindowPos, ShowWindow, GWLP_HWNDPARENT, HWND_NOTOPMOST,
                    HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE,
                };
                if MPV_PIP_ACTIVE.load(Ordering::SeqCst) {
                    return;
                }
                let owner = HWND(owner_raw as *mut c_void);
                let popup = HWND(hwnd_raw as *mut c_void);
                let hud_raw = MPV_HUD_HWND_GLOBAL.load(Ordering::Relaxed);
                let owner_ok = IsWindowVisible(owner).as_bool() && !IsIconic(owner).as_bool();
                if owner_ok && rect.visible && rect.width > 0 && rect.height > 0 {
                    let mut pt = POINT {
                        x: rect.x,
                        y: rect.y,
                    };
                    let _ = ClientToScreen(owner, &mut pt);
                    let fg = GetForegroundWindow();
                    let mut fg_pid: u32 = 0;
                    if !fg.0.is_null() {
                        let _ = GetWindowThreadProcessId(fg, Some(&mut fg_pid));
                    }
                    let app_has_focus = fg_pid == std::process::id();
                    let is_fs = MPV_FULLSCREEN_VIDEO.load(Ordering::Relaxed);
                    // Only promote to HWND_TOPMOST while focused in fullscreen video;
                    // in theater/miniplayer, stay HWND_NOTOPMOST owned by main so Start Menu & OAuth popups aren't hijacked!
                    let z_after = if app_has_focus && is_fs {
                        HWND_TOPMOST
                    } else {
                        HWND_NOTOPMOST
                    };

                    let hud_visible = hud_raw != 0
                        && IsWindowVisible(HWND(hud_raw as *mut c_void)).as_bool();
                    if hud_visible {
                        let hud_h = HWND(hud_raw as *mut c_void);
                        let _ = SetWindowLongPtrW(hud_h, GWLP_HWNDPARENT, hwnd_raw);
                        let mut main_rc = RECT::default();
                        let _ = GetClientRect(owner, &mut main_rc);
                        let mut main_pt = POINT { x: 0, y: 0 };
                        let _ = ClientToScreen(owner, &mut main_pt);
                        let main_w = (main_rc.right - main_rc.left).max(1);
                        let main_h_px = (main_rc.bottom - main_rc.top).max(1);
                        if let Ok(hdwp) = BeginDeferWindowPos(2) {
                            let hdwp = DeferWindowPos(
                                hdwp,
                                popup,
                                Some(z_after),
                                pt.x,
                                pt.y,
                                rect.width,
                                rect.height,
                                SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            )
                            .unwrap_or(hdwp);
                            let hdwp = DeferWindowPos(
                                hdwp,
                                hud_h,
                                Some(z_after),
                                main_pt.x,
                                main_pt.y,
                                main_w,
                                main_h_px,
                                SWP_NOACTIVATE,
                            )
                            .unwrap_or(hdwp);
                            let _ = EndDeferWindowPos(hdwp);
                        } else {
                            let _ = SetWindowPos(
                                popup,
                                Some(z_after),
                                pt.x,
                                pt.y,
                                rect.width,
                                rect.height,
                                SWP_NOACTIVATE | SWP_SHOWWINDOW,
                            );
                            let _ = SetWindowPos(
                                hud_h,
                                Some(z_after),
                                main_pt.x,
                                main_pt.y,
                                main_w,
                                main_h_px,
                                SWP_NOACTIVATE,
                            );
                        }
                    } else {
                        let _ = SetWindowPos(
                            popup,
                            Some(z_after),
                            pt.x,
                            pt.y,
                            rect.width,
                            rect.height,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        );
                    }
                } else {
                    let _ = SetWindowPos(
                        popup,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                    let _ = ShowWindow(popup, SW_HIDE);
                }
            };
            if is_on_main_thread() {
                task();
            } else {
                let _ = app.run_on_main_thread(task);
            }
        }
    }

    pub fn set_pip(
        &self,
        app: &AppHandle,
        enabled: bool,
        title: Option<String>,
    ) -> Result<bool, String> {
        let (hwnd_raw, owner_raw) = {
            let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
            guard
                .as_ref()
                .map(|r| (r.child_hwnd, r.owner_hwnd))
                .unwrap_or((0, 0))
        };
        if hwnd_raw == 0 {
            if enabled {
                return Err("Video is still loading.".to_string());
            }
            self.pip_mode.store(false, Ordering::SeqCst);
            MPV_PIP_ACTIVE.store(false, Ordering::SeqCst);
            return Ok(false);
        }
        self.pip_mode.store(enabled, Ordering::SeqCst);
        MPV_PIP_ACTIVE.store(enabled, Ordering::SeqCst);
        let title_text = title.unwrap_or_else(|| "Picture-in-Picture".to_string());
        #[cfg(target_os = "windows")]
        {
            let apply_pip_win32 = move || unsafe {
                use windows::core::PCWSTR;
                use windows::Win32::Foundation::HWND;
                use windows::Win32::Graphics::Gdi::{
                    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
                };
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetSystemMetrics, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos,
                    SetWindowTextW, ShowWindow, GWL_EXSTYLE, GWL_STYLE, GWLP_HWNDPARENT,
                    HWND_NOTOPMOST, HWND_TOPMOST, SM_CXSCREEN, SM_CYSCREEN, SWP_FRAMECHANGED,
                    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW,
                    WS_CLIPCHILDREN, WS_CLIPSIBLINGS, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
                    WS_EX_TOPMOST, WS_POPUP, WS_THICKFRAME,
                };
                let popup = HWND(hwnd_raw as *mut c_void);
                let owner = HWND(owner_raw as *mut c_void);
                if enabled {
                    let wide: Vec<u16> = title_text.encode_utf16().chain(std::iter::once(0)).collect();
                    let _ = SetWindowTextW(popup, PCWSTR::from_raw(wide.as_ptr()));
                    // Detach from main window owner BEFORE main window hides so PiP stays visible!
                    let _ = SetWindowLongPtrW(popup, GWLP_HWNDPARENT, 0);
                    let pip_style = (WS_POPUP
                        | WS_THICKFRAME
                        | WS_CLIPSIBLINGS
                        | WS_CLIPCHILDREN)
                        .0 as isize;
                    let pip_ex = WS_EX_TOPMOST.0 as isize;
                    let _ = SetWindowLongPtrW(popup, GWL_STYLE, pip_style);
                    let _ = SetWindowLongPtrW(popup, GWL_EXSTYLE, pip_ex);
                    apply_dwm_corner_pref(popup, true);

                    let scale = dpi_scale_for_hwnd(if owner_raw != 0 { owner } else { popup });
                    let w = (512.0 * scale).round() as i32;
                    let h = (288.0 * scale).round() as i32;
                    let margin = (24.0 * scale).round() as i32;

                    // Place on the active monitor's rcWork (respects multi-monitor & taskbar!)
                    let mut mi = MONITORINFO {
                        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    let mon = MonitorFromWindow(
                        if owner_raw != 0 { owner } else { popup },
                        MONITOR_DEFAULTTONEAREST,
                    );
                    let (x, y) = if GetMonitorInfoW(mon, &mut mi).as_bool() {
                        let work = mi.rcWork;
                        (
                            (work.right - w - margin).max(work.left + margin),
                            (work.bottom - h - margin).max(work.top + margin),
                        )
                    } else {
                        let sw = GetSystemMetrics(SM_CXSCREEN).max(800);
                        let sh = GetSystemMetrics(SM_CYSCREEN).max(600);
                        ((sw - w - margin).max(16), (sh - h - margin * 2).max(16))
                    };
                    let _ = SetWindowPos(
                        popup,
                        Some(HWND_TOPMOST),
                        x,
                        y,
                        w,
                        h,
                        SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                    );
                    let _ = ShowWindow(popup, SW_SHOW);
                    let _ = SetForegroundWindow(popup);
                } else {
                    let pip_hud = MPV_PIP_HUD_HWND_GLOBAL.load(Ordering::Relaxed);
                    if pip_hud != 0 {
                        let _ = ShowWindow(HWND(pip_hud as *mut c_void), SW_HIDE);
                    }
                    apply_dwm_corner_pref(popup, false);
                    let _ = SetWindowLongPtrW(popup, GWLP_HWNDPARENT, owner_raw);
                    let dock_style = (WS_POPUP | WS_CLIPSIBLINGS | WS_CLIPCHILDREN).0 as isize;
                    let dock_ex = (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE).0 as isize;
                    let _ = SetWindowLongPtrW(popup, GWL_STYLE, dock_style);
                    let _ = SetWindowLongPtrW(popup, GWL_EXSTYLE, dock_ex);
                    let _ = SetWindowPos(
                        popup,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                    );
                }
            };
            if is_on_main_thread() {
                apply_pip_win32();
            } else {
                let (tx, rx) = std::sync::mpsc::channel::<()>();
                let _ = app.run_on_main_thread(move || {
                    apply_pip_win32();
                    let _ = tx.send(());
                });
                let _ = rx.recv_timeout(Duration::from_secs(2));
            }
        }
        if !enabled {
            self.sync_to_owner(app);
        }
        Ok(enabled)
    }

    pub fn set_rect(&self, app: &AppHandle, rect: MpvRect) -> Result<(), String> {
        if let Ok(mut lr) = self.last_rect.lock() {
            *lr = Some(rect.clone());
        }
        let (hwnd_raw, owner_raw) = {
            let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
            guard
                .as_ref()
                .map(|r| (r.child_hwnd, r.owner_hwnd))
                .unwrap_or((0, 0))
        };
        self.apply_popup_rect(app, hwnd_raw, owner_raw, rect);
        Ok(())
    }

    pub fn sync_to_owner(&self, app: &AppHandle) {
        let Some(rect) = self.last_rect.lock().ok().and_then(|lr| lr.clone()) else {
            return;
        };
        let (hwnd_raw, owner_raw) = match self.runtime.lock() {
            Ok(guard) => guard
                .as_ref()
                .map(|r| (r.child_hwnd, r.owner_hwnd))
                .unwrap_or((0, 0)),
            Err(_) => return,
        };
        self.apply_popup_rect(app, hwnd_raw, owner_raw, rect);
    }

    pub fn load_media(
        &self,
        app: &AppHandle,
        window: &WebviewWindow,
        url_or_path: &str,
        start_seconds: f64,
    ) -> Result<(), String> {
        self.ensure_initialized(app, window)?;
        let mut guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_mut().ok_or("MPV not initialized")?;
        rt.last_error = None;
        if start_seconds > 3.0 {
            let _ = rt.set_prop_str("start", &format!("{start_seconds:.1}"));
        } else {
            let _ = rt.set_prop_str("start", "0");
        }
        rt.run_command(&["loadfile", url_or_path, "replace"])?;
        let _ = rt.set_prop_str("pause", "no");
        rt.has_media = true;
        rt.current_media_url = Some(url_or_path.to_string());
        rt.external_sub_url = None;
        Ok(())
    }

    pub fn stop(&self, app: &AppHandle) -> Result<(), String> {
        MPV_FULLSCREEN_VIDEO.store(false, Ordering::SeqCst);
        if self.pip_mode.load(Ordering::SeqCst) {
            let restore_fs = self.pre_pip_fullscreen();
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_skip_taskbar(false);
                let _ = main_win.show();
                if restore_fs {
                    let _ = main_win.set_fullscreen(true);
                }
                let _ = main_win.set_focus();
            }
            let _ = self.set_pip(app, false, None);
        }
        let mut guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        if let Some(rt) = guard.as_mut() {
            let _ = rt.run_command(&["stop"]);
            rt.has_media = false;
            rt.current_media_url = None;
            rt.external_sub_url = None;
            rt.last_error = None;
        }
        drop(guard);
        let _ = self.set_rect(
            app,
            MpvRect {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                visible: false,
            },
        );
        crate::smtc::clear(app);
        Ok(())
    }

    pub fn set_pause(&self, paused: bool) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        rt.set_prop_str("pause", if paused { "yes" } else { "no" })
    }

    pub fn toggle_pause(&self) -> Result<bool, String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        let currently_paused = rt.get_prop_str("pause").as_deref() == Some("yes");
        let next = !currently_paused;
        rt.set_prop_str("pause", if next { "yes" } else { "no" })?;
        Ok(next)
    }

    pub fn seek_absolute(&self, seconds: f64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        let clamped = seconds.max(0.0);
        rt.run_command(&["seek", &format!("{clamped:.2}"), "absolute"])
    }

    pub fn seek_relative(&self, delta_seconds: f64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        rt.run_command(&["seek", &format!("{delta_seconds:.2}"), "relative"])
    }

    pub fn set_volume(&self, volume: f64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        rt.set_prop_str("volume", &format!("{:.0}", volume.clamp(0.0, 150.0)))
    }

    pub fn set_mute(&self, muted: bool) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        rt.set_prop_str("mute", if muted { "yes" } else { "no" })
    }

    pub fn set_speed(&self, speed: f64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        rt.set_prop_str("speed", &format!("{:.2}", speed.clamp(0.25, 4.0)))
    }

    pub fn set_audio_track(&self, id: i64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        if id <= 0 {
            rt.set_prop_str("aid", "no")
        } else {
            rt.set_prop_str("aid", &id.to_string())
        }
    }

    pub fn set_sub_track(&self, id: i64) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        if id <= 0 {
            rt.set_prop_str("sid", "no")
        } else {
            rt.set_prop_str("sid", &id.to_string())
        }
    }

    pub fn add_external_sub(&self, url: &str) -> Result<(), String> {
        let mut guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_mut().ok_or("MPV not initialized")?;
        rt.run_command(&["sub-add", url, "select"])?;
        rt.external_sub_url = Some(url.to_string());
        Ok(())
    }

    pub fn child_hwnd(&self) -> isize {
        self.runtime
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|r| r.child_hwnd))
            .unwrap_or(0)
    }

    pub fn position_fs_hud(
        &self,
        app: &AppHandle,
        main_window: &WebviewWindow,
        hud_window: &WebviewWindow,
        visible: bool,
    ) {
        let video_hwnd = self.child_hwnd();
        #[cfg(target_os = "windows")]
        {
            let Ok(main_raw) = main_window.hwnd().map(|h| h.0 as isize) else {
                return;
            };
            let Ok(hud_raw) = hud_window.hwnd().map(|h| h.0 as isize) else {
                return;
            };
            let task = move || unsafe {
                use windows::Win32::Foundation::{HWND, POINT, RECT};
                use windows::Win32::Graphics::Gdi::ClientToScreen;
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetClientRect, GetForegroundWindow, GetWindowThreadProcessId, IsWindowVisible,
                    SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow,
                    GWLP_HWNDPARENT, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
                    SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNA,
                };
                MPV_HUD_HWND_GLOBAL.store(hud_raw, Ordering::Relaxed);
                let main_h = HWND(main_raw as *mut c_void);
                let hud_h = HWND(hud_raw as *mut c_void);
                let video_visible =
                    video_hwnd != 0 && IsWindowVisible(HWND(video_hwnd as *mut c_void)).as_bool();
                let owner_raw = if video_visible { video_hwnd } else { main_raw };
                let _ = SetWindowLongPtrW(hud_h, GWLP_HWNDPARENT, owner_raw);
                let fg = GetForegroundWindow();
                let mut fg_pid: u32 = 0;
                if !fg.0.is_null() {
                    let _ = GetWindowThreadProcessId(fg, Some(&mut fg_pid));
                }
                let app_has_focus = fg_pid == std::process::id();
                if visible {
                    let mut rc = RECT::default();
                    let _ = GetClientRect(main_h, &mut rc);
                    let mut pt = POINT { x: 0, y: 0 };
                    let _ = ClientToScreen(main_h, &mut pt);
                    let w = (rc.right - rc.left).max(1);
                    let h = (rc.bottom - rc.top).max(1);
                    let z_after = if app_has_focus {
                        HWND_TOPMOST
                    } else {
                        HWND_NOTOPMOST
                    };
                    let _ = SetWindowPos(
                        hud_h,
                        Some(z_after),
                        pt.x,
                        pt.y,
                        w,
                        h,
                        SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    );
                    let _ = ShowWindow(hud_h, SW_SHOWNA);
                } else {
                    let _ = SetWindowPos(
                        hud_h,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                    let _ = ShowWindow(hud_h, SW_HIDE);
                    if app_has_focus {
                        let _ = SetForegroundWindow(main_h);
                    }
                }
            };
            if is_on_main_thread() {
                task();
            } else {
                let _ = app.run_on_main_thread(task);
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app, main_window, hud_window, video_hwnd, visible);
        }
    }

    pub fn position_pip_hud(
        &self,
        app: &AppHandle,
        hud_window: &WebviewWindow,
        visible: bool,
    ) {
        let video_hwnd = self.child_hwnd();
        #[cfg(target_os = "windows")]
        {
            let Ok(hud_raw) = hud_window.hwnd().map(|h| h.0 as isize) else {
                return;
            };
            let task = move || unsafe {
                use windows::Win32::Foundation::{HWND, RECT};
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetWindowRect, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWLP_HWNDPARENT,
                    HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
                    SWP_SHOWWINDOW, SW_HIDE, SW_SHOWNA,
                };
                MPV_PIP_HUD_HWND_GLOBAL.store(hud_raw, Ordering::Relaxed);
                let hud_h = HWND(hud_raw as *mut c_void);
                if visible && video_hwnd != 0 && MPV_PIP_ACTIVE.load(Ordering::SeqCst) {
                    let vid_h = HWND(video_hwnd as *mut c_void);
                    let _ = SetWindowLongPtrW(hud_h, GWLP_HWNDPARENT, video_hwnd);
                    apply_dwm_corner_pref(hud_h, true);
                    let mut rc = RECT::default();
                    if GetWindowRect(vid_h, &mut rc).is_ok() {
                        let w = (rc.right - rc.left).max(1);
                        let h = (rc.bottom - rc.top).max(1);
                        let _ = SetWindowPos(
                            hud_h,
                            Some(HWND_TOPMOST),
                            rc.left,
                            rc.top,
                            w,
                            h,
                            SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        );
                        let _ = ShowWindow(hud_h, SW_SHOWNA);
                    }
                } else {
                    let _ = SetWindowPos(
                        hud_h,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                    let _ = ShowWindow(hud_h, SW_HIDE);
                }
            };
            if is_on_main_thread() {
                task();
            } else {
                let _ = app.run_on_main_thread(task);
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app, hud_window, video_hwnd, visible);
        }
    }

    pub fn pip_start_hit(&self, app: &AppHandle, ht_code: usize) {
        let video_hwnd = self.child_hwnd();
        if video_hwnd == 0 || !self.pip_mode.load(Ordering::SeqCst) {
            return;
        }
        #[cfg(target_os = "windows")]
        {
            let _ = app.run_on_main_thread(move || unsafe {
                use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
                use windows::Win32::UI::Input::KeyboardAndMouse::{
                    GetAsyncKeyState, ReleaseCapture, VK_LBUTTON,
                };
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetCursorPos, PostMessageW, SetForegroundWindow, WM_NCLBUTTONDOWN,
                };
                // Guard against stuck modal drag if user already released mouse button before dispatch!
                if GetAsyncKeyState(VK_LBUTTON.0 as i32) >= 0 {
                    return;
                }
                let popup = HWND(video_hwnd as *mut c_void);
                let _ = ReleaseCapture();
                let _ = SetForegroundWindow(popup);
                let mut pt = POINT::default();
                let _ = GetCursorPos(&mut pt);
                let lp = LPARAM(
                    (((pt.y as u16) as usize) << 16 | ((pt.x as u16) as usize)) as isize,
                );
                let _ = PostMessageW(Some(popup), WM_NCLBUTTONDOWN, WPARAM(ht_code), lp);
            });
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (app, ht_code);
        }
    }

    pub fn pip_cursor_inside(&self) -> bool {
        let video_hwnd = self.child_hwnd();
        if video_hwnd == 0 || !self.pip_mode.load(Ordering::SeqCst) {
            return false;
        }
        #[cfg(target_os = "windows")]
        unsafe {
            use windows::Win32::Foundation::{HWND, POINT, RECT};
            use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};
            let mut rc = RECT::default();
            let mut pt = POINT::default();
            if GetWindowRect(HWND(video_hwnd as *mut c_void), &mut rc).is_ok()
                && GetCursorPos(&mut pt).is_ok()
            {
                return pt.x >= rc.left && pt.x < rc.right && pt.y >= rc.top && pt.y < rc.bottom;
            }
            false
        }
        #[cfg(not(target_os = "windows"))]
        {
            false
        }
    }

    pub fn cancel_clip(&self) {
        self.clip_cancel.store(true, Ordering::SeqCst);
    }

    pub fn is_clip_exporting(&self) -> bool {
        self.clip_busy.load(Ordering::SeqCst)
    }

    pub fn export_clip(
        &self,
        app: &AppHandle,
        start_sec: f64,
        end_sec: f64,
        burn_subtitles: bool,
        output_name: String,
    ) -> Result<String, String> {
        if self.clip_busy.swap(true, Ordering::SeqCst) {
            return Err("A clip export is already in progress.".into());
        }
        struct BusyReset(Arc<AtomicBool>);
        impl Drop for BusyReset {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _busy_guard = BusyReset(self.clip_busy.clone());

        self.clip_cancel.store(false, Ordering::SeqCst);
        let (syms, media_url, active_aid, active_sid, ext_sub, ext_sub_selected, sub_scale, sub_back) = {
            let guard = self.runtime.lock().map_err(|_| "Player unavailable")?;
            let rt = guard.as_ref().ok_or("No video is currently loaded.")?;
            let url = rt
                .current_media_url
                .clone()
                .ok_or("No active video stream to clip.")?;
            let aid = rt.get_prop_str("aid");
            let sid = rt.get_prop_str("sid");
            let sub_scale = rt.get_prop_str("sub-scale");
            let sub_back = rt.get_prop_str("sub-back-color");
            let (_, sub_tracks) = parse_track_list(rt.get_prop_str("track-list").as_deref());
            let selected_ext = sub_tracks.iter().find(|t| t.selected && t.external);
            let ext_path = selected_ext
                .and_then(|t| t.external_filename.clone())
                .or_else(|| rt.external_sub_url.clone());
            (
                rt.syms.clone(),
                url,
                aid,
                sid,
                ext_path,
                selected_ext.is_some(),
                sub_scale,
                sub_back,
            )
        };

        let start = start_sec.max(0.0);
        let end = end_sec.max(start + 0.5).min(start + 7200.0);
        let clip_dur = (end - start).max(0.5);

        let base_dir = app
            .path()
            .video_dir()
            .unwrap_or_else(|_| {
                std::env::var_os("USERPROFILE")
                    .map(|u| PathBuf::from(u).join("Videos"))
                    .unwrap_or_else(std::env::temp_dir)
            })
            .join("Nanami Clips");
        std::fs::create_dir_all(&base_dir)
            .map_err(|e| format!("Could not create clips folder: {e}"))?;

        let safe_base: String = output_name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == ' ' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect::<String>()
            .trim()
            .to_string();
        let stem = if safe_base.is_empty() {
            "Nanami_Clip".to_string()
        } else {
            safe_base.chars().take(72).collect()
        };
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let out_path = base_dir.join(format!("{stem}_{stamp}.mp4"));
        let out_str = out_path.to_string_lossy().into_owned();

        let _ = app.emit(
            "mpv:clip-progress",
            serde_json::json!({ "percent": 2, "status": "Preparing clip..." }),
        );

        let handle = unsafe { (syms.create)() };
        if handle.is_null() {
            return Err("Could not initialize clip exporter.".into());
        }

        let set_opt = |k: &str, v: &str| {
            if let (Ok(ck), Ok(cv)) = (CString::new(k), CString::new(v)) {
                unsafe {
                    (syms.set_option_string)(handle, ck.as_ptr(), cv.as_ptr());
                }
            }
        };

        set_opt("o", &out_str);
        set_opt("of", "mp4");
        set_opt("ovc", "libx264");
        // Force 8-bit yuv420p so 10-bit HEVC anime clips play cleanly in Discord, browsers & phones!
        set_opt("vf", "format=yuv420p");
        set_opt("ovcopts", "preset=veryfast,crf=20");
        set_opt("oac", "aac");
        set_opt("oacopts", "b=160k");
        set_opt("start", &format!("{start:.2}"));
        set_opt("end", &format!("{end:.2}"));
        set_opt("audio-display", "no");
        set_opt("terminal", "no");
        set_opt("msg-level", "all=error");

        if let Some(aid) = active_aid.as_deref() {
            if aid == "no" || aid == "0" {
                set_opt("aid", "no");
            } else if !aid.is_empty() {
                set_opt("aid", aid);
            }
        }
        if burn_subtitles {
            if ext_sub_selected {
                if let Some(ext) = ext_sub.as_deref() {
                    set_opt("sub-auto", "no");
                    set_opt("sub-file", ext);
                    set_opt("sid", "auto");
                }
            } else if let Some(sid) = active_sid.as_deref() {
                if sid != "no" && sid != "0" && !sid.is_empty() {
                    set_opt("sid", sid);
                } else {
                    set_opt("sid", "no");
                }
            }
            if let Some(sc) = sub_scale.as_deref() {
                if !sc.is_empty() {
                    set_opt("sub-scale", sc);
                }
            }
            set_opt(
                "sub-back-color",
                sub_back.as_deref().unwrap_or("#BE000000"),
            );
            set_opt("sub-border-size", "2");
        } else {
            set_opt("sid", "no");
        }

        let init_code = unsafe { (syms.initialize)(handle) };
        if init_code < 0 {
            unsafe {
                (syms.terminate_destroy)(handle);
            }
            return Err(format!("Clip export initialization failed ({init_code})."));
        }

        let cmd_ok = (|| -> Result<(), String> {
            let c0 = CString::new("loadfile").map_err(|_| "Invalid command")?;
            let c1 = CString::new(media_url.as_str()).map_err(|_| "Invalid media path")?;
            let c2 = CString::new("replace").map_err(|_| "Invalid command")?;
            let ptrs = [c0.as_ptr(), c1.as_ptr(), c2.as_ptr(), std::ptr::null()];
            let rc = unsafe { (syms.command)(handle, ptrs.as_ptr()) };
            if rc < 0 {
                Err(format!("Could not read video for clipping ({rc})."))
            } else {
                Ok(())
            }
        })();

        if let Err(e) = cmd_ok {
            unsafe {
                (syms.terminate_destroy)(handle);
            }
            return Err(e);
        }

        let started_at = Instant::now();
        let mut last_progress_at = Instant::now();
        let max_timeout = Duration::from_secs((clip_dur * 3.0).clamp(300.0, 3600.0) as u64);
        let time_key = CString::new("time-pos").unwrap();
        let mut last_pct: i32 = 2;
        let mut cancelled = false;
        let mut timed_out = false;
        let mut end_error: Option<c_int> = None;

        loop {
            if self.clip_cancel.load(Ordering::SeqCst) {
                cancelled = true;
                break;
            }
            if started_at.elapsed() > max_timeout || last_progress_at.elapsed() > Duration::from_secs(90) {
                timed_out = true;
                break;
            }
            let ev_ptr = unsafe { (syms.wait_event)(handle, 0.25) };
            let mut finished = false;
            if !ev_ptr.is_null() {
                let ev = unsafe { &*ev_ptr };
                if ev.event_id == MPV_EVENT_END_FILE {
                    if !ev.data.is_null() {
                        let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                        if end.reason == MPV_END_FILE_REASON_ERROR {
                            end_error = Some(end.error);
                        }
                    }
                    finished = true;
                } else if ev.event_id == MPV_EVENT_SHUTDOWN {
                    finished = true;
                }
            }
            let pos_ptr = unsafe { (syms.get_property_string)(handle, time_key.as_ptr()) };
            if !pos_ptr.is_null() {
                let pos_str = unsafe { CStr::from_ptr(pos_ptr).to_string_lossy().into_owned() };
                unsafe {
                    (syms.free)(pos_ptr as *mut c_void);
                }
                if let Ok(pos) = pos_str.parse::<f64>() {
                    let pct = (((pos - start) / clip_dur) * 96.0 + 3.0).clamp(3.0, 99.0) as i32;
                    if pct > last_pct {
                        last_pct = pct;
                        last_progress_at = Instant::now();
                        let _ = app.emit(
                            "mpv:clip-progress",
                            serde_json::json!({ "percent": pct, "status": format!("Saving clip ({pct}%)...") }),
                        );
                    }
                }
            }
            if finished {
                break;
            }
        }

        unsafe {
            (syms.terminate_destroy)(handle);
        }

        if cancelled {
            let _ = std::fs::remove_file(&out_path);
            let _ = app.emit(
                "mpv:clip-progress",
                serde_json::json!({ "percent": 0, "status": "Clip export cancelled." }),
            );
            return Err("Clip export cancelled.".into());
        }
        if timed_out {
            let _ = std::fs::remove_file(&out_path);
            return Err("Clip export stalled or timed out before finishing. Try a shorter clip or wait for more buffering.".into());
        }
        if let Some(code) = end_error {
            let _ = std::fs::remove_file(&out_path);
            return Err(format!("Clip export failed while reading the stream (error {code}). Wait for more buffering or try an offline copy."));
        }

        let ok_file = std::fs::metadata(&out_path)
            .map(|m| m.len() > 1024)
            .unwrap_or(false);
        if !ok_file {
            let _ = std::fs::remove_file(&out_path);
            return Err("Clip export did not produce a valid video file. Wait for more of the video to buffer and try again.".into());
        }

        let _ = app.emit(
            "mpv:clip-progress",
            serde_json::json!({ "percent": 100, "status": "Clip saved!", "path": out_str }),
        );
        Ok(out_str)
    }

    pub fn set_sub_style(&self, scale: f64, black_fill: bool) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        let _ = rt.set_prop_str("sub-scale", &format!("{:.2}", scale.clamp(0.5, 2.5)));
        rt.set_prop_str(
            "sub-back-color",
            if black_fill { "#BE000000" } else { "#00000000" },
        )
    }

    pub fn set_video_fit(&self, mode: &str) -> Result<(), String> {
        let guard = self.runtime.lock().map_err(|_| "MPV mutex poisoned")?;
        let rt = guard.as_ref().ok_or("MPV not initialized")?;
        match mode {
            "crop" => {
                let _ = rt.set_prop_str("keepaspect", "yes");
                rt.set_prop_str("panscan", "1.0")
            }
            "stretch" => {
                let _ = rt.set_prop_str("panscan", "0.0");
                rt.set_prop_str("keepaspect", "no")
            }
            _ => {
                let _ = rt.set_prop_str("keepaspect", "yes");
                rt.set_prop_str("panscan", "0.0")
            }
        }
    }

    pub fn snapshot(&self) -> MpvStateSnapshot {
        let mut guard = match self.runtime.lock() {
            Ok(g) => g,
            Err(_) => return MpvStateSnapshot::default(),
        };
        if let Some(rt) = guard.as_mut() {
            rt.drain_events();
            read_snapshot_locked(rt)
        } else {
            let err = self.init_error.lock().ok().and_then(|e| e.clone());
            MpvStateSnapshot {
                available: err.is_none(),
                error: err,
                ..Default::default()
            }
        }
    }
}

pub struct SharedInstanceGuard {
    #[cfg(target_os = "windows")]
    handle: isize,
}

impl SharedInstanceGuard {
    pub fn acquire_or_notify(app_title: &str) -> Option<Self> {
        #[cfg(target_os = "windows")]
        unsafe {
            use windows::core::PCWSTR;
            use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
            use windows::Win32::System::Threading::CreateMutexW;
            use windows::Win32::UI::WindowsAndMessaging::{
                FindWindowW, MessageBoxW, SetForegroundWindow, ShowWindow, MB_ICONINFORMATION,
                MB_OK, MB_SETFOREGROUND, MB_TOPMOST, SW_RESTORE,
            };

            let name: Vec<u16> = "Local\\ComMaruNanamiMediaSingleInstance\0"
                .encode_utf16()
                .collect();
            // Briefly retry up to 1.5s in case an updater handoff is still releasing the old process mutex
            for attempt in 0..6 {
                let Ok(handle) = CreateMutexW(None, true, PCWSTR::from_raw(name.as_ptr())) else {
                    return Some(Self { handle: 0 });
                };
                if GetLastError() != ERROR_ALREADY_EXISTS {
                    return Some(Self {
                        handle: handle.0 as isize,
                    });
                }
                let _ = CloseHandle(handle);
                if attempt < 5 {
                    std::thread::sleep(Duration::from_millis(250));
                }
            }

            // Try focusing existing Nanami Anime or Nanami Movies window cleanly first
            for candidate in ["Nanami Anime\0", "Nanami Movies\0"] {
                let wide: Vec<u16> = candidate.encode_utf16().collect();
                if let Ok(existing) = FindWindowW(PCWSTR::null(), PCWSTR::from_raw(wide.as_ptr())) {
                    if !existing.0.is_null() {
                        let _ = ShowWindow(existing, SW_RESTORE);
                        let _ = SetForegroundWindow(existing);
                        return None;
                    }
                }
            }

            let msg: Vec<u16> = "Another instance of Nanami Anime or Nanami Movies is already running. Please close it first.\0"
                .encode_utf16()
                .collect();
            let title: Vec<u16> = format!("{app_title}\0").encode_utf16().collect();
            MessageBoxW(
                None,
                PCWSTR::from_raw(msg.as_ptr()),
                PCWSTR::from_raw(title.as_ptr()),
                MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST,
            );
            None
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = app_title;
            Some(Self {})
        }
    }
}

impl Drop for SharedInstanceGuard {
    fn drop(&mut self) {
        #[cfg(target_os = "windows")]
        if self.handle != 0 {
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(
                    windows::Win32::Foundation::HANDLE(self.handle as *mut c_void),
                );
            }
            self.handle = 0;
        }
    }
}

pub fn adjust_system_volume(delta: i32) -> Option<u32> {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{
            eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator,
        };
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        let init_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let need_uninit = init_hr.is_ok();
        let result = (|| -> windows::core::Result<u32> {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None)?;
            let cur = endpoint.GetMasterVolumeLevelScalar()?;
            let step = (delta.clamp(-5, 5) as f32) * 0.05;
            let next = (cur + step).clamp(0.0, 1.0);
            if delta > 0 {
                let _ = endpoint.SetMute(false, std::ptr::null());
            }
            endpoint.SetMasterVolumeLevelScalar(next, std::ptr::null())?;
            Ok((next * 100.0).round() as u32)
        })();
        if need_uninit {
            CoUninitialize();
        }
        result.ok()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = delta;
        None
    }
}

fn read_snapshot_locked(rt: &MpvRuntime) -> MpvStateSnapshot {
    let position = rt
        .get_prop_str("time-pos")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0)
        .max(0.0);
    let duration = rt
        .get_prop_str("duration")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0)
        .max(0.0);
    let cache_dur = rt
        .get_prop_str("demuxer-cache-duration")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0)
        .max(0.0);
    let buffered = if duration > 0.0 {
        (position + cache_dur).min(duration)
    } else {
        position + cache_dur
    };
    let paused = rt.get_prop_str("pause").as_deref() == Some("yes");
    let eof = rt.get_prop_str("eof-reached").as_deref() == Some("yes");
    let paused_for_cache = rt.get_prop_str("paused-for-cache").as_deref() == Some("yes");
    let core_idle = rt.get_prop_str("core-idle").as_deref() == Some("yes");
    let buffering = paused_for_cache || (core_idle && !paused && !eof);
    let volume = rt
        .get_prop_str("volume")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(100.0);
    let muted = rt.get_prop_str("mute").as_deref() == Some("yes");
    let speed = rt
        .get_prop_str("speed")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(1.0);
    let video_width = rt
        .get_prop_str("width")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let video_height = rt
        .get_prop_str("height")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let cache_buffering_state = rt
        .get_prop_str("cache-buffering-state")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(100);
    let cache_speed_bps = rt
        .get_prop_str("cache-speed")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0)
        .max(0.0);
    let video_bitrate_bps = rt
        .get_prop_str("video-bitrate")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0)
        .max(0.0);

    let (audio_tracks, sub_tracks) = parse_track_list(rt.get_prop_str("track-list").as_deref());

    MpvStateSnapshot {
        ready: duration > 0.0 || video_width > 0,
        loaded: rt.has_media,
        position,
        duration,
        buffered,
        paused,
        buffering,
        eof,
        volume,
        muted,
        speed,
        audio_tracks,
        sub_tracks,
        video_width,
        video_height,
        cache_buffering_state,
        cache_speed_bps,
        video_bitrate_bps,
        demuxer_cache_duration: cache_dur,
        available: true,
        error: rt.last_error.clone(),
    }
}

fn parse_track_list(raw: Option<&str>) -> (Vec<MpvTrackInfo>, Vec<MpvTrackInfo>) {
    let mut audio = Vec::new();
    let mut subs = Vec::new();
    let Some(json_str) = raw else {
        return (audio, subs);
    };
    let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(json_str) else {
        return (audio, subs);
    };
    for item in arr {
        let track_type = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if track_type != "audio" && track_type != "sub" {
            continue;
        }
        let id = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        if id <= 0 {
            continue;
        }
        let info = MpvTrackInfo {
            id,
            track_type: track_type.to_string(),
            title: item.get("title").and_then(|v| v.as_str()).map(String::from),
            lang: item.get("lang").and_then(|v| v.as_str()).map(String::from),
            codec: item.get("codec").and_then(|v| v.as_str()).map(String::from),
            selected: item.get("selected").and_then(|v| v.as_bool()).unwrap_or(false),
            external: item.get("external").and_then(|v| v.as_bool()).unwrap_or(false),
            external_filename: item
                .get("external-filename")
                .and_then(|v| v.as_str())
                .map(String::from),
        };
        if track_type == "audio" {
            audio.push(info);
        } else {
            subs.push(info);
        }
    }
    (audio, subs)
}
