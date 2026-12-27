//! İsteğe bağlı yapay zekâ. Kullanıcının kendi anahtarıyla seçtiği sağlayıcıya ya da bilgisayarındaki Ollama'ya
//! soru gönderir; asistan ise Claude ile araçlı bir konuşma yürütür. Anahtar bellekte durur; arayüze ve hata iletilerine yazılmaz.
//! Diske yalnızca kullanıcı isterse ve şifrelenerek yazılır (vault.rs).
//! Neyin gönderileceğine arayüz karar verir ve onu kullanıcıya gösterir; burası metne bir şey eklemez.

use std::{path::PathBuf, sync::Mutex, time::Duration};

use reqwest::{
    Client, RequestBuilder, Url,
    header::{HeaderMap, HeaderValue},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, State};
use tokio::sync::Notify;

use crate::{
    error::{AppError, Result},
    profiles, vault,
};

const MAX_ANSWER: usize = 4 * 1024 * 1024;
const LIST_TIMEOUT: Duration = Duration::from_secs(20);
/// Kendi bilgisayarında çalışan bir model yavaş olabilir.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Anthropic,
    /// OpenAI ve onunla aynı biçimi konuşan sağlayıcılar.
    Openai,
    Ollama,
}

#[derive(Clone)]
struct Provider {
    kind: Kind,
    base: String,
    client: Client,
}

#[derive(Default)]
pub struct Ai {
    provider: Mutex<Option<Provider>>,
    stop: Notify,
}

fn is_local(url: &Url) -> bool {
    match url.host_str().unwrap_or_default().trim_matches(['[', ']']) {
        "localhost" => true,
        host => host.parse::<std::net::IpAddr>().is_ok_and(|a| a.is_loopback()),
    }
}

impl Provider {
    fn new(kind: Kind, base: &str, key: &str) -> Result<Self> {
        let key = key.trim();
        let base = base.trim().trim_end_matches('/');
        let url = Url::parse(base)
            .ok()
            .filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
            .ok_or_else(|| AppError::other("This is not a valid provider address. It must start with https://"))?;
        if url.scheme() == "http" && !key.is_empty() && !is_local(&url) {
            return Err(AppError::other("The key was not sent: this address is not encrypted. Use an https:// address."));
        }
        let mut headers = HeaderMap::new();
        if !key.is_empty() {
            let bad = |_| AppError::other("The API key has characters that cannot be in a key. Copy it again.");
            let (name, text) = match kind {
                Kind::Anthropic => ("x-api-key", key.to_string()),
                _ => ("authorization", format!("Bearer {key}")),
            };
            let mut value = HeaderValue::from_str(&text).map_err(bad)?;
            value.set_sensitive(true);
            headers.insert(name, value);
        }
        if kind == Kind::Anthropic {
            headers.insert("anthropic-version", HeaderValue::from_static("2026-10-21"));
        }
        let client = Client::builder()
            .default_headers(headers)
            // Yönlendirme, anahtarı başka bir adrese taşıyabilirdi.
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(AppError::other)?;
        Ok(Provider { kind, base: base.into(), client })
    }

    async fn send(&self, request: RequestBuilder, limit: Duration) -> Result<Value> {
        Ok(self.send_raw(request, limit).await?.0)
    }

    /// Çözülmüş yanıt ve sağlayıcının yazdığı metnin kendisi.
    async fn send_raw(&self, request: RequestBuilder, limit: Duration) -> Result<(Value, Vec<u8>)> {
        let mut answer = request.timeout(limit).send().await.map_err(|e| self.unreachable(e))?;
        let status = answer.status();
        let mut body = vec![];
        while let Some(part) = answer.chunk().await.map_err(|e| self.unreachable(e))? {
            body.extend_from_slice(&part);
            if body.len() > MAX_ANSWER {
                return Err(AppError::other("The AI provider's answer is too large."));
            }
        }
        let value = serde_json::from_slice::<Value>(&body).unwrap_or(Value::Null);
        if status.is_success() && !value.is_null() {
            return Ok((value, body));
        }
        let error = &value["error"];
        let text: String =
            error["message"].as_str().or(error.as_str()).unwrap_or("no explanation").chars().take(300).collect();
        Err(AppError::other(match status.as_u16() {
            // Bazı sağlayıcılar iletide anahtarın bir kısmını geri yazar; o yüzden iletileri gösterilmez.
            401 | 403 => "The AI provider did not accept the API key.".into(),
            429 => format!("The AI provider's limit is reached or there is no credit left: {text}"),
            200..=299 => "The address answered, but not like an AI provider. Check it.".into(),
            code => format!("The AI provider answered with error {code}: {text}"),
        }))
    }

    fn unreachable(&self, e: reqwest::Error) -> AppError {
        if e.is_timeout() {
            return AppError::other("The AI did not answer in time.");
        }
        AppError::other(match self.kind {
            Kind::Ollama => format!("Could not reach Ollama at {}. Is it running?", self.base),
            _ => format!("Could not reach the AI provider at {}.", self.base),
        })
    }

    async fn models(&self) -> Result<Vec<String>> {
        let path = if self.kind == Kind::Ollama { "/api/tags" } else { "/models?limit=1000" };
        // OpenAI biçiminde sayfa sınırı yoktur; tanımadığı parametreye hata veren sağlayıcılar var.
        let path = if self.kind == Kind::Openai { "/models" } else { path };
        let found = self.send(self.client.get(format!("{}{path}", self.base)), LIST_TIMEOUT).await?;
        let (list, name) = if self.kind == Kind::Ollama { ("models", "name") } else { ("data", "id") };
        let mut rows: Vec<(i64, String)> = found[list]
            .as_array()
            .ok_or_else(|| AppError::other("The address answered, but not like an AI provider. Check it."))?
            .iter()
            .filter_map(|m| Some((m["created"].as_i64().unwrap_or(0), m[name].as_str()?.to_string())))
            .collect();
        // Tarihi olan listede en yeni üste gelir; ötekiler sağlayıcının sırasında kalır.
        rows.sort_by_key(|(at, _)| -at);
        Ok(rows.into_iter().map(|(_, id)| id).collect())
    }

    async fn ask(&self, model: &str, system: &str, prompt: &str) -> Result<String> {
        let user = json!({ "role": "user", "content": prompt });
        let both = json!([{ "role": "system", "content": system }, user]);
        let (path, body) = match self.kind {
            Kind::Anthropic => {
                ("/messages", json!({ "model": model, "max_tokens": 16000, "system": system, "messages": [user] }))
            }
            Kind::Openai => ("/chat/completions", json!({ "model": model, "messages": both })),
            // Ollama'nın olağan penceresi kısadır ve sığmayan metnin başını sessizce atar.
            Kind::Ollama => (
                "/api/chat",
                json!({ "model": model, "stream": false, "messages": both, "options": { "num_ctx": 16384 } }),
            ),
        };
        let v = self.send(self.client.post(format!("{}{path}", self.base)).json(&body), ANSWER_TIMEOUT).await?;
        let (text, end) = match self.kind {
            Kind::Anthropic => {
                let blocks = v["content"].as_array().map(Vec::as_slice).unwrap_or_default();
                let text: String =
                    blocks.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
                (text, &v["stop_reason"])
            }
            Kind::Openai => {
                let choice = &v["choices"][0];
                (choice["message"]["content"].as_str().unwrap_or_default().to_string(), &choice["finish_reason"])
            }
            Kind::Ollama => (v["message"]["content"].as_str().unwrap_or_default().to_string(), &v["done_reason"]),
        };
        match end.as_str().unwrap_or_default() {
            "refusal" | "content_filter" => Err(AppError::other("The AI declined to answer this.")),
            "max_tokens" | "length" => Err(AppError::other("The AI's answer was cut off. Try again or pick another model.")),
            _ if text.trim().is_empty() => Err(AppError::other("The AI gave an empty answer. Try again or pick another model.")),
            _ => Ok(text),
        }
    }

    /// Konuşmanın tamamını arayüz kurar. Metin iki yönde de olduğu gibi geçer: düşünce blokları
    /// bir sonraki istekte birebir geri gönderilmek zorundadır, yeniden yazmak alanların sırasını bozardı.
    async fn chat(&self, body: String) -> Result<String> {
        if self.kind != Kind::Anthropic {
            return Err(AppError::other("The assistant works with Claude only."));
        }
        let request = self.client.post(format!("{}/messages", self.base)).header("content-type", "application/json").body(body);
        let (_, raw) = self.send_raw(request, ANSWER_TIMEOUT).await?;
        String::from_utf8(raw).map_err(AppError::other)
    }
}

/// Şifrelenen kayıt. Adres de içindedir: anahtar, arayüz ne derse desin yalnızca birlikte saklandığı adrese gider.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Saved {
    kind: Kind,
    url: String,
    key: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connected {
    url: String,
    models: Vec<String>,
    /// Saklandıysa güvenlik yongasıyla mı; saklanmadıysa boş.
    on_chip: Option<bool>,
    /// Bağlanıldı ama saklanamadı.
    not_saved: Option<String>,
}

/// `id` arayüzdeki sağlayıcının adı; dosya adına girdiği için yalnızca küçük harf olabilir.
fn file_name(id: &str) -> Result<String> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_lowercase()) {
        return Err(AppError::other("Unknown AI provider."));
    }
    Ok(format!("ai-{id}.kilitli"))
}
fn key_file(app: &AppHandle, id: &str) -> Result<PathBuf> {
    Ok(profiles::data_dir(app)?.join(file_name(id)?))
}

/// Güvenlik yongası saniyeler sürebilir; pencereyi bekletmesin.
async fn aside<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(AppError::other)?
}

/// Anahtarı dener ve kullanılabilecek modelleri döndürür. Yalnızca çalışan anahtar tutulur; diske ancak `remember` ile yazılır.
#[tauri::command]
pub async fn ai_connect(app: AppHandle, state: State<'_, Ai>, id: String, kind: Kind, url: String, key: String, remember: bool) -> Result<Connected> {
    let file = key_file(&app, &id)?;
    let provider = Provider::new(kind, &url, &key)?;
    let models = provider.models().await?;
    let url = provider.base.clone();
    *state.provider.lock().unwrap() = Some(provider);
    let key = key.trim().to_string();
    let mut done = Connected { url: url.clone(), models, on_chip: None, not_saved: None };
    if key.is_empty() {
        return Ok(done);
    }
    let kept = aside(move || {
        if !remember {
            // Saklanmasın denen anahtarın eskisi de kalmamalı.
            return vault::remove(&file).map(|()| None);
        }
        let mut text = serde_json::to_vec(&Saved { kind, url, key }).map_err(AppError::other)?;
        let r = vault::save(&file, &text).map(Some);
        text.fill(0);
        r
    });
    match kept.await {
        Ok(on_chip) => done.on_chip = on_chip,
        Err(AppError::Other { message }) => done.not_saved = Some(message),
        Err(e) => return Err(e),
    }
    Ok(done)
}

#[tauri::command]
pub fn ai_saved(app: AppHandle, id: String) -> Result<bool> {
    Ok(key_file(&app, &id)?.exists())
}

/// Saklanan anahtarla bağlanır. Anahtarın kendisi arayüze dönmez.
#[tauri::command]
pub async fn ai_restore(app: AppHandle, state: State<'_, Ai>, id: String) -> Result<Connected> {
    let file = key_file(&app, &id)?;
    let saved = aside(move || {
        let mut text = vault::open(&file)?;
        let saved = serde_json::from_slice::<Saved>(&text);
        text.fill(0);
        saved.map_err(|_| AppError::other("The saved key could not be opened on this computer. Enter it again."))
    })
    .await?;
    let provider = Provider::new(saved.kind, &saved.url, &saved.key)?;
    let models = provider.models().await?;
    *state.provider.lock().unwrap() = Some(provider);
    Ok(Connected { url: saved.url, models, on_chip: None, not_saved: None })
}

#[tauri::command]
pub async fn ai_delete_key(app: AppHandle, id: String) -> Result<()> {
    let file = key_file(&app, &id)?;
    aside(move || vault::remove(&file)).await
}

#[tauri::command]
pub async fn ai_ask(state: State<'_, Ai>, model: String, system: String, prompt: String) -> Result<String> {
    let provider = state.provider.lock().unwrap().clone();
    let provider = provider.ok_or_else(|| AppError::other("Connect an AI provider first."))?;
    tokio::select! {
        r = provider.ask(&model, &system, &prompt) => r,
        _ = state.stop.notified() => Err(AppError::Cancelled),
    }
}

#[tauri::command]
pub async fn ai_chat(state: State<'_, Ai>, body: String) -> Result<String> {
    let provider = state.provider.lock().unwrap().clone();
    let provider = provider.ok_or_else(|| AppError::other("Connect an AI provider first."))?;
    tokio::select! {
        r = provider.chat(body) => r,
        _ = state.stop.notified() => Err(AppError::Cancelled),
    }
}

#[tauri::command]
pub fn ai_cancel(state: State<'_, Ai>) {
    state.stop.notify_waiters();
}

#[tauri::command]
pub fn ai_forget(state: State<'_, Ai>) {
    *state.provider.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        task::JoinHandle,
    };

    /// Tek bir isteği alıp verilen yanıtı döndüren sahte sağlayıcı; geleni olduğu gibi geri verir.
    async fn stand_in(status: &str, body: Value) -> (String, JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let head = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\nlocation: http://127.0.0.1:1/\r\nconnection: close\r\n");
        let seen = tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut got = String::new();
            let mut buf = [0; 8192];
            loop {
                let n = s.read(&mut buf).await.unwrap();
                got.push_str(&String::from_utf8_lossy(&buf[..n]));
                let Some(at) = got.find("\r\n\r\n") else { continue };
                let size = got[..at].lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ")?.parse().ok());
                if n == 0 || got.len() >= at + 4 + size.unwrap_or(0) {
                    break;
                }
            }
            let body = body.to_string();
            s.write_all(format!("{head}content-length: {}\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
            got
        });
        (base, seen)
    }

    fn other(r: Result<impl std::fmt::Debug>) -> String {
        match r.unwrap_err() {
            AppError::Other { message } => message,
            e => panic!("{e:?}"),
        }
    }

    #[tokio::test]
    async fn each_provider_gets_its_own_shape() {
        let (base, seen) = stand_in("200 OK", json!({ "content": [{ "type": "thinking", "thinking": "" }, { "type": "text", "text": "selam" }], "stop_reason": "end_turn" })).await;
        let p = Provider::new(Kind::Anthropic, &format!("{base}/v1/"), " anahtar\n").unwrap();
        assert_eq!(p.ask("m", "kural", "soru").await.unwrap(), "selam");
        let got = seen.await.unwrap();
        assert!(got.starts_with("POST /v1/messages ") && got.contains("x-api-key: anahtar\r\n") && got.contains("anthropic-version: "));
        assert!(got.contains(r#""system":"kural""#) && !got.contains("authorization"));

        let (base, seen) = stand_in("200 OK", json!({ "choices": [{ "message": { "content": "selam" }, "finish_reason": "stop" }] })).await;
        let p = Provider::new(Kind::Openai, &base, "anahtar").unwrap();
        assert_eq!(p.ask("m", "kural", "soru").await.unwrap(), "selam");
        let got = seen.await.unwrap();
        assert!(got.starts_with("POST /chat/completions ") && got.contains("authorization: Bearer anahtar\r\n"));

        let (base, seen) = stand_in("200 OK", json!({ "message": { "content": "selam" }, "done_reason": "stop" })).await;
        let p = Provider::new(Kind::Ollama, &base, "").unwrap();
        assert_eq!(p.ask("m", "kural", "soru").await.unwrap(), "selam");
        let got = seen.await.unwrap();
        assert!(got.starts_with("POST /api/chat ") && got.contains(r#""stream":false"#) && !got.contains("authorization"));
    }

    #[tokio::test]
    async fn conversations_pass_through_unchanged() {
        let (base, seen) = stand_in("200 OK", json!({ "content": [{ "type": "tool_use", "id": "t1", "name": "x", "input": {} }], "stop_reason": "tool_use" })).await;
        let p = Provider::new(Kind::Anthropic, &base, "anahtar").unwrap();
        // Alanların sırası korunmalı.
        let body = r#"{"model":"m","messages":[{"role":"user","content":"ğ"}],"a":1}"#;
        assert!(p.chat(body.into()).await.unwrap().contains(r#""stop_reason":"tool_use""#));
        let got = seen.await.unwrap();
        assert!(got.starts_with("POST /messages ") && got.ends_with(body) && got.contains("x-api-key: anahtar\r\n"));
        let p = Provider::new(Kind::Openai, &base, "x").unwrap();
        assert!(other(p.chat("{}".into()).await).contains("Claude only"));
    }

    #[tokio::test]
    async fn models_newest_first() {
        let (base, _) = stand_in("200 OK", json!({ "data": [{ "id": "eski", "created": 1 }, { "id": "yeni", "created": 9 }] })).await;
        assert_eq!(Provider::new(Kind::Openai, &base, "x").unwrap().models().await.unwrap(), ["yeni", "eski"]);
        let (base, _) = stand_in("200 OK", json!({ "data": [{ "id": "b" }, { "id": "a" }] })).await;
        assert_eq!(Provider::new(Kind::Anthropic, &base, "x").unwrap().models().await.unwrap(), ["b", "a"]);
        let (base, _) = stand_in("200 OK", json!({ "models": [{ "name": "q:3b" }] })).await;
        assert_eq!(Provider::new(Kind::Ollama, &base, "").unwrap().models().await.unwrap(), ["q:3b"]);
        let (base, _) = stand_in("200 OK", json!({ "merhaba": 1 })).await;
        assert!(other(Provider::new(Kind::Openai, &base, "x").unwrap().models().await).contains("not like an AI"));
    }

    #[tokio::test]
    async fn errors_never_repeat_the_key() {
        let echo = json!({ "error": { "message": "Incorrect API key provided: gizli-anahtar" } });
        let (base, _) = stand_in("401 Unauthorized", echo).await;
        let e = other(Provider::new(Kind::Openai, &base, "gizli-anahtar").unwrap().models().await);
        assert_eq!(e, "The AI provider did not accept the API key.");
        let (base, _) = stand_in("404 Not Found", json!({ "error": "model 'x' not found" })).await;
        assert!(other(Provider::new(Kind::Ollama, &base, "").unwrap().ask("x", "", "").await).ends_with("404: model 'x' not found"));
    }

    #[tokio::test]
    async fn cut_off_and_redirected_answers_are_errors() {
        let (base, _) = stand_in("200 OK", json!({ "content": [{ "type": "text", "text": "yar" }], "stop_reason": "max_tokens" })).await;
        assert!(other(Provider::new(Kind::Anthropic, &base, "x").unwrap().ask("m", "", "").await).contains("cut off"));
        let (base, _) = stand_in("302 Found", json!({})).await;
        assert!(other(Provider::new(Kind::Openai, &base, "x").unwrap().models().await).contains("error 302"));
    }

    #[test]
    fn provider_names_cannot_leave_the_folder() {
        assert_eq!(file_name("claude").unwrap(), "ai-claude.kilitli");
        for bad in ["", "../x", "a/b", "A", "claude.kilitli"] {
            assert!(file_name(bad).is_err());
        }
    }

    #[test]
    fn keys_do_not_travel_unencrypted() {
        assert!(Provider::new(Kind::Openai, "http://ornek.com/v1", "x").is_err());
        assert!(Provider::new(Kind::Openai, "http://localhost.ornek.com", "x").is_err());
        assert!(Provider::new(Kind::Ollama, "http://192.168.1.5:11434", "").is_ok());
        assert!(Provider::new(Kind::Openai, "http://[::1]:1234/v1", "x").is_ok());
        assert!(Provider::new(Kind::Openai, "file:///etc", "").is_err());
        assert!(Provider::new(Kind::Openai, "https://ornek.com", "a\nb").is_err());
    }
}
