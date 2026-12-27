//! What Windows and macOS do differently: opening a page, and running the node beside the app.
#[cfg(windows)]
pub use windows_pc::*;
#[cfg(unix)]
pub use mac::*;

#[cfg(windows)]
mod windows_pc {
    use std::{
        os::windows::{io::AsRawHandle, process::CommandExt},
        path::Path,
        process::{Child, Command},
    };

    /// Opens an address in the person's own browser or mail program.
    pub fn open(address: &str) -> Result<(), String> {
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", address])
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    /// The node that lies beside the app, without a console window and with gentle priority.
    pub fn node(app: &Path) -> Command {
        let mut command = Command::new(app.with_file_name("parano1d.exe"));
        command.creation_flags(0x0800_0000 | 0x0000_4000);
        command
    }

    /// If NoidSafe itself is ended abruptly, Windows closes the node with it. Only the node: a restart and an update start a program
    /// that has to stay when NoidSafe closes.
    pub fn close_with_us(node: &Child) {
        let job = win32job::Job::create().ok().and_then(|j| {
            let mut i = j.query_extended_limit_info().ok()?;
            i.limit_kill_on_job_close();
            j.set_extended_limit_info(&i).ok()?;
            j.assign_process(node.as_raw_handle() as isize).ok()?;
            Some(j)
        });
        std::mem::forget(job); // Windows closes it together with NoidSafe
    }
}

#[cfg(unix)]
mod mac {
    use std::{
        path::Path,
        process::{Child, Command, Stdio},
    };

    /// Opens an address in the person's own browser or mail program.
    pub fn open(address: &str) -> Result<(), String> {
        Command::new("/usr/bin/open").arg(address).spawn().map(|_| ()).map_err(|e| e.to_string())
    }

    /// The node that lies beside the app, with gentle priority.
    pub fn node(app: &Path) -> Command {
        let mut command = Command::new("/usr/bin/nice");
        command.args(["-n", "5"]).arg(app.with_file_name("parano1d"));
        command
    }

    /// If NoidSafe itself is ended abruptly, the node has to end too. A small helper waits at a pipe that breaks when NoidSafe is gone,
    /// and then ends the node, unless its number belongs to another program by now.
    pub fn close_with_us(node: &Child) {
        let wait = r#"cat > /dev/null; ps -o comm= -p "$0" | grep -q parano1d && kill "$0""#;
        let helper = Command::new("/bin/sh")
            .args(["-c", wait, &node.id().to_string()])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        std::mem::forget(helper); // the pipe stays open as long as NoidSafe runs
    }
}
