//! Yerel proje klasörü: içini listeler, küçük metin dosyalarını okur ve seçilen dosyaları
//! sunucuda `tar -xzf -` ile açılacak bir akışa çevirir.

use std::{
    collections::HashMap,
    fs::{File, Metadata},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::UNIX_EPOCH,
};

use flate2::{Compression, write::GzEncoder};
use serde::Serialize;
use tokio::sync::mpsc;

use crate::error::{AppError, Result};

const MAX_FILES: usize = 50_000;
const MAX_TEXT: u64 = 64 * 1024;
const PART: usize = 128 * 1024;

/// Sunucuda yeniden oluşan ya da yalnızca bu bilgisayarı ilgilendiren klasörler.
const SKIP_DIRS: [&str; 18] = [
    "node_modules", ".git", ".hg", ".svn", "__pycache__", ".next", ".nuxt", ".output", ".svelte-kit", ".turbo",
    ".parcel-cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".gradle", ".idea", ".vs", ".cache",
];
const SKIP_FILES: [&str; 3] = [".DS_Store", "Thumbs.db", "desktop.ini"];

#[derive(Debug, Clone, Serialize)]
pub struct FolderFile {
    /// Klasöre göre yol; ayraç her zaman `/`.
    path: String,
    size: u64,
    /// Saniye cinsinden Unix zamanı.
    mtime: u64,
    secret: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Folder {
    path: String,
    name: String,
    files: Vec<FolderFile>,
    /// Bilerek gönderilmeyen klasörler.
    skipped: Vec<String>,
    /// Gönderilemeyenler: sembolik bağlantılar ve sunucuda karşılığı olmayan adlar.
    left: Vec<String>,
}

/// Parola ve anahtar taşıyan dosyalar: sunucuda yalnızca sahibi okur, içerikleri yapay zekâya gitmez.
fn is_secret(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let example = ["example", "sample", "template", "dist"].iter().any(|e| name.contains(e));
    (name == ".env" || name.starts_with(".env.") || name.ends_with(".env")) && !example
        || [".pem", ".key", ".p12", ".pfx", ".jks", ".ppk"].iter().any(|e| name.ends_with(e))
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || [".npmrc", ".pypirc", ".netrc", ".htpasswd", "credentials.json", "service-account.json", "secrets.json"]
            .contains(&name.as_str())
}

fn skipped_dir(path: &Path, name: &str) -> bool {
    SKIP_DIRS.contains(&name)
        || path.join("pyvenv.cfg").is_file()
        || (name == "target" && path.with_file_name("Cargo.toml").is_file())
}

fn seconds(meta: &Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())
}

fn named(path: &Path, e: impl std::fmt::Display) -> AppError {
    AppError::other(format!("Could not read \"{}\": {e}", path.display()))
}

fn walk(dir: &Path, prefix: &str, out: &mut Folder) -> Result<()> {
    let mut entries = std::fs::read_dir(dir)
        .and_then(|d| d.collect::<std::io::Result<Vec<_>>>())
        .map_err(|e| named(dir, e))?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        let lossy = entry.file_name().to_string_lossy().into_owned();
        let rel = format!("{prefix}{lossy}");
        // `file_type` bağlantıyı izlemez: bağlantı, klasörün dışını gösterebilir.
        let kind = entry.file_type().map_err(|e| named(&path, e))?;
        if entry.file_name().to_str().is_none_or(|n| n.contains(['\n', '\\'])) || !(kind.is_dir() || kind.is_file()) {
            out.left.push(rel);
        } else if kind.is_dir() {
            if skipped_dir(&path, &lossy) {
                out.skipped.push(rel);
            } else {
                walk(&path, &format!("{rel}/"), out)?;
            }
        } else if !SKIP_FILES.contains(&lossy.as_str()) {
            if out.files.len() == MAX_FILES {
                return Err(AppError::other(format!("This folder has more than {MAX_FILES} files. Pick the project's own folder.")));
            }
            let meta = entry.metadata().map_err(|e| named(&path, e))?;
            out.files.push(FolderFile { path: rel, size: meta.len(), mtime: seconds(&meta), secret: is_secret(&lossy) });
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn scan_folder(path: String) -> Result<Folder> {
    tauri::async_runtime::spawn_blocking(move || scan(&path)).await.map_err(AppError::other)?
}

fn scan(path: &str) -> Result<Folder> {
    let root = Path::new(path);
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut out = Folder { path: path.into(), name, ..Default::default() };
    walk(root, "", &mut out)?;
    Ok(out)
}

/// Klasörün içinde kalan yolun yerel karşılığı. Bağlantı üzerinden de dışarı çıkılamaz.
fn inside(root: &Path, rel: &str) -> Result<PathBuf> {
    let clean = Path::new(rel).components().all(|c| matches!(c, Component::Normal(_)));
    let path = root.join(rel);
    let real = path.canonicalize().map_err(|e| named(&path, e))?;
    let base = root.canonicalize().map_err(|e| named(root, e))?;
    if !clean || rel.is_empty() || !real.starts_with(base) {
        return Err(AppError::other(format!("\"{rel}\" is outside the project folder.")));
    }
    Ok(real)
}

/// Projeyi tanımak için okunan metinler. Uzun dosyanın yalnızca başı gelir.
#[tauri::command]
pub async fn read_folder_texts(path: String, files: Vec<String>) -> Result<HashMap<String, String>> {
    tauri::async_runtime::spawn_blocking(move || texts(Path::new(&path), files)).await.map_err(AppError::other)?
}

fn texts(root: &Path, files: Vec<String>) -> Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    for rel in files {
        let path = inside(root, &rel)?;
        let mut bytes = vec![];
        File::open(&path).and_then(|f| f.take(MAX_TEXT).read_to_end(&mut bytes)).map_err(|e| named(&path, e))?;
        let text = String::from_utf8_lossy(&bytes);
        out.insert(rel, text.trim_start_matches('\u{feff}').to_string());
    }
    Ok(out)
}

/// Paketlenen klasör. Parçalar hazırlandıkça gelir; hata son parça olarak iletilir.
pub struct Pack {
    pub parts: mpsc::Receiver<Result<Vec<u8>>>,
    /// Şimdiye kadar okunan dosya baytları (sıkıştırılmamış).
    pub read: Arc<AtomicU64>,
}

/// Alıcı giderse (iptal) yazma hata verir ve iş parçacığı biter.
struct Out {
    tx: mpsc::Sender<Result<Vec<u8>>>,
    held: Vec<u8>,
}

impl Out {
    fn push(&mut self) -> std::io::Result<()> {
        let part = std::mem::take(&mut self.held);
        self.tx.blocking_send(Ok(part)).map_err(|_| std::io::ErrorKind::BrokenPipe.into())
    }
}

impl Write for Out {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.held.extend_from_slice(data);
        if self.held.len() >= PART {
            self.push()?;
        }
        Ok(data.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Paketlenirken kısalan dosya arşivi bozar; sessizce kaymak yerine durulur.
struct Exact {
    file: File,
    left: u64,
    read: Arc<AtomicU64>,
}

impl Read for Exact {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.left == 0 {
            return Ok(0);
        }
        let most = buf.len().min(self.left.try_into().unwrap_or(usize::MAX));
        let n = self.file.read(&mut buf[..most])?;
        if n == 0 {
            return Err(std::io::Error::other("the file changed while it was being sent"));
        }
        self.left -= n as u64;
        self.read.fetch_add(n as u64, Ordering::Relaxed);
        Ok(n)
    }
}

/// Windows'ta çalıştırma izni yoktur; betikler ilk satırından tanınır.
fn mode(path: &Path, meta: &Metadata) -> u32 {
    #[cfg(unix)]
    let runs = std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o100 != 0;
    #[cfg(not(unix))]
    let runs = meta.len() > 2 && File::open(path).is_ok_and(|mut f| {
        let mut first = [0; 2];
        f.read_exact(&mut first).is_ok() && &first == b"#!"
    });
    let secret = path.file_name().is_some_and(|n| is_secret(&n.to_string_lossy()));
    if secret { 0o600 } else if runs { 0o755 } else { 0o644 }
}

fn archive(root: &Path, files: &[String], out: Out, read: &Arc<AtomicU64>) -> Result<Out> {
    let mut tar = tar::Builder::new(GzEncoder::new(out, Compression::fast()));
    for rel in files {
        let path = inside(root, rel)?;
        let file = File::open(&path).map_err(|e| named(&path, e))?;
        let meta = file.metadata().map_err(|e| named(&path, e))?;
        let mut header = tar::Header::new_gnu();
        header.set_size(meta.len());
        header.set_mtime(seconds(&meta));
        header.set_mode(mode(&path, &meta));
        let body = Exact { file, left: meta.len(), read: read.clone() };
        tar.append_data(&mut header, rel, body).map_err(|e| named(&path, e))?;
    }
    Ok(tar.into_inner()?.finish()?)
}

pub fn pack(root: PathBuf, files: Vec<String>) -> Pack {
    let (tx, parts) = mpsc::channel(4);
    let read = Arc::new(AtomicU64::new(0));
    let count = read.clone();
    tokio::task::spawn_blocking(move || {
        let out = Out { tx: tx.clone(), held: vec![] };
        if let Err(e) = archive(&root, &files, out, &count).and_then(|mut o| Ok(o.push()?)) {
            let _ = tx.blocking_send(Err(e));
        }
    });
    Pack { parts, read }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Test bitince içindekilerle birlikte silinen klasör.
    pub struct Dir(pub PathBuf);
    impl Dir {
        pub fn new(name: &str, files: &[(&str, &str)]) -> Self {
            let root = std::env::temp_dir().join(format!("terdesk-klasor-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            for (path, text) in files {
                let path = root.join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }
            Dir(root)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn leaves_out_what_the_server_rebuilds() {
        let d = Dir::new("tarama", &[
            ("package.json", "{}"), (".env", "A=1"), (".env.example", "A="), ("src/ğ ü.js", "x"), ("node_modules/a/b.js", "x"),
            (".git/config", "x"), ("ortam/pyvenv.cfg", ""), ("ortam/lib/x.py", ""), ("target/x", "x"), ("Thumbs.db", ""),
            ("rs/Cargo.toml", ""), ("rs/target/x", ""),
        ]);
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/passwd", d.0.join("kısayol")).unwrap();
        let f = scan(&d.0.display().to_string()).unwrap();
        let paths: Vec<_> = f.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, [".env", ".env.example", "package.json", "rs/Cargo.toml", "src/ğ ü.js", "target/x"]);
        assert_eq!(f.skipped, [".git", "node_modules", "ortam", "rs/target"]);
        assert_eq!(f.files.iter().filter(|f| f.secret).count(), 1);
        #[cfg(unix)]
        assert_eq!(f.left, ["kısayol"]);
        assert!(f.files[0].mtime > 1_700_000_000);
    }

    #[test]
    fn secret_names() {
        for name in [".env", ".env.local", ".ENV.production", "prod.env", "server.key", "id_rsa", ".npmrc"] {
            assert!(is_secret(name), "{name}");
        }
        for name in [".env.example", ".env.sample", "environment.ts", "keys.js", "monkey.png", ".envrc.md"] {
            assert!(!is_secret(name), "{name}");
        }
    }

    #[test]
    fn reads_only_inside_the_folder() {
        let d = Dir::new("metin", &[("proje/README.md", "\u{feff}selam"), ("gizli.txt", "x")]);
        let root = d.0.join("proje");
        assert_eq!(texts(&root, vec!["README.md".into()]).unwrap()["README.md"], "selam");
        assert!(texts(&root, vec!["../gizli.txt".into()]).is_err());
        assert!(texts(&root, vec![d.0.join("gizli.txt").display().to_string()]).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(d.0.join("gizli.txt"), root.join("b")).unwrap();
            assert!(texts(&root, vec!["b".into()]).is_err());
        }
    }

    async fn drain(mut p: Pack) -> Result<Vec<u8>> {
        let mut all = vec![];
        while let Some(part) = p.parts.recv().await {
            all.extend(part?);
        }
        Ok(all)
    }

    #[tokio::test]
    async fn archive_keeps_names_contents_and_modes() {
        let long = format!("{}/uzun.txt", vec!["klasör"; 30].join("/"));
        let big = "x".repeat(400_000);
        let d = Dir::new("arsiv", &[(".env", "S=1"), (&long, "uzun"), ("b.txt", &big), ("bos", "")]);
        let files: Vec<String> = [".env", &long, "b.txt", "bos"].map(String::from).into();
        let p = pack(d.0.clone(), files.clone());
        let read = p.read.clone();
        let bytes = drain(p).await.unwrap();
        assert_eq!(read.load(Ordering::Relaxed), 400_007);
        let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(&bytes[..]));
        let found: Vec<_> = tar.entries().unwrap().map(|e| {
            let mut e = e.unwrap();
            let mut text = String::new();
            e.read_to_string(&mut text).unwrap();
            (e.path().unwrap().display().to_string().replace('\\', "/"), text.len(), e.header().mode().unwrap())
        }).collect();
        let want = [(files[0].clone(), 3, 0o600), (long, 4, 0o644), ("b.txt".into(), 400_000, 0o644), ("bos".into(), 0, 0o644)];
        assert_eq!(found, want);
    }

    #[tokio::test]
    async fn a_missing_file_is_an_error_not_a_short_archive() {
        let d = Dir::new("eksik", &[("a", "1")]);
        let e = drain(pack(d.0.clone(), vec!["a".into(), "yok".into()])).await.unwrap_err();
        assert!(matches!(e, AppError::Other { message } if message.contains("yok")));
    }

    #[test]
    fn a_shrinking_file_stops_the_archive() {
        let d = Dir::new("kisalan", &[("a", "123")]);
        let mut r = Exact { file: File::open(d.0.join("a")).unwrap(), left: 10, read: Default::default() };
        assert!(r.read_to_end(&mut vec![]).is_err());
    }
}
