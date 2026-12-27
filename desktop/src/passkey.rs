//! Passkeys for the desktop app. A page inside an app has none, so on Windows the app asks the system itself.
//! The page sends the questions of the web standard, and gets the secret from which passkey.js makes the wallet.
#[cfg(windows)]
use on_windows as system;
use serde_json::Value;
#[cfg(not(windows))]
use without as system;

/// { here, phone }: whether this computer has passkeys that can hold a wallet, and whether it can ask a phone for one.
#[tauri::command]
pub fn passkey_can() -> Value {
    system::can()
}
#[tauri::command]
pub async fn passkey_create(options: Value, window: tauri::WebviewWindow) -> Result<Value, String> {
    system::run(window, move |owner| system::create(&options, owner)).await
}
#[tauri::command]
pub async fn passkey_get(options: Value, window: tauri::WebviewWindow) -> Result<Value, String> {
    system::run(window, move |owner| system::get(&options, owner)).await
}
/// Removes a passkey that opens nothing.
#[tauri::command]
pub fn passkey_forget(id: String) {
    system::forget(&id)
}

/// Apple lets an app use the passkeys of a website only with a developer account.
#[cfg(not(windows))]
mod without {
    use serde_json::{json, Value};

    pub fn can() -> Value {
        json!({ "here": false, "phone": false })
    }
    pub async fn run(
        _: tauri::WebviewWindow,
        work: impl FnOnce(isize) -> Result<Value, String>,
    ) -> Result<Value, String> {
        work(0)
    }
    pub fn create(_: &Value, _: isize) -> Result<Value, String> {
        Err("NotSupportedError".into())
    }
    pub fn get(_: &Value, _: isize) -> Result<Value, String> {
        Err("NotSupportedError".into())
    }
    pub fn forget(_: &str) {}
}

#[cfg(windows)]
mod on_windows {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use serde_json::{json, Value};
    use windows::{
        core::{w, Error, BOOL, HSTRING, PCWSTR},
        Win32::{Foundation::HWND, Networking::WindowsWebServices::*},
    };
    use zeroize::Zeroize;

    /// The same home as on the website, so that the same passkey opens the same wallet. The page cannot choose another one.
    const HOME: PCWSTR = w!("app.noidsafe.com");
    const ORIGIN: &str = "https://app.noidsafe.com";
    const PATIENCE: u32 = 300_000; // milliseconds, enough to look for the phone

    /// Windows before 2019 has no passkeys at all, and none of its functions may be touched there (see build.rs).
    fn version() -> u32 {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        if !std::path::Path::new(&root).join(r"System32\webauthn.dll").exists() {
            return 0;
        }
        unsafe { WebAuthNGetApiVersionNumber() }
    }

    pub fn can() -> Value {
        let version = version();
        // Asking a phone came with version 7, and secrets from Windows' own passkeys not before version 8.
        let own = version >= 8
            && unsafe { WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable() }
                .is_ok_and(|yes| yes.as_bool());
        json!({ "here": own, "phone": version >= 7 })
    }

    /// Windows shows its own window and waits for the person, so this runs beside everything else.
    pub async fn run(
        window: tauri::WebviewWindow,
        work: impl FnOnce(isize) -> Result<Value, String> + Send + 'static,
    ) -> Result<Value, String> {
        if version() < 7 {
            return Err("NotSupportedError".into());
        }
        let owner = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        tauri::async_runtime::spawn_blocking(move || work(owner)).await.map_err(|e| e.to_string())?
    }

    /// The name that a browser would give this error.
    fn name(e: Error) -> String {
        unsafe { WebAuthNGetErrorName(e.code()).to_string() }.unwrap_or_else(|_| "UnknownError".into())
    }
    pub(super) fn bytes(v: &Value) -> Result<Vec<u8>, String> {
        let decoded = v.as_str().and_then(|s| URL_SAFE_NO_PAD.decode(s).ok());
        decoded.filter(|b| !b.is_empty()).ok_or_else(|| "TypeError".into())
    }
    pub(super) fn said(kind: &str, options: &Value) -> Result<Vec<u8>, String> {
        let challenge = URL_SAFE_NO_PAD.encode(bytes(&options["challenge"])?);
        let said = json!({ "type": kind, "challenge": challenge, "origin": ORIGIN, "crossOrigin": false });
        Ok(said.to_string().into_bytes())
    }
    fn client(said: &mut [u8]) -> WEBAUTHN_CLIENT_DATA {
        WEBAUTHN_CLIENT_DATA {
            dwVersion: WEBAUTHN_CLIENT_DATA_CURRENT_VERSION,
            cbClientDataJSON: said.len() as u32,
            pbClientDataJSON: said.as_mut_ptr(),
            pwszHashAlgId: WEBAUTHN_HASH_ALGORITHM_SHA_256,
        }
    }
    /// What Windows hands out, as long as it is not freed.
    unsafe fn copy(at: *const u8, len: u32) -> Vec<u8> {
        if at.is_null() {
            return vec![];
        }
        std::slice::from_raw_parts(at, len as usize).to_vec()
    }
    fn by_phone(options: &Value) -> bool {
        options["hints"][0] == "hybrid"
    }

    pub fn create(options: &Value, owner: isize) -> Result<Value, String> {
        let mut said = said("webauthn.create", options)?;
        let mut user_id = bytes(&options["user"]["id"])?;
        let user_name = HSTRING::from(options["user"]["name"].as_str().unwrap_or("NoidSafe wallet"));
        let site = WEBAUTHN_RP_ENTITY_INFORMATION {
            dwVersion: WEBAUTHN_RP_ENTITY_INFORMATION_CURRENT_VERSION,
            pwszId: HOME,
            pwszName: w!("NoidSafe"),
            pwszIcon: PCWSTR::null(),
        };
        let user = WEBAUTHN_USER_ENTITY_INFORMATION {
            dwVersion: WEBAUTHN_USER_ENTITY_INFORMATION_CURRENT_VERSION,
            cbId: user_id.len() as u32,
            pbId: user_id.as_mut_ptr(),
            pwszName: PCWSTR(user_name.as_ptr()),
            pwszIcon: PCWSTR::null(),
            pwszDisplayName: PCWSTR(user_name.as_ptr()),
        };
        let mut kinds = [
            WEBAUTHN_COSE_ALGORITHM_ECDSA_P256_WITH_SHA256,
            WEBAUTHN_COSE_ALGORITHM_RSASSA_PKCS1_V1_5_WITH_SHA256,
        ]
        .map(|kind| WEBAUTHN_COSE_CREDENTIAL_PARAMETER {
            dwVersion: WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION,
            pwszCredentialType: WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY,
            lAlg: kind,
        });
        let kinds = WEBAUTHN_COSE_CREDENTIAL_PARAMETERS {
            cCredentialParameters: kinds.len() as u32,
            pCredentialParameters: kinds.as_mut_ptr(),
        };
        let wish = WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS {
            dwVersion: WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_VERSION_7,
            dwTimeoutMilliseconds: PATIENCE,
            dwAuthenticatorAttachment: if by_phone(options) {
                WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM
            } else {
                WEBAUTHN_AUTHENTICATOR_ATTACHMENT_PLATFORM
            },
            bRequireResidentKey: BOOL(1),
            dwUserVerificationRequirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED,
            dwAttestationConveyancePreference: WEBAUTHN_ATTESTATION_CONVEYANCE_PREFERENCE_NONE,
            bEnablePrf: BOOL(1),
            ..Default::default()
        };
        unsafe {
            let made = WebAuthNAuthenticatorMakeCredential(
                HWND(owner as _),
                &site,
                &user,
                &kinds,
                &client(&mut said),
                Some(&wish),
            )
            .map_err(name)?;
            // Fields that came later may only be read when Windows says that they are there.
            let id = copy((*made).pbCredentialId, (*made).cbCredentialId);
            let enabled = (*made).dwVersion >= WEBAUTHN_CREDENTIAL_ATTESTATION_VERSION_5
                && (*made).bPrfEnabled.as_bool();
            WebAuthNFreeCredentialAttestation(Some(made));
            Ok(json!({ "id": URL_SAFE_NO_PAD.encode(id), "enabled": enabled }))
        }
    }

    pub fn get(options: &Value, owner: isize) -> Result<Value, String> {
        let mut said = said("webauthn.get", options)?;
        let mut question = bytes(&options["extensions"]["prf"]["eval"]["first"])?;
        // Windows turns the question into what the passkey is asked, by the same rule as every browser.
        let mut salt = WEBAUTHN_HMAC_SECRET_SALT {
            cbFirst: question.len() as u32,
            pbFirst: question.as_mut_ptr(),
            ..Default::default()
        };
        let mut salts = WEBAUTHN_HMAC_SECRET_SALT_VALUES { pGlobalHmacSalt: &mut salt, ..Default::default() };

        let wanted = &options["allowCredentials"][0]["id"];
        let mut id = if wanted.is_null() { vec![] } else { bytes(wanted)? };
        let mut one = WEBAUTHN_CREDENTIAL_EX {
            dwVersion: WEBAUTHN_CREDENTIAL_EX_CURRENT_VERSION,
            cbId: id.len() as u32,
            pbId: id.as_mut_ptr(),
            pwszCredentialType: WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY,
            dwTransports: 0, // any
        };
        let mut ones: [*mut WEBAUTHN_CREDENTIAL_EX; 1] = [&mut one];
        let mut only = WEBAUTHN_CREDENTIAL_LIST { cCredentials: 1, ppCredentials: ones.as_mut_ptr() };

        let wish = WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS {
            dwVersion: WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_6,
            dwTimeoutMilliseconds: PATIENCE,
            dwAuthenticatorAttachment: if by_phone(options) {
                WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM
            } else {
                WEBAUTHN_AUTHENTICATOR_ATTACHMENT_ANY
            },
            dwUserVerificationRequirement: WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED,
            pAllowCredentialList: if wanted.is_null() { std::ptr::null_mut() } else { &mut only },
            pHmacSecretSaltValues: &mut salts,
            ..Default::default()
        };
        unsafe {
            let answer =
                WebAuthNAuthenticatorGetAssertion(HWND(owner as _), HOME, &client(&mut said), Some(&wish))
                    .map_err(name)?;
            let id = copy((*answer).Credential.pbId, (*answer).Credential.cbId);
            let user = copy((*answer).pbUserId, (*answer).cbUserId);
            let mut secret = vec![];
            if (*answer).dwVersion >= WEBAUTHN_ASSERTION_VERSION_3 {
                if let Some(s) = (*answer).pHmacSecret.as_ref() {
                    secret = copy(s.pbFirst, s.cbFirst);
                }
            }
            WebAuthNFreeAssertion(answer);
            let told = json!({ "id": URL_SAFE_NO_PAD.encode(id), "user": user, "secret": secret });
            secret.zeroize();
            Ok(told)
        }
    }

    pub fn forget(id: &str) {
        if version() >= 4 {
            if let Ok(id) = bytes(&json!(id)) {
                let _ = unsafe { WebAuthNDeletePlatformCredential(&id) };
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::on_windows::*;
    use serde_json::{json, Value};

    #[test]
    fn windows_gets_the_same_question_as_a_browser() {
        let said: Value =
            serde_json::from_slice(&said("webauthn.get", &json!({ "challenge": "AQID" })).unwrap()).unwrap();
        let right = json!({ "type": "webauthn.get", "challenge": "AQID", "origin": "https://app.noidsafe.com", "crossOrigin": false });
        assert_eq!(said, right);
        assert_eq!(bytes(&json!("AQID")).unwrap(), [1, 2, 3]);
        assert!(bytes(&json!("")).is_err() && bytes(&Value::Null).is_err() && bytes(&json!("*")).is_err());
        println!("{}", can());
    }
}
