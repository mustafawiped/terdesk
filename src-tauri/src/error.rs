use serde::Serialize;

/// Arayüze giden her hata. `kind` alanına göre arayüz ne yapacağını seçer
/// (parmak izini onaylat, yönetici parolası sor, yeniden bağlan gibi).
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AppError {
    /// Sunucu ilk kez görülüyor: parmak izi kullanıcıya onaylatılmalı.
    UnknownHost { fingerprint: String, algorithm: String },
    /// Kayıtlı anahtar ile gelen anahtar farklı. Asla otomatik kabul edilmez.
    HostKeyChanged { fingerprint: String, line: usize, file: String },
    Auth { message: String },
    /// Özel anahtar parolayla korunuyor ve parola verilmedi.
    PassphraseNeeded,
    Network { message: String },
    Disconnected,
    SudoRequired,
    SudoWrong,
    Timeout,
    Cancelled,
    Other { message: String },
}

pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn other(e: impl ToString) -> Self {
        AppError::Other { message: e.to_string() }
    }
}

impl From<russh::Error> for AppError {
    fn from(e: russh::Error) -> Self {
        match e {
            russh::Error::SendError
            | russh::Error::RecvError
            | russh::Error::HUP
            | russh::Error::Disconnect
            | russh::Error::KeepaliveTimeout => AppError::Disconnected,
            russh::Error::ChannelOpenFailure(_) => AppError::other(
                "The server allows no more sessions on this connection (sshd MaxSessions limit). Close one of the open terminals and try again.",
            ),
            other => AppError::Network { message: other.to_string() },
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::other(e)
    }
}
