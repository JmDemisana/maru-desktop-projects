use crate::mpv::NativeMpvPlayer;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use windows::core::{factory, HSTRING};
    use windows::Foundation::{TypedEventHandler, Uri};
    use windows::Media::{
        MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls,
        SystemMediaTransportControlsButton, SystemMediaTransportControlsButtonPressedEventArgs,
    };
    use windows::Storage::Streams::RandomAccessStreamReference;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

    struct SmtcHandle {
        smtc: SystemMediaTransportControls,
        _token: i64,
    }

    thread_local! {
        static SMTC_SLOT: RefCell<Option<SmtcHandle>> = const { RefCell::new(None) };
    }

    fn ensure_smtc_on_main_thread(
        hwnd_raw: isize,
        app: AppHandle,
        mpv: Arc<NativeMpvPlayer>,
    ) -> Option<SystemMediaTransportControls> {
        if hwnd_raw == 0 {
            return None;
        }
        SMTC_SLOT.with(|slot| {
            if let Some(existing) = slot.borrow().as_ref() {
                return Some(existing.smtc.clone());
            }
            let init_res = (|| -> windows::core::Result<SmtcHandle> {
                let interop: ISystemMediaTransportControlsInterop =
                    factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>(
                    )?;
                let smtc: SystemMediaTransportControls =
                    unsafe { interop.GetForWindow(HWND(hwnd_raw as *mut c_void))? };
                let _ = smtc.SetIsEnabled(true);
                let _ = smtc.SetIsPlayEnabled(true);
                let _ = smtc.SetIsPauseEnabled(true);
                let _ = smtc.SetIsStopEnabled(true);
                let _ = smtc.SetIsFastForwardEnabled(true);
                let _ = smtc.SetIsRewindEnabled(true);
                let _ = smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed);

                let app_cb = app.clone();
                let mpv_cb = mpv.clone();
                let handler = TypedEventHandler::new(
                    move |_sender: windows::core::Ref<'_, SystemMediaTransportControls>,
                          args: windows::core::Ref<
                        '_,
                        SystemMediaTransportControlsButtonPressedEventArgs,
                    >| {
                        if let Some(a) = args.as_ref() {
                            if let Ok(btn) = a.Button() {
                                match btn {
                                    SystemMediaTransportControlsButton::Play => {
                                        let _ = mpv_cb.set_pause(false);
                                        let _ = app_cb.emit("mpv:media-key", "play");
                                    }
                                    SystemMediaTransportControlsButton::Pause => {
                                        let _ = mpv_cb.set_pause(true);
                                        let _ = app_cb.emit("mpv:media-key", "pause");
                                    }
                                    SystemMediaTransportControlsButton::Stop => {
                                        let _ = app_cb.emit("mpv:media-key", "stop");
                                    }
                                    SystemMediaTransportControlsButton::Next => {
                                        let _ = app_cb.emit("mpv:media-key", "next");
                                    }
                                    SystemMediaTransportControlsButton::Previous => {
                                        let _ = app_cb.emit("mpv:media-key", "prev");
                                    }
                                    SystemMediaTransportControlsButton::FastForward => {
                                        let _ = mpv_cb.seek_relative(10.0);
                                        let _ = app_cb.emit("mpv:media-key", "seek-fwd");
                                    }
                                    SystemMediaTransportControlsButton::Rewind => {
                                        let _ = mpv_cb.seek_relative(-10.0);
                                        let _ = app_cb.emit("mpv:media-key", "seek-back");
                                    }
                                    _ => {}
                                }
                            }
                        }
                        Ok(())
                    },
                );
                let token = smtc.ButtonPressed(&handler)?;
                Ok(SmtcHandle {
                    smtc,
                    _token: token,
                })
            })();

            match init_res {
                Ok(h) => {
                    let smtc = h.smtc.clone();
                    *slot.borrow_mut() = Some(h);
                    Some(smtc)
                }
                Err(_) => None,
            }
        })
    }

    pub fn update_metadata(
        app: &AppHandle,
        mpv: Arc<NativeMpvPlayer>,
        title: String,
        subtitle: String,
        artwork_url: Option<String>,
        has_next: bool,
        has_prev: bool,
    ) {
        let Some(main_win) = app.get_webview_window("main") else {
            return;
        };
        let Ok(hwnd_raw) = main_win.hwnd().map(|h| h.0 as isize) else {
            return;
        };
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(smtc) = ensure_smtc_on_main_thread(hwnd_raw, app_clone, mpv) else {
                return;
            };
            let _ = smtc.SetIsEnabled(true);
            let _ = smtc.SetIsPlayEnabled(true);
            let _ = smtc.SetIsPauseEnabled(true);
            let _ = smtc.SetIsNextEnabled(has_next);
            let _ = smtc.SetIsPreviousEnabled(has_prev);
            if let Ok(updater) = smtc.DisplayUpdater() {
                let _ = updater.SetType(MediaPlaybackType::Video);
                if let Ok(vp) = updater.VideoProperties() {
                    let _ = vp.SetTitle(&HSTRING::from(title.as_str()));
                    let _ = vp.SetSubtitle(&HSTRING::from(subtitle.as_str()));
                }
                if let Some(url) = artwork_url.as_deref().filter(|u| u.starts_with("http")) {
                    if let Ok(uri) = Uri::CreateUri(&HSTRING::from(url)) {
                        if let Ok(thumb) = RandomAccessStreamReference::CreateFromUri(&uri) {
                            let _ = updater.SetThumbnail(&thumb);
                        }
                    }
                }
                let _ = updater.Update();
            }
        });
    }

    pub fn update_playback_status(app: &AppHandle, mpv: Arc<NativeMpvPlayer>, status: &str) {
        let Some(main_win) = app.get_webview_window("main") else {
            return;
        };
        let Ok(hwnd_raw) = main_win.hwnd().map(|h| h.0 as isize) else {
            return;
        };
        let status_owned = status.to_string();
        let app_clone = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(smtc) = ensure_smtc_on_main_thread(hwnd_raw, app_clone, mpv) else {
                return;
            };
            let mapped = match status_owned.as_str() {
                "playing" => MediaPlaybackStatus::Playing,
                "paused" => MediaPlaybackStatus::Paused,
                "changing" => MediaPlaybackStatus::Changing,
                "stopped" => MediaPlaybackStatus::Stopped,
                _ => MediaPlaybackStatus::Closed,
            };
            let _ = smtc.SetIsEnabled(mapped != MediaPlaybackStatus::Closed);
            let _ = smtc.SetPlaybackStatus(mapped);
        });
    }

    pub fn clear_on_main_thread() {
        SMTC_SLOT.with(|slot| {
            if let Some(handle) = slot.borrow().as_ref() {
                let _ = handle.smtc.SetPlaybackStatus(MediaPlaybackStatus::Closed);
                let _ = handle.smtc.SetIsEnabled(false);
                if let Ok(updater) = handle.smtc.DisplayUpdater() {
                    let _ = updater.ClearAll();
                    let _ = updater.Update();
                }
            }
        });
    }

    pub fn clear(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| {
            clear_on_main_thread();
        });
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::*;
    pub fn update_metadata(
        _app: &AppHandle,
        _mpv: Arc<NativeMpvPlayer>,
        _title: String,
        _subtitle: String,
        _artwork_url: Option<String>,
        _has_next: bool,
        _has_prev: bool,
    ) {
    }
    pub fn update_playback_status(_app: &AppHandle, _mpv: Arc<NativeMpvPlayer>, _status: &str) {}
    pub fn clear_on_main_thread() {}
    pub fn clear(_app: &AppHandle) {}
}

pub use imp::{clear, clear_on_main_thread, update_metadata, update_playback_status};
