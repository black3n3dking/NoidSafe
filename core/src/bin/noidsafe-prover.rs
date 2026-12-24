//! Runs one masked proving job from standard input. It never sees a key.
use std::io::{Read, Write};
fn main() {
    let mut job = vec![];
    let r = std::io::stdin()
        .take(noidsafe_core::MAX_JOB as u64 + 1)
        .read_to_end(&mut job)
        .map_err(|e| e.to_string())
        .and_then(|_| noidsafe_core::prove(&job));
    match r {
        Ok(out) => std::io::stdout().write_all(&out).unwrap(),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1)
        }
    }
}
