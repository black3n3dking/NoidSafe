//! Plain WebAssembly interface: one shared buffer in, one result out. A negative length means an error message.
use super::*;
#[link(wasm_import_module = "env")]
extern "C" {
    fn random(ptr: *mut u8, len: usize);
}
fn fill(b: &mut [u8]) -> std::result::Result<(), getrandom::Error> {
    unsafe { random(b.as_mut_ptr(), b.len()) };
    Ok(())
}
getrandom::register_custom_getrandom!(fill);

const SIZE: usize = 2 << 20;
static mut BUFFER: [u8; SIZE] = [0; SIZE];
static mut PENDING: Option<Pending> = None;
static mut EARLY: Option<Ready> = None;
fn input(len: usize) -> Vec<u8> {
    let b = unsafe { &mut *(&raw mut BUFFER) };
    let v = b[..len.min(SIZE)].to_vec();
    b[..len.min(SIZE)].zeroize();
    v
}
fn answer(r: Result<Vec<u8>>) -> i32 {
    let (bytes, sign) = match r {
        Ok(v) => (v, 1),
        Err(e) => (e.into_bytes(), -1),
    };
    let b = unsafe { &mut *(&raw mut BUFFER) };
    let n = bytes.len().min(SIZE);
    b[..n].copy_from_slice(&bytes[..n]);
    sign * n as i32
}
fn text(b: &[u8]) -> Result<&str> {
    std::str::from_utf8(b).map_err(|_| "invalid text".into())
}
fn key(b: &mut [u8]) -> [u8; 32] {
    let k = b[..32].try_into().unwrap();
    b[..32].zeroize();
    k
}

#[no_mangle]
pub extern "C" fn buffer() -> *mut u8 {
    &raw mut BUFFER as *mut u8
}
#[no_mangle]
pub extern "C" fn buffer_size() -> usize {
    SIZE
}
/// Buffer: master key.
#[no_mangle]
pub extern "C" fn wallet_address(index: u32) -> i32 {
    let mut b = input(32);
    let mut k = key(&mut b);
    let r = address(&k, index);
    k.zeroize();
    answer(Ok(r.into_bytes()))
}
/// Buffer: salt (16 bytes), password.
#[no_mangle]
pub extern "C" fn stretch(len: usize, memory: u32, passes: u32) -> i32 {
    let mut b = input(len);
    let r = b.split_at_checked(16).ok_or_else(|| "invalid request".into());
    let r = r.and_then(|(salt, password)| super::stretch(password, salt, memory, passes));
    b.zeroize();
    answer(r.map(|k| k.to_vec()))
}
/// Buffer: request.
#[no_mangle]
pub extern "C" fn describe(len: usize) -> i32 {
    let b = input(len);
    answer(text(&b).and_then(review).map(String::into_bytes))
}
/// Buffer: token records.
#[no_mangle]
pub extern "C" fn inspect_records(len: usize) -> i32 {
    let b = input(len);
    answer(text(&b).and_then(inspect).map(String::into_bytes))
}
/// Buffer: a finished payment.
#[no_mangle]
pub extern "C" fn check_signed(len: usize) -> i32 {
    answer(signed_by(&input(len)).map(String::into_bytes))
}
/// Buffer: a finished payment that somebody handed over.
#[no_mangle]
pub extern "C" fn check_payment(len: usize) -> i32 {
    answer(payment(&input(len)).map(String::into_bytes))
}
/// Buffer: where to look for a safe.
#[no_mangle]
pub extern "C" fn find_safe(len: usize) -> i32 {
    let b = input(len);
    answer(text(&b).and_then(find).map(String::into_bytes))
}
/// Buffer: master key. Does the slow part of the next signature ahead of time.
#[no_mangle]
pub extern "C" fn prepare_early(index: u32) -> i32 {
    let mut b = input(32);
    let mut k = key(&mut b);
    let r = ready(&k, index);
    k.zeroize();
    answer(r.map(|p| {
        unsafe { *(&raw mut EARLY) = Some(p) };
        vec![]
    }))
}
/// Forget everything that belongs to the key.
#[no_mangle]
pub extern "C" fn forget() {
    unsafe {
        *(&raw mut EARLY) = None;
        *(&raw mut PENDING) = None;
    }
}
/// Buffer: master key, reviewed transaction ID as 64 characters, request.
#[no_mangle]
pub extern "C" fn sign_begin(index: u32, len: usize) -> i32 {
    if len < 97 {
        return answer(Err("invalid request".into()));
    }
    let mut b = input(len);
    let mut k = key(&mut b);
    let r = text(&b[96..])
        .and_then(|json| begin(&k, index, json, text(&b[32..96])?, unsafe { (*(&raw mut EARLY)).take() }));
    k.zeroize();
    answer(r.map(|(job, pending)| {
        unsafe { *(&raw mut PENDING) = Some(pending) };
        job
    }))
}
/// Buffer: masked job. The slow step, for when no prover can be reached.
#[no_mangle]
pub extern "C" fn prove_here(len: usize) -> i32 {
    answer(prove(&input(len)))
}
/// Buffer: the prover's answer. Returns the finished transaction only if the full proof checks out.
#[no_mangle]
pub extern "C" fn sign_finish(len: usize) -> i32 {
    let b = input(len);
    answer(match unsafe { (*(&raw mut PENDING)).take() } {
        Some(p) => p.finish(&b),
        None => Err("nothing is waiting to be signed".into()),
    })
}
