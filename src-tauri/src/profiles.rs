//! Kayıtlı sunucular ve ~/.ssh/config içindeki sunucular.
//! Parola hiçbir zaman diske yazılmaz: `Profile` içinde parola alanı yoktur.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, Result};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// "password" | "key" | "agent"
    pub auth: String,
    #[serde(default)]
    pub key_path: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigHost {
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub key_path: String,
    /// Ara sunucu (ProxyJump/ProxyCommand) istiyor; TerDesk bunu henüz desteklemiyor.
    pub proxied: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshDefaults {
    pub hosts: Vec<ConfigHost>,
    pub default_key: String,
}

pub fn data_dir(app: &AppHandle) -> Result<PathBuf> {
    let dir = match std::env::var_os("TERDESK_DATA_DIR") {
        Some(d) => PathBuf::from(d),
        None => app.path().app_data_dir().map_err(AppError::other)?,
    };
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
fn data_file(app: &AppHandle) -> Result<PathBuf> {
    Ok(data_dir(app)?.join("servers.json"))
}

#[tauri::command]
pub fn load_profiles(app: AppHandle) -> Result<Vec<Profile>> {
    let file = data_file(&app)?;
    match std::fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| {
            // Sıradaki kayıt bozuk dosyanın üstüne yazar; içindekiler elle kurtarılabilsin diye kopyası kalır.
            let copy = file.with_extension("bozuk.json");
            let _ = std::fs::copy(&file, &copy);
            AppError::other(format!(
                "Could not read the saved servers (servers.json is damaged): {e}. A copy is at: {}",
                copy.display()
            ))
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e.into()),
    }
}

#[tauri::command]
pub fn save_profiles(app: AppHandle, profiles: Vec<Profile>) -> Result<()> {
    let file = data_file(&app)?;
    let temp = file.with_extension("json.tmp");
    std::fs::write(&temp, serde_json::to_vec_pretty(&profiles).map_err(AppError::other)?)?;
    std::fs::rename(temp, file)?;
    Ok(())
}

#[tauri::command]
pub fn ssh_defaults() -> SshDefaults {
    let Some(home) = std::env::home_dir() else {
        return SshDefaults { hosts: vec![], default_key: String::new() };
    };
    let ssh = home.join(".ssh");
    let hosts = std::fs::read_to_string(ssh.join("config"))
        .map(|t| parse_ssh_config(&t, &home))
        .unwrap_or_default();
    let default_key = ["id_ed25519", "id_ecdsa", "id_rsa"]
        .iter()
        .map(|n| ssh.join(n))
        .find(|p| p.is_file())
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    SshDefaults { hosts, default_key }
}

/// Yalnızca düz `Host` bloklarını okur; joker (`*`, `?`, `!`) içeren adlar sunucu sayılmaz.
pub fn parse_ssh_config(text: &str, home: &Path) -> Vec<ConfigHost> {
    let mut out: Vec<ConfigHost> = vec![];
    let mut current: std::ops::Range<usize> = 0..0;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some(split) = line.find(|c: char| c.is_whitespace() || c == '=') else { continue };
        let key = line[..split].to_ascii_lowercase();
        let value = line[split..]
            .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
            .trim()
            .trim_matches('"');
        match key.as_str() {
            "host" => {
                let start = out.len();
                for alias in value.split_whitespace().filter(|a| !a.contains(['*', '?', '!'])) {
                    out.push(ConfigHost {
                        alias: alias.into(),
                        host: alias.into(),
                        port: 22,
                        user: String::new(),
                        key_path: String::new(),
                        proxied: false,
                    });
                }
                current = start..out.len();
            }
            "match" => current = 0..0,
            _ => {
                for h in &mut out[current.clone()] {
                    match key.as_str() {
                        "hostname" => h.host = value.replace("%h", &h.alias),
                        "user" => h.user = value.into(),
                        "port" => h.port = value.parse().unwrap_or(22),
                        "identityfile" if h.key_path.is_empty() => {
                            h.key_path = match value.strip_prefix("~/") {
                                Some(rest) => home.join(rest).display().to_string(),
                                None => value.into(),
                            }
                        }
                        "proxyjump" | "proxycommand" => {
                            h.proxied = !value.eq_ignore_ascii_case("none")
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_plain_hosts_and_skips_wildcards() {
        let text = "Host *\n  User herkes\n\nHost web db\n  HostName 10.0.0.5\n  Port=2222\n  User ali\n  \
                    IdentityFile ~/.ssh/k1\nHost ic\n  ProxyJump web\n";
        let hosts = parse_ssh_config(text, Path::new("/ev"));
        assert_eq!(hosts.iter().map(|h| h.alias.as_str()).collect::<Vec<_>>(), ["web", "db", "ic"]);
        assert_eq!(hosts[0].host, "10.0.0.5");
        assert_eq!(hosts[1].port, 2222);
        assert_eq!(hosts[0].user, "ali");
        assert!(hosts[0].key_path.ends_with("k1") && !hosts[0].key_path.contains('~'));
        assert!(hosts[2].proxied && hosts[2].host == "ic" && hosts[2].user.is_empty());
    }
}
