//! The slow step from a password to a key: Argon2id. Every guess costs the same time and memory again.
use crate::Result;
use argon2::{Algorithm, Argon2, Block, Params, Version};
use zeroize::{Zeroize, Zeroizing};

const MOST: u32 = 256 << 10; // KiB

pub fn stretch(password: &[u8], salt: &[u8], memory: u32, passes: u32) -> Result<Zeroizing<[u8; 32]>> {
    if memory > MOST || passes > 16 {
        return Err("invalid request".into());
    }
    let params = Params::new(memory, passes, 1, Some(32)).map_err(|e| e.to_string())?;
    let mut blocks: Vec<Block> = vec![];
    blocks
        .try_reserve_exact(params.block_count())
        .map_err(|_| "Not enough memory to unlock. Close other apps and try again.")?;
    blocks.resize(params.block_count(), Block::default());

    let mut key = Zeroizing::new([0; 32]);
    let done = Argon2::new(Algorithm::Argon2id, Version::V0x13, params).hash_password_into_with_memory(
        password,
        salt,
        &mut *key,
        &mut blocks,
    );
    blocks.iter_mut().for_each(|b| b.zeroize());
    done.map_err(|e| e.to_string())?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::stretch;

    /// From the tests of the reference implementation.
    #[test]
    fn it_is_the_argon2id_everybody_uses() {
        let key = stretch(b"password", b"somesalt", 65_536, 2).unwrap();
        assert_eq!(hex::encode(*key), "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7");
    }

    #[test]
    fn wild_numbers_are_refused() {
        assert!(stretch(b"password", b"somesalt", u32::MAX, 2).is_err());
        assert!(stretch(b"password", b"somesalt", 65_536, 17).is_err());
        assert!(stretch(b"password", b"somesalt", 65_536, 0).is_err());
        assert!(stretch(b"password", b"salt", 65_536, 2).is_err());
    }
}
