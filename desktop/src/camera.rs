//! Asks for the camera in a window of Windows itself, with our name on it. The question that the web view would show names an address
//! instead, and after one “no” it would never ask again.
use tauri::{AppHandle, Manager, WebviewWindow};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler};
use windows::{
    core::{w, Interface, Result},
    Win32::{
        Foundation::HWND,
        UI::Controls::{
            TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
            TDF_POSITION_RELATIVE_TO_WINDOW,
        },
    },
};

const ALLOW: i32 = 100;
const REFUSE: i32 = 101;

/// A question of the web view that waits for its answer.
struct Asked(ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2Deferral);
// Made, answered and dropped on the main thread. In between, another thread only carries it.
unsafe impl Send for Asked {}

impl Asked {
    /// A yes is remembered. After a no, the next scan asks again.
    unsafe fn answer(&self, yes: bool) -> Result<()> {
        self.0.SetState(if yes { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY })?;
        let saved = self.0.cast::<ICoreWebView2PermissionRequestedEventArgs3>().and_then(|a| a.SetSavesInProfile(yes));
        self.1.Complete()?;
        saved
    }
}

pub fn ask_natively(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |view| {
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            unsafe { args.PermissionKind(&mut kind)? };
            if kind != COREWEBVIEW2_PERMISSION_KIND_CAMERA {
                return Ok(());
            }
            let asked = Asked(args.clone(), unsafe { args.GetDeferral()? });
            ask(app.clone(), asked);
            Ok(())
        }));
        let mut token = 0;
        let _ = unsafe { view.controller().CoreWebView2().and_then(|page| page.add_PermissionRequested(&handler, &mut token)) };
    })
}

/// The web view must not be kept waiting inside its own event, so the question is asked from a thread of its own.
fn ask(app: AppHandle, asked: Asked) {
    let owner = app.get_webview_window("main").and_then(|w| w.hwnd().ok()).map_or(0, |h| h.0 as isize);
    std::thread::spawn(move || {
        let yes = question(HWND(owner as _));
        let _ = app.run_on_main_thread(move || {
            let asked = asked;
            let _ = unsafe { asked.answer(yes) };
        });
    });
}

fn question(owner: HWND) -> bool {
    let buttons = [
        TASKDIALOG_BUTTON { nButtonID: ALLOW, pszButtonText: w!("Allow") },
        TASKDIALOG_BUTTON { nButtonID: REFUSE, pszButtonText: w!("Don't allow") },
    ];
    let config = TASKDIALOGCONFIG {
        cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent: owner,
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
        pszWindowTitle: w!("NoidSafe"),
        pszMainInstruction: w!("Allow NoidSafe to use the camera?"),
        pszContent: w!("Only while you scan a QR code."),
        cButtons: buttons.len() as u32,
        pButtons: buttons.as_ptr(),
        nDefaultButton: ALLOW,
        ..Default::default()
    };
    let mut pressed = 0;
    let shown = unsafe { TaskDialogIndirect(&config, Some(&mut pressed), None, None) };
    shown.is_ok() && pressed == ALLOW
}
