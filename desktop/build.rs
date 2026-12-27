fn main() {
    // Windows before 2019 has no webauthn.dll. NoidSafe has to start there too, so the file is only loaded when it is used.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/DELAYLOAD:webauthn.dll");
        println!("cargo:rustc-link-lib=delayimp");
    }
    tauri_build::build()
}
