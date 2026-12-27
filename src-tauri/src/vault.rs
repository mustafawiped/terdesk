//! Saklanması istenen API anahtarını şifreleyip diske yazar.
//!
//! İki kilit üst üstedir: içteki Windows'un kullanıcı hesabına bağlı şifrelemesi (DPAPI), dıştaki bilgisayarın güvenlik
//! yongasında (TPM) üretilen ve oradan hiç çıkmayan bir RSA anahtarı. Dosyayı ya da diskin tamamını kopyalayan biri
//! hesabın parolasını bilse bile başka bir bilgisayarda açamaz. Yonga yoksa yalnızca içteki kilit kullanılır.
//! Her kayıt kendi yonga anahtarını üretir; silinince o anahtar da silinir ve eski kopyalar bir daha açılamaz.
//! Bu, aynı Windows hesabında çalışan kötü niyetli bir programa karşı korumaz: Windows onu kullanıcıdan ayıramaz.

use std::{
    ffi::c_void,
    path::Path,
    ptr::{null, null_mut},
};

use serde::{Deserialize, Serialize};
use windows_sys::{
    Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            BCRYPT_OAEP_PADDING_INFO, BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom, CRYPT_INTEGER_BLOB,
            CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData, MS_PLATFORM_CRYPTO_PROVIDER,
            NCRYPT_LENGTH_PROPERTY, NCRYPT_PAD_OAEP_FLAG, NCRYPT_RSA_ALGORITHM, NCRYPT_SHA256_ALGORITHM,
            NCRYPT_SILENT_FLAG, NCryptCreatePersistedKey, NCryptDecrypt, NCryptDeleteKey, NCryptEncrypt,
            NCryptFinalizeKey, NCryptFreeObject, NCryptOpenKey, NCryptOpenStorageProvider, NCryptSetProperty,
        },
    },
    core::HRESULT,
};

use crate::error::{AppError, Result};

#[derive(Serialize, Deserialize)]
struct File {
    /// Yongadaki anahtarın adı ve onunla kapatılmış ikinci sır.
    chip: Option<(String, Vec<u8>)>,
    sealed: Vec<u8>,
}

struct Handle(usize);
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { NCryptFreeObject(self.0) };
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
fn ok(code: HRESULT) -> Option<()> {
    (code >= 0).then_some(())
}
fn random() -> Option<[u8; 32]> {
    let mut b = [0; 32];
    ok(unsafe { BCryptGenRandom(null_mut(), b.as_mut_ptr(), 32, BCRYPT_USE_SYSTEM_PREFERRED_RNG) })?;
    Some(b)
}

// ------------------------------------------------------------ güvenlik yongası

fn chip() -> Option<Handle> {
    let mut h = 0;
    ok(unsafe { NCryptOpenStorageProvider(&mut h, MS_PLATFORM_CRYPTO_PROVIDER, 0) })?;
    Some(Handle(h))
}

fn chip_key(name: &str) -> Option<Handle> {
    let (provider, mut h) = (chip()?, 0);
    ok(unsafe { NCryptOpenKey(provider.0, &mut h, wide(name).as_ptr(), 0, NCRYPT_SILENT_FLAG) })?;
    Some(Handle(h))
}

/// Dışarı aktarılamayan yeni bir anahtar.
fn new_chip_key(name: &str) -> Option<Handle> {
    let (provider, mut h) = (chip()?, 0);
    ok(unsafe { NCryptCreatePersistedKey(provider.0, &mut h, NCRYPT_RSA_ALGORITHM, wide(name).as_ptr(), 0, 0) })?;
    let key = Handle(h);
    let bits = 2048u32.to_le_bytes();
    ok(unsafe { NCryptSetProperty(key.0, NCRYPT_LENGTH_PROPERTY, bits.as_ptr(), 4, 0) })?;
    ok(unsafe { NCryptFinalizeKey(key.0, NCRYPT_SILENT_FLAG) })?;
    Some(key)
}

fn drop_chip_key(name: &str) {
    if let Some(key) = chip_key(name) {
        // Silme başarılıysa tutamacı da Windows bırakır.
        if ok(unsafe { NCryptDeleteKey(key.0, 0) }).is_some() {
            std::mem::forget(key);
        }
    }
}

fn wrap(key: &Handle, data: &[u8], open: bool) -> Option<Vec<u8>> {
    let padding = BCRYPT_OAEP_PADDING_INFO { pszAlgId: NCRYPT_SHA256_ALGORITHM, pbLabel: null_mut(), cbLabel: 0 };
    let (padding, flags) = (&raw const padding as *const c_void, NCRYPT_PAD_OAEP_FLAG | NCRYPT_SILENT_FLAG);
    let (mut out, mut n) = (vec![0u8; 256], 0);
    let run = if open { NCryptDecrypt } else { NCryptEncrypt };
    ok(unsafe { run(key.0, data.as_ptr(), data.len() as u32, padding, out.as_mut_ptr(), out.len() as u32, &mut n, flags) })?;
    out.truncate(n as usize);
    Some(out)
}

// ------------------------------------------------------------ Windows hesabı

fn account(data: &[u8], secret: Option<&[u8]>, open: bool) -> Option<Vec<u8>> {
    let blob = |b: &[u8]| CRYPT_INTEGER_BLOB { cbData: b.len() as u32, pbData: b.as_ptr() as *mut u8 };
    let (input, extra) = (blob(data), secret.map(blob));
    let extra = extra.as_ref().map_or(null(), |e| e as *const _);
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    let done = unsafe {
        if open {
            CryptUnprotectData(&input, null_mut(), extra, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptProtectData(&input, null(), extra, null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        }
    };
    if done == 0 || out.pbData.is_null() {
        return None;
    }
    unsafe {
        let memory = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let copy = memory.to_vec();
        memory.fill(0);
        LocalFree(out.pbData as _);
        Some(copy)
    }
}

// ------------------------------------------------------------ dosya

fn read(path: &Path) -> Option<File> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Saklar; güvenlik yongası kullanılabildiyse `true` döner. Yeni kayıt yerine oturmadan eskisine dokunulmaz.
pub fn save(path: &Path, secret: &[u8]) -> Result<bool> {
    let failed = || AppError::other("Windows could not encrypt the key, so it was not saved.");
    let old = read(path).and_then(|f| f.chip);
    let id = random().ok_or_else(failed)?;
    let name = format!("TerDesk {}", id[..12].iter().map(|b| format!("{b:02x}")).collect::<String>());
    let extra = random().ok_or_else(failed)?;
    let wrapped = new_chip_key(&name).and_then(|key| {
        // Açılamayacak bir kayıt bırakmamak için hemen denenir.
        let w = wrap(&key, &extra, false)?;
        (wrap(&key, &w, true)? == extra).then_some(w)
    });
    if wrapped.is_none() {
        drop_chip_key(&name);
    }
    let on_chip = wrapped.is_some();
    let write = || -> Result<()> {
        let sealed = account(secret, on_chip.then_some(&extra[..]), false).ok_or_else(failed)?;
        let file = File { chip: wrapped.clone().map(|w| (name.clone(), w)), sealed };
        let part = path.with_extension("yeni");
        std::fs::write(&part, serde_json::to_vec(&file).map_err(AppError::other)?)?;
        Ok(std::fs::rename(&part, path)?)
    };
    if let Err(e) = write() {
        drop_chip_key(&name);
        return Err(e);
    }
    if let Some((name, _)) = old {
        drop_chip_key(&name);
    }
    Ok(on_chip)
}

pub fn open(path: &Path) -> Result<Vec<u8>> {
    let tried = || {
        let file = read(path)?;
        let extra = match &file.chip {
            Some((name, wrapped)) => Some(wrap(&chip_key(name)?, wrapped, true)?),
            None => None,
        };
        account(&file.sealed, extra.as_deref(), true)
    };
    tried().ok_or_else(|| AppError::other("The saved key could not be opened on this computer. Enter it again."))
}

pub fn remove(path: &Path) -> Result<()> {
    if let Some((name, _)) = read(path).and_then(|f| f.chip) {
        drop_chip_key(&name);
    }
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_key_opens_only_while_it_is_kept() {
        let dir = std::env::temp_dir().join(format!("terdesk-kasa-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (path, copy) = (dir.join("a.kilitli"), dir.join("kopya.kilitli"));
        let secret = b"sk-ant-deneme-gizli-anahtar";
        let on_chip = save(&path, secret).unwrap();
        println!("güvenlik yongası kullanıldı: {on_chip}");
        assert_eq!(open(&path).unwrap(), secret);
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.windows(8).any(|w| secret.windows(8).any(|s| s == w)));
        assert!(!read(&path).unwrap().sealed.windows(8).any(|w| secret.windows(8).any(|s| s == w)));

        // Bozulan ya da yonganın sırrı çıkarılan dosya açılmaz.
        let mut broken = read(&path).unwrap();
        let middle = broken.sealed.len() / 2;
        broken.sealed[middle] ^= 1;
        std::fs::write(&copy, serde_json::to_vec(&broken).unwrap()).unwrap();
        assert!(open(&copy).is_err());
        if on_chip {
            let mut bare = read(&path).unwrap();
            bare.chip = None;
            std::fs::write(&copy, serde_json::to_vec(&bare).unwrap()).unwrap();
            assert!(open(&copy).is_err());
        }

        // Yenisi yazılınca da silinince de eski kopyalar ölür.
        std::fs::copy(&path, &copy).unwrap();
        save(&path, b"ikinci").unwrap();
        assert_eq!(open(&path).unwrap(), b"ikinci");
        assert_eq!(open(&copy).is_err(), on_chip);
        std::fs::copy(&path, &copy).unwrap();
        remove(&path).unwrap();
        assert!(open(&path).is_err() && !path.exists());
        assert_eq!(open(&copy).is_err(), on_chip);
        remove(&path).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
