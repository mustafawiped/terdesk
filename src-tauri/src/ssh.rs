//! SSH motoru. Arayüz komut metnini üretir, burası onu sunucuda çalıştırıp çıktısını geri verir.
//! Sunucuya hiçbir şey kurulmaz; her iş sıradan bir `exec` kanalı üzerinden yürür.

use std::{
    borrow::Cow,
    collections::HashMap,
    net::SocketAddr,
    path::{Path, PathBuf},
    pin::pin,
    sync::{
        Arc, Mutex as StdMutex, Weak,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    },
    task::Poll,
    time::Duration,
};

use russh::{
    ChannelMsg, MethodKind, Preferred,
    client::{self, AuthResult, Handle, KeyboardInteractiveAuthResponse},
    keys::{
        Algorithm, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyBase64, PublicKeyOrCertificate,
        agent::client::AgentClient,
        known_hosts::{known_host_keys_path, learn_known_hosts_path},
    },
};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, State,
    ipc::{Channel as IpcChannel, InvokeResponseBody},
};
use tauri_plugin_opener::OpenerExt;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    sync::{Mutex, Notify, OwnedSemaphorePermit, RwLock, Semaphore, mpsc, oneshot},
};

use crate::{
    error::{AppError, Result},
    folder::{Pack, pack},
};

// OpenSSH bağlantı başına en çok 10 kanal açtırır (MaxSessions). Toplam bunu aşmamalı; sshd biten
// kanalın yerini hemen boşaltmadığı ve sınır düşürülmüş olabileceği için `open_channel` ayrıca bekler.
const EXEC_SLOTS: usize = 4;
const TRANSFER_SLOTS: usize = 1;
const PTY_SLOTS: usize = 5;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const ADDRESS_TIMEOUT: Duration = Duration::from_secs(4);
const MAX_OUTPUT: usize = 32 * 1024 * 1024;
const CHUNK: usize = 128 * 1024;

/// sudo parola satırını okursa da okumazsa da asıl girdinin nerede başladığını belli eder.
const STDIN_MARK: &str = "--terdesk-girdi--";

/// Komutun çıktısı bu satırdan sonra başlar. Öncesi kabuk açılış dosyalarının (.bashrc) yazdıklarıdır.
const STDOUT_MARK: &str = "--terdesk-cikti--";

/// Arayüzün henüz işlemediği terminal çıktısı bunu aşınca sunucudan okumaya ara verilir.
const PTY_BACKLOG: usize = 512 * 1024;

#[derive(Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Auth {
    Password { password: String },
    Key { path: String, passphrase: Option<String> },
    Agent,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectParams {
    host: String,
    port: u16,
    user: String,
    auth: Auth,
    /// Kullanıcının ekranda görüp onayladığı parmak izi. Yalnızca birebir aynıysa kaydedilir.
    accept_fingerprint: Option<String>,
}

#[derive(Clone)]
enum Sudo {
    Unknown,
    NotNeeded,
    NoPassword,
    Password(String),
}

struct Session {
    link: RwLock<Arc<Link>>,
    params: ConnectParams,
    sudo: Mutex<Sudo>,
    spare: Arc<StdMutex<Spare>>,
    exec_slots: Arc<Semaphore>,
    transfer_slots: Semaphore,
    pty_slots: Arc<Semaphore>,
}

impl Session {
    fn new(link: Link, params: ConnectParams) -> Self {
        Session {
            link: RwLock::new(Arc::new(link)),
            params: ConnectParams { accept_fingerprint: None, ..params },
            sudo: Mutex::new(Sudo::Unknown),
            spare: Arc::default(),
            exec_slots: Arc::new(Semaphore::new(EXEC_SLOTS)),
            transfer_slots: Semaphore::new(TRANSFER_SLOTS),
            pty_slots: Arc::new(Semaphore::new(PTY_SLOTS)),
        }
    }
}

/// Önceden açılmış, henüz komut almamış kanal. Sıradaki komut kanal açılmasını beklemez, bir gidiş geliş kazanır.
/// Sunucudaki oturum sınırını zorlamaz: açılırken boş bir komut yerini tutar ve kanal isteyen herkes önce bunu alır.
#[derive(Default)]
enum Spare {
    #[default]
    Empty,
    Opening(Weak<Link>),
    Ready(Weak<Link>, russh::Channel<client::Msg>),
    /// Sunucu fazladan kanala yer vermedi (düşük MaxSessions); bu bağlantıda bir daha denenmez.
    Refused(Weak<Link>),
}

enum PtyInput {
    Data(Vec<u8>),
    Resize(u32, u32),
}

/// Açık bir terminalin dışarıdan sürülen yanı.
struct Pty {
    input: mpsc::UnboundedSender<PtyInput>,
    control: Arc<PtyControl>,
}

#[derive(Default)]
struct PtyControl {
    /// Girdi kuyruğundan ayrı: karşı taraf girdiyi okumuyorken de kapatılabilmeli.
    close: Notify,
    backlog: AtomicUsize,
    drained: Notify,
}

impl PtyControl {
    fn seen(&self, bytes: usize) {
        self.backlog.update(Ordering::Relaxed, Ordering::Relaxed, |n| n.saturating_sub(bytes));
        self.drained.notify_one();
    }
}

#[derive(Default)]
pub struct Sessions {
    next: AtomicU64,
    sessions: RwLock<HashMap<u64, Arc<Session>>>,
    ptys: StdMutex<HashMap<u64, Pty>>,
    transfers: StdMutex<HashMap<String, Arc<Notify>>>,
}

impl Sessions {
    async fn get(&self, id: u64) -> Result<Arc<Session>> {
        self.sessions.read().await.get(&id).cloned().ok_or(AppError::Disconnected)
    }
    fn next_id(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }
}

// ---------------------------------------------------------------- bağlantı

type OnClose = Box<dyn Fn() + Send + Sync>;

/// Bağlantının koptuğunu bir kez haber verir. Yalnızca oturumun kullandığı bağlantı için kurulur:
/// başarısız bir denemenin ya da yerine yenisi geçmiş bağlantının ölümü kullanıcıyı ilgilendirmez.
struct Watch {
    armed: AtomicBool,
    closed: OnClose,
}

impl Watch {
    fn fire(&self) {
        if self.armed.swap(false, Ordering::SeqCst) {
            (self.closed)();
        }
    }
}

struct Link {
    handle: Handle<Client>,
    watch: Arc<Watch>,
}

impl Link {
    fn arm(&self) {
        self.watch.armed.store(true, Ordering::SeqCst);
        if self.handle.is_closed() {
            self.watch.fire();
        }
    }
    fn disarm(&self) {
        self.watch.armed.store(false, Ordering::SeqCst);
    }
}

struct Client {
    watch: Arc<Watch>,
    known: PathBuf,
    host: String,
    port: u16,
    accept: Option<String>,
    verdict: Arc<StdMutex<Option<AppError>>>,
}

fn known_hosts_file() -> Result<PathBuf> {
    if let Some(p) = std::env::var_os("TERDESK_KNOWN_HOSTS") {
        return Ok(p.into());
    }
    std::env::home_dir()
        .map(|h| h.join(".ssh").join("known_hosts"))
        .ok_or_else(|| AppError::other("Could not find the user folder"))
}

/// OpenSSH adları küçük harfle kaydeder; IPv6 adresi köşeli ayraçla da yazılabilir.
fn host_name(typed: &str) -> String {
    typed.trim().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase()
}

fn recorded_keys(host: &str, port: u16, file: &Path) -> Result<Vec<(usize, PublicKey)>> {
    let bad = |e: String| AppError::other(format!("Could not read known_hosts ({}): {e}", file.display()));
    // russh açılamayan dosyayı boş sayıyor; o zaman tanınan sunucu "ilk kez görülüyor" olurdu.
    match std::fs::File::open(file) {
        Ok(_) => known_host_keys_path(host, port, file).map_err(|e| bad(e.to_string())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(bad(e.to_string())),
    }
}

/// `@revoked` satırındaki anahtar, hangi sunucudan gelirse gelsin kabul edilmez.
fn is_revoked(key: &PublicKey, file: &Path) -> bool {
    let body = key.public_key_base64();
    std::fs::read_to_string(file).is_ok_and(|text| {
        text.lines().any(|l| l.starts_with("@revoked") && l.split_whitespace().any(|w| w == body))
    })
}

/// Sunucudan önce kayıtlı türde anahtar istenir, yoksa tanıdığımız sunucu kendini
/// kayıtta olmayan bir türle tanıtabilir.
fn key_order(recorded: &[(usize, PublicKey)]) -> Vec<Algorithm> {
    let mut order = Preferred::DEFAULT.key.into_owned();
    order.sort_by_key(|a| {
        !recorded.iter().any(|(_, k)| k.algorithm() == *a || (k.algorithm().is_rsa() && a.clone().is_rsa()))
    });
    order
}

impl Client {
    fn judge(&self, presented: &PublicKeyOrCertificate) -> Result<()> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = presented else {
            return Err(AppError::other(
                "The server identifies itself with a certificate. TerDesk can only verify plain keys for now.",
            ));
        };
        let file = &self.known;
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        if is_revoked(key, file) {
            return Err(AppError::other("This server key is marked as revoked (@revoked) in known_hosts."));
        }
        let recorded = recorded_keys(&self.host, self.port, file)?;
        if recorded.iter().any(|(_, k)| k.key_data() == key.key_data()) {
            return Ok(());
        }
        // Kaydı olan bir sunucu başka türde bir anahtar gösterse de bu ilk karşılaşma değildir.
        if let Some((line, _)) = recorded.first() {
            return Err(AppError::HostKeyChanged {
                fingerprint,
                line: *line,
                file: file.display().to_string(),
            });
        }
        if self.accept.as_deref() == Some(fingerprint.as_str()) {
            return learn_known_hosts_path(&self.host, self.port, key, file).map_err(AppError::other);
        }
        Err(AppError::UnknownHost { fingerprint, algorithm: key.algorithm().as_str().to_string() })
    }
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> std::result::Result<bool, Self::Error> {
        match self.judge(key) {
            Ok(()) => Ok(true),
            Err(e) => {
                *self.verdict.lock().unwrap() = Some(e);
                Ok(false)
            }
        }
    }
}

/// `disconnected` yerine düşürme kullanılır: russh, soketi kapatırken hata alırsa onu hiç çağırmıyor.
impl Drop for Client {
    fn drop(&mut self) {
        self.watch.fire();
    }
}

fn notifier(app: &AppHandle, id: u64) -> OnClose {
    let app = app.clone();
    Box::new(move || drop(app.emit("session-closed", id)))
}

/// Adın bütün adreslerini sırayla dener. Yanıt vermeyen bir adres (çoğu zaman çalışmayan IPv6)
/// bütün süreyi yiyip çalışan adrese sıra gelmesini engellemez.
async fn dial(addresses: Vec<SocketAddr>) -> Result<TcpStream> {
    let mut last = AppError::Network { message: "This name does not resolve to any address.".into() };
    let count = addresses.len();
    for (i, address) in addresses.into_iter().enumerate() {
        let limit = if i + 1 == count { CONNECT_TIMEOUT } else { ADDRESS_TIMEOUT };
        match tokio::time::timeout(limit, TcpStream::connect(address)).await {
            Ok(Ok(stream)) => return Ok(stream),
            Ok(Err(e)) => last = AppError::Network { message: e.to_string() },
            Err(_) => last = AppError::Timeout,
        }
    }
    Err(last)
}

async fn open(p: &ConnectParams, known: PathBuf, closed: OnClose) -> Result<Link> {
    let host = host_name(&p.host);
    let recorded = recorded_keys(&host, p.port, &known)?;
    let mut config = client::Config::default();
    config.keepalive_interval = Some(Duration::from_secs(15));
    config.keepalive_max = 3;
    config.preferred = Preferred { key: key_order(&recorded).into(), ..Preferred::DEFAULT };
    let config = Arc::new(config);
    let verdict = Arc::new(StdMutex::new(None));
    let watch = Arc::new(Watch { armed: AtomicBool::new(false), closed });
    let handler = Client {
        watch: watch.clone(),
        known,
        host: host.clone(),
        port: p.port,
        accept: p.accept_fingerprint.clone(),
        verdict: verdict.clone(),
    };
    let connecting = async {
        let addresses = tokio::net::lookup_host((host.as_str(), p.port))
            .await
            .map_err(|e| AppError::Network { message: e.to_string() })?;
        let stream = dial(addresses.collect()).await?;
        let _ = stream.set_nodelay(true);
        client::connect_stream(config, stream, handler).await.map_err(AppError::from)
    };
    let mut handle = match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
        Err(_) => return Err(AppError::Timeout),
        Ok(Ok(h)) => h,
        Ok(Err(e)) => {
            return Err(verdict
                .lock()
                .unwrap()
                .take()
                .unwrap_or(match e {
                    // Kendiliğinden yeniden denenmez: OpenSSH reddettiği her denemede bekleme süresini uzatır.
                    AppError::Disconnected => AppError::Network {
                        message: "The server closed the connection before sign-in. Too many failed attempts or too many connections at once can cause this; wait a minute and try again.".into(),
                    },
                    e => e,
                }));
        }
    };
    tokio::time::timeout(Duration::from_secs(30), authenticate(&mut handle, p))
        .await
        .map_err(|_| AppError::Timeout)??;
    Ok(Link { handle, watch })
}

async fn authenticate(handle: &mut Handle<Client>, p: &ConnectParams) -> Result<()> {
    let result = match &p.auth {
        Auth::Password { password } => {
            // Önce yöntemler sorulur. Yanlış parola iki yöntemle birden denenirse sunucuda iki hatalı
            // giriş sayılır ve fail2ban kullanıcıyı yarı sürede engeller.
            let offered = match handle.authenticate_none(&p.user).await? {
                AuthResult::Success => return Ok(()),
                AuthResult::Failure { remaining_methods, .. } => remaining_methods,
            };
            let has = |kind: MethodKind| offered.contains(&kind);
            if has(MethodKind::KeyboardInteractive) && !has(MethodKind::Password) {
                answer_prompts(handle, &p.user, password).await?
            } else {
                handle.authenticate_password(&p.user, password).await?
            }
        }
        Auth::Key { path, passphrase } => {
            let pass = passphrase.as_deref().filter(|s| !s.is_empty());
            let key = match russh::keys::load_secret_key(path, pass) {
                Ok(k) => k,
                Err(russh::keys::Error::KeyIsEncrypted) => return Err(AppError::PassphraseNeeded),
                Err(e) if pass.is_some() => {
                    return Err(AppError::Auth {
                        message: format!("Could not open the key, the passphrase may be wrong ({e})"),
                    });
                }
                Err(e) => {
                    return Err(AppError::Auth { message: format!("Could not read the key file: {e}") });
                }
            };
            let hash = handle.best_supported_rsa_hash().await?.flatten();
            handle
                .authenticate_publickey(&p.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?
        }
        Auth::Agent => return authenticate_with_agent(handle, &p.user).await,
    };
    describe(result)
}

fn second_step() -> AppError {
    AppError::Auth {
        message: "The server asks for a second verification step. TerDesk does not support this yet.".into(),
    }
}

/// Parolayı yalnızca soru-cevap (keyboard-interactive) ile alan sunucular. Parola tek bir soruya
/// yanıt olarak verilir; ikinci soru doğrulama kodudur, oraya parola yazılmaz.
async fn answer_prompts(handle: &mut Handle<Client>, user: &str, password: &str) -> Result<AuthResult> {
    let mut step = handle.authenticate_keyboard_interactive_start(user, None).await?;
    let mut given = false;
    loop {
        let answers = match step {
            KeyboardInteractiveAuthResponse::Success => return Ok(AuthResult::Success),
            KeyboardInteractiveAuthResponse::Failure { remaining_methods, partial_success } => {
                return Ok(AuthResult::Failure { remaining_methods, partial_success });
            }
            KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => match prompts.as_slice() {
                [] => vec![],
                [q] if !given && !q.echo => {
                    given = true;
                    vec![password.to_string()]
                }
                _ => return Err(second_step()),
            },
        };
        step = handle.authenticate_keyboard_interactive_respond(answers).await?;
    }
}

fn describe(result: AuthResult) -> Result<()> {
    match result {
        AuthResult::Success => Ok(()),
        AuthResult::Failure { partial_success: true, .. } => Err(second_step()),
        AuthResult::Failure { remaining_methods, .. } => {
            let methods: Vec<String> =
                remaining_methods.iter().map(|m| <&str>::from(m).to_string()).collect();
            Err(AppError::Auth {
                message: if methods.is_empty() {
                    "The server refused the sign-in and did not say which methods it accepts.".into()
                } else {
                    format!("The server refused the sign-in. Methods it accepts: {}", methods.join(", "))
                },
            })
        }
    }
}

async fn authenticate_with_agent(handle: &mut Handle<Client>, user: &str) -> Result<()> {
    #[cfg(windows)]
    let agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await;
    #[cfg(not(windows))]
    let agent = AgentClient::connect_env().await;
    let mut agent = agent.map_err(|_| AppError::Auth {
        message: "The SSH agent is not running. Start the \"OpenSSH Authentication Agent\" service in Windows Services."
            .into(),
    })?;
    let ids = agent.request_identities().await.map_err(AppError::other)?;
    if ids.is_empty() {
        return Err(AppError::Auth {
            message: "There are no keys in the SSH agent. Add your key with ssh-add.".into(),
        });
    }
    let hash = handle.best_supported_rsa_hash().await?.flatten();
    let mut last = Err(AppError::Auth { message: "The keys in the agent were not accepted.".into() });
    for identity in ids {
        let key = identity.public_key().into_owned();
        let hash = if key.algorithm().is_rsa() { hash } else { None };
        match handle.authenticate_publickey_with(user, key, hash, &mut agent).await {
            Ok(r) if r.success() => return Ok(()),
            Ok(r) => last = describe(r),
            Err(e) => last = Err(AppError::other(e)),
        }
    }
    last
}

#[tauri::command]
pub async fn connect(
    app: AppHandle,
    state: State<'_, Sessions>,
    params: ConnectParams,
) -> Result<u64> {
    let id = state.next_id();
    let link = open(&params, known_hosts_file()?, notifier(&app, id)).await?;
    let session = Arc::new(Session::new(link, params));
    state.sessions.write().await.insert(id, session.clone());
    session.link.read().await.arm();
    Ok(id)
}

/// Kopan bağlantıyı aynı bilgilerle, aynı oturum numarasıyla yeniden kurar.
#[tauri::command]
pub async fn reconnect(app: AppHandle, state: State<'_, Sessions>, session: u64) -> Result<()> {
    let s = state.get(session).await?;
    let link = Arc::new(open(&s.params, known_hosts_file()?, notifier(&app, session)).await?);
    *s.spare.lock().unwrap() = Spare::Empty;
    std::mem::replace(&mut *s.link.write().await, link.clone()).disarm();
    link.arm();
    Ok(())
}

#[tauri::command]
pub async fn disconnect(state: State<'_, Sessions>, session: u64) -> Result<()> {
    if let Some(s) = state.sessions.write().await.remove(&session) {
        let link = s.link.read().await.clone();
        link.disarm();
        let _ = link.handle.disconnect(russh::Disconnect::ByApplication, "", "").await;
    }
    Ok(())
}

// ---------------------------------------------------------------- komut çalıştırma

/// POSIX kabuğu için tek tırnaklama.
fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Komutu, kullanıcının kabuğu ne olursa olsun `sh` ile ve sabit bir dille çalışacak hale getirir.
/// Dönen ikinci değer, asıl girdiden önce gönderilecek baytlardır.
///
/// `limit` saniye sonra komutu sunucu kendisi bitirir. Kanalı kapatmak yetmez: girdi ya da çıktısıyla
/// ilgilenmeyen komut yaşamaya devam eder ve sshd'nin oturum hakkını (MaxSessions) sonsuza dek tutar.
fn wrap(command: &str, sudo: Option<&Sudo>, limit: Option<u64>) -> (String, Vec<u8>) {
    let limit = limit.map(|s| format!("timeout -k 10 {s} ")).unwrap_or_default();
    let plain = |c: &str| format!("env LC_ALL=C.UTF-8 {limit}sh -c {}", quote(c));
    let password = match sudo {
        None | Some(Sudo::NotNeeded | Sudo::Unknown) => {
            return (format!("echo {STDOUT_MARK}; {}", plain(command)), vec![]);
        }
        Some(Sudo::NoPassword) => None,
        Some(Sudo::Password(p)) => Some(p),
    };
    // -k önbelleği yok sayar, böylece sudo parolayı her seferinde ister. Yine de parola
    // satırını okumazsa (NOPASSWD kuralı) işaret satırına kadar olan kısım burada atılır;
    // parola hiçbir koşulda asıl komutun girdisine, yani bir dosyaya, karışmaz.
    // Çıktı işareti sudo'nun içinde: hiç gelmediyse komutu sudo çalıştırmamıştır.
    let script = format!(
        "while IFS= read -r terdesk_satir; do [ \"$terdesk_satir\" = '{STDIN_MARK}' ] && break; done\necho {STDOUT_MARK}\n{command}"
    );
    let mut head = vec![];
    if let Some(p) = password {
        head.extend_from_slice(p.as_bytes());
        head.push(b'\n');
    }
    head.extend_from_slice(STDIN_MARK.as_bytes());
    head.push(b'\n');
    (format!("sudo -S -k -p '' -- {}", plain(&script)), head)
}

enum Source {
    Bytes(Vec<u8>),
    File(tokio::fs::File),
    Folder(Pack),
}

enum Sink {
    Memory(Vec<u8>),
    File(tokio::fs::File),
}

struct Finished {
    code: u32,
    sink: Sink,
    stderr: Vec<u8>,
    /// Komut gerçekten çalışmaya başladı mı (çıktı işareti geldi mi)?
    started: bool,
}

/// Çıktı işaretine kadar geleni ayırır.
#[derive(Default)]
struct Preamble {
    held: Vec<u8>,
    over: bool,
}

impl Preamble {
    /// Asıl çıktının bu parçada başlayan kısmı.
    fn strip<'a>(&mut self, data: &'a [u8]) -> Cow<'a, [u8]> {
        if self.over {
            return data.into();
        }
        self.held.extend_from_slice(data);
        let mark = format!("{STDOUT_MARK}\n");
        match self.held.windows(mark.len()).position(|w| w == mark.as_bytes()) {
            Some(at) => {
                self.over = true;
                std::mem::take(&mut self.held).split_off(at + mark.len()).into()
            }
            None => Cow::Borrowed(&[]),
        }
    }
}

/// Bu bağlantının hazır kanalı. Sunucunun bu arada kapattığı kanal atılır.
async fn take_spare(spare: &StdMutex<Spare>, link: &Arc<Link>) -> Option<russh::Channel<client::Msg>> {
    let mut channel = {
        let mut spare = spare.lock().unwrap();
        match std::mem::take(&mut *spare) {
            Spare::Ready(of, channel) if of.ptr_eq(&Arc::downgrade(link)) => channel,
            Spare::Ready(..) => return None,
            other => {
                *spare = other;
                return None;
            }
        }
    };
    // Komut almamış kanala yalnızca kapandığı haberi gelebilir.
    let closed = std::future::poll_fn(|cx| Poll::Ready(pin!(channel.wait()).poll(cx).is_ready())).await;
    if closed {
        let _ = channel.close().await;
        return None;
    }
    Some(channel)
}

/// Sıradaki komut için arkada bir kanal açar. Bütün komut yerleri doluysa açmaz.
fn prepare_spare(session: &Session, link: &Arc<Link>) {
    let mut now = session.spare.lock().unwrap();
    match &*now {
        Spare::Ready(of, _) | Spare::Opening(of) | Spare::Refused(of) if of.ptr_eq(&Arc::downgrade(link)) => return,
        _ => {}
    }
    let Ok(slot) = session.exec_slots.clone().try_acquire_owned() else { return };
    *now = Spare::Opening(Arc::downgrade(link));
    let (spare, link) = (session.spare.clone(), link.clone());
    tokio::spawn(async move {
        let opened = link.handle.channel_open_session().await;
        let of = Arc::downgrade(&link);
        let mut now = spare.lock().unwrap();
        // Bu arada yeniden bağlanıldıysa kanal eskisinindir.
        if matches!(&*now, Spare::Opening(asked) if asked.ptr_eq(&of)) {
            *now = match opened {
                Ok(channel) => Spare::Ready(of, channel),
                Err(russh::Error::ChannelOpenFailure(_)) => Spare::Refused(of),
                Err(_) => Spare::Empty,
            };
        }
        // Yer ancak kanal hazır olunca bırakılır: sırada bekleyen komut onu alır, toplam sınırı aşmaz.
        drop(slot);
    });
}

/// Kanal açar. sshd biten kanalın yerini hemen boşaltmaz, bu yüzden "yer yok" yanıtında biraz beklenir.
/// Bekleyen vazgeçse bile açılan kanal kapatılır, yoksa sunucuda bir oturum hakkı boşuna tutulurdu.
async fn open_channel(session: &Session, link: Arc<Link>) -> Result<russh::Channel<client::Msg>> {
    if link.handle.is_closed() {
        return Err(AppError::Disconnected);
    }
    if let Some(ready) = take_spare(&session.spare, &link).await {
        return Ok(ready);
    }
    let spare = session.spare.clone();
    let (tx, rx) = oneshot::channel();
    tokio::spawn(async move {
        let mut pause = Duration::from_millis(25);
        let opened = loop {
            match link.handle.channel_open_session().await {
                Err(russh::Error::ChannelOpenFailure(_)) if pause < Duration::from_secs(3) && !tx.is_closed() => {
                    // Son boş yeri o sırada açılan hazır kanal almış olabilir.
                    if let Some(ready) = take_spare(&spare, &link).await {
                        break Ok(ready);
                    }
                    tokio::time::sleep(pause).await;
                    pause *= 2;
                }
                r => break r.map_err(AppError::from),
            }
        };
        if let Err(Ok(unwanted)) = tx.send(opened) {
            let _ = unwanted.close().await;
        }
    });
    rx.await.unwrap_or(Err(AppError::Disconnected))
}

/// Tek bir komutu baştan sona yürütür. Yazma ve okuma aynı anda ilerler, yoksa iki taraf
/// da dolu tamponda birbirini bekler. `stop` biterse (süre doldu, iptal edildi) kanal açıkça
/// kapatılır: russh, bırakılan kanalı kendiliğinden kapatmaz ve sunucudaki komut asılı kalırdı.
async fn run(
    session: &Session,
    remote: String,
    head: Vec<u8>,
    source: Source,
    mut sink: Sink,
    progress: impl Fn(u64),
    stop: impl Future<Output = AppError>,
) -> Result<Finished> {
    let mut stop = std::pin::pin!(stop);
    let link = session.link.read().await.clone();
    let channel = tokio::select! {
        c = open_channel(session, link.clone()) => c?,
        e = &mut stop => return Err(e),
    };
    prepare_spare(session, &link);
    let (mut reader, writer) = channel.split();
    let downloading = matches!(sink, Sink::File(_));

    let write = async {
        let sent: std::result::Result<(), AppError> = async {
            writer.exec(true, remote).await?;
            if !head.is_empty() {
                writer.data_bytes(head).await?;
            }
            match source {
                Source::Bytes(b) => {
                    for part in b.chunks(CHUNK) {
                        writer.data_bytes(part.to_vec()).await?;
                    }
                }
                Source::File(mut f) => {
                    let mut done = 0u64;
                    let mut buf = vec![0; CHUNK];
                    loop {
                        let n = f.read(&mut buf).await?;
                        if n == 0 {
                            break;
                        }
                        writer.data_bytes(buf[..n].to_vec()).await?;
                        done += n as u64;
                        progress(done);
                    }
                }
                Source::Folder(mut pack) => {
                    while let Some(part) = pack.parts.recv().await {
                        writer.data_bytes(part?).await?;
                        progress(pack.read.load(Ordering::Relaxed));
                    }
                }
            }
            writer.eof().await?;
            Ok(())
        }
        .await;
        // Yerel dosya okunamadıysa kanalı kapat; uzak taraf eksik veriyi boyutundan anlar.
        if sent.is_err() {
            let _ = writer.close().await;
        }
        match sent {
            Err(AppError::Other { message }) => AppError::Other { message },
            // Komut girdiyi beklemeden bitmiş olabilir: sonucu okuyan taraf belirler.
            _ => std::future::pending().await,
        }
    };

    let read = async {
        let mut code = None;
        let mut stderr = vec![];
        let mut done = 0u64;
        let mut preamble = Preamble::default();
        while let Some(msg) = reader.wait().await {
            match msg {
                ChannelMsg::Data { data } => {
                    let data = preamble.strip(&data);
                    done += data.len() as u64;
                    match &mut sink {
                        Sink::Memory(out) => {
                            if out.len() + data.len() + preamble.held.len() > MAX_OUTPUT {
                                return Err(AppError::other("The command's output is too large (over 32 MB)."));
                            }
                            out.extend_from_slice(&data);
                        }
                        Sink::File(f) => f.write_all(&data).await?,
                    }
                    if downloading {
                        progress(done);
                    }
                }
                ChannelMsg::ExtendedData { data, .. } if stderr.len() < 64 * 1024 => {
                    stderr.extend_from_slice(&data)
                }
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                ChannelMsg::ExitSignal { .. } => code = Some(128),
                ChannelMsg::Failure => {
                    return Err(AppError::other("The server does not allow running commands."));
                }
                _ => {}
            }
        }
        // Çıkış kodu gelmeden kapandıysa bağlantı kopmuştur; başarı sayılamaz.
        let Some(code) = code else {
            // Kanal, bağlantının kapandığı kesinleşmeden hemen önce bitmiş görünebilir.
            for _ in 0..20 {
                if link.handle.is_closed() {
                    return Err(AppError::Disconnected);
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            return Err(AppError::other("The command was cut off on the server without a result."));
        };
        // İşaret hiç gelmediyse komut da çalışmamıştır (nologin gibi); yazılan, nedenini söyler.
        if let (Sink::Memory(out), false) = (&mut sink, preamble.over) {
            *out = preamble.held;
        }
        if let Sink::File(f) = &mut sink {
            f.flush().await?;
        }
        Ok((code, stderr, preamble.over))
    };

    let outcome = tokio::select! {
        r = read => r,
        e = write => Err(e),
        e = &mut stop => Err(e),
    };
    if outcome.is_err() {
        // Ağ donmuşsa bu da bekler; vazgeçen kullanıcı onunla birlikte beklememeli.
        tokio::spawn(async move { drop(writer.close().await) });
    }
    let (code, stderr, started) = outcome?;
    Ok(Finished { code, sink, stderr, started })
}

async fn after(limit: Duration) -> AppError {
    tokio::time::sleep(limit).await;
    AppError::Timeout
}

async fn sudo_for(session: &Session, wanted: bool) -> Result<Option<Sudo>> {
    if !wanted {
        return Ok(None);
    }
    match session.sudo.lock().await.clone() {
        Sudo::Unknown => Err(AppError::SudoRequired),
        ready => Ok(Some(ready)),
    }
}

/// sudo komutu başlatmadıysa parola artık geçersiz olabilir (sunucuda değiştirilmiş). Öyleyse unutulur ki
/// yeniden sorulsun; yoksa her komut yanlış parolayla dener ve hesap kilitlenir.
async fn check_sudo(session: &Session, sudo: Option<&Sudo>, done: &Finished) -> Result<()> {
    if done.started || done.code == 0 {
        return Ok(());
    }
    let still = match sudo {
        Some(Sudo::Password(p)) => sudo_accepts(session, p).await? == 0,
        Some(Sudo::NoPassword) => quiet(session, "sudo -k -n true", vec![]).await? == 0,
        _ => true,
    };
    if still {
        return Ok(());
    }
    *session.sudo.lock().await = Sudo::Unknown;
    Err(AppError::SudoRequired)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecResult {
    code: u32,
    stdout: String,
    stderr: String,
    /// Çıktı UTF-8 değildi, yani `stdout` birebir aynısı değil. Düzenleyici bunu kaydetmemeli.
    lossy: bool,
}

#[tauri::command]
pub async fn exec(
    state: State<'_, Sessions>,
    session: u64,
    command: String,
    sudo: bool,
    stdin: Option<String>,
    timeout_secs: Option<u64>,
) -> Result<ExecResult> {
    let s = state.get(session).await?;
    execute(&s, &command, sudo, stdin.unwrap_or_default(), timeout_secs.unwrap_or(30)).await
}

async fn execute(s: &Session, command: &str, sudo: bool, stdin: String, secs: u64) -> Result<ExecResult> {
    let sudo = sudo_for(s, sudo).await?;
    let slot = s.exec_slots.acquire().await.map_err(AppError::other)?;
    let (remote, head) = wrap(command, sudo.as_ref(), Some(secs));
    let source = Source::Bytes(stdin.into_bytes());
    let limit = after(Duration::from_secs(secs));
    let done = run(s, remote, head, source, Sink::Memory(vec![]), |_| {}, limit).await?;
    drop(slot);
    check_sudo(s, sudo.as_ref(), &done).await?;
    let Sink::Memory(out) = done.sink else { unreachable!() };
    let (stdout, lossy) = match String::from_utf8(out) {
        Ok(t) => (t, false),
        Err(e) => (String::from_utf8_lossy(e.as_bytes()).into_owned(), true),
    };
    Ok(ExecResult {
        code: done.code,
        stdout,
        stderr: String::from_utf8_lossy(&done.stderr).into_owned(),
        lossy,
    })
}

// ---------------------------------------------------------------- yönetici yetkisi

async fn quiet(s: &Session, remote: &str, stdin: Vec<u8>) -> Result<u32> {
    let _slot = s.exec_slots.acquire().await.map_err(AppError::other)?;
    let limit = after(Duration::from_secs(20));
    let source = Source::Bytes(stdin);
    Ok(run(s, remote.into(), vec![], source, Sink::Memory(vec![]), |_| {}, limit).await?.code)
}

async fn sudo_accepts(s: &Session, password: &str) -> Result<u32> {
    quiet(s, "sudo -S -k -p '' true", format!("{password}\n").into_bytes()).await
}

/// Parola gerekmiyorsa nedeni. İki soru tek komutta sorulur ki uzak sunucuda iki kez beklenmesin.
async fn ask_sudo(s: &Session) -> Result<Option<Sudo>> {
    let ask = "test \"$(id -u)\" = 0 && exit 10; sudo -k -n true && exit 11; exit 12";
    Ok(match quiet(s, &format!("sh -c {}", quote(ask)), vec![]).await? {
        10 => Some(Sudo::NotNeeded),
        11 => Some(Sudo::NoPassword),
        _ => None,
    })
}

/// true: yönetici komutları parola sormadan çalıştırılabilir durumda.
#[tauri::command]
pub async fn sudo_status(state: State<'_, Sessions>, session: u64) -> Result<bool> {
    let s = state.get(session).await?;
    if !matches!(*s.sudo.lock().await, Sudo::Unknown) {
        return Ok(true);
    }
    let Some(found) = ask_sudo(&s).await? else { return Ok(false) };
    *s.sudo.lock().await = found;
    Ok(true)
}

#[tauri::command]
pub async fn sudo_unlock(state: State<'_, Sessions>, session: u64, password: String) -> Result<()> {
    let s = state.get(session).await?;
    match sudo_accepts(&s, &password).await? {
        0 => {
            *s.sudo.lock().await = Sudo::Password(password);
            Ok(())
        }
        127 => Err(AppError::other("sudo is not installed on this server.")),
        _ => Err(AppError::SudoWrong),
    }
}

#[tauri::command]
pub async fn sudo_lock(state: State<'_, Sessions>, session: u64) -> Result<()> {
    *state.get(session).await?.sudo.lock().await = Sudo::Unknown;
    Ok(())
}

// ---------------------------------------------------------------- dosya aktarımı

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    id: &'a str,
    done: u64,
}

fn reporter<'a>(app: &'a AppHandle, id: &'a str) -> impl Fn(u64) + 'a {
    let last = StdMutex::new(std::time::Instant::now() - Duration::from_secs(1));
    move |done| {
        let mut last = last.lock().unwrap();
        if last.elapsed() >= Duration::from_millis(100) {
            *last = std::time::Instant::now();
            let _ = app.emit("transfer-progress", Progress { id, done });
        }
    }
}

/// Kayıtlı aktarım. Düşünce listeden çıkar; `cancelled` iptal düğmesine basılınca biter.
struct Transfer {
    app: AppHandle,
    id: String,
    stop: Arc<Notify>,
}

impl Transfer {
    fn new(app: &AppHandle, id: &str) -> Self {
        let stop = Arc::new(Notify::new());
        app.state::<Sessions>().transfers.lock().unwrap().insert(id.into(), stop.clone());
        Transfer { app: app.clone(), id: id.into(), stop }
    }
    async fn cancelled(&self) -> AppError {
        self.stop.notified().await;
        AppError::Cancelled
    }
    /// Aktarımlar tek tek yürür; sırada beklerken de iptal edilebilir.
    async fn turn<'s>(&self, session: &'s Session) -> Result<tokio::sync::SemaphorePermit<'s>> {
        tokio::select! {
            p = session.transfer_slots.acquire() => p.map_err(AppError::other),
            e = self.cancelled() => Err(e),
        }
    }
}

impl Drop for Transfer {
    fn drop(&mut self) {
        self.app.state::<Sessions>().transfers.lock().unwrap().remove(&self.id);
    }
}

fn check(done: &Finished) -> Result<()> {
    if done.code == 0 && done.started {
        return Ok(());
    }
    let text = String::from_utf8_lossy(&done.stderr).trim().to_string();
    Err(AppError::other(if text.is_empty() {
        format!("The command ended with code {}.", done.code)
    } else {
        text
    }))
}

/// Yerel dosyayı komutun girdisine akıtır. Boyut denetimini komutun kendisi yapar.
#[tauri::command]
pub async fn upload(
    app: AppHandle,
    state: State<'_, Sessions>,
    session: u64,
    id: String,
    local_path: String,
    command: String,
    sudo: bool,
) -> Result<()> {
    let file = async || Ok(Source::File(tokio::fs::File::open(&local_path).await?));
    send(&app, &*state.get(session).await?, &id, &command, sudo, file).await
}

/// Klasörün seçilen dosyalarını tek bir sıkıştırılmış arşiv olarak komutun girdisine akıtır.
/// Yarıda kesilen arşivi sunucudaki `tar` reddeder.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn upload_folder(
    app: AppHandle,
    state: State<'_, Sessions>,
    session: u64,
    id: String,
    local_path: String,
    files: Vec<String>,
    command: String,
    sudo: bool,
) -> Result<()> {
    let folder = async || Ok(Source::Folder(pack(local_path.into(), files)));
    send(&app, &*state.get(session).await?, &id, &command, sudo, folder).await
}

/// `source` sıra gelince açılır: bekleyen bir aktarım dosyaları tutmaz.
async fn send(
    app: &AppHandle,
    s: &Session,
    id: &str,
    command: &str,
    sudo: bool,
    source: impl AsyncFnOnce() -> Result<Source>,
) -> Result<()> {
    let sudo = sudo_for(s, sudo).await?;
    let job = Transfer::new(app, id);
    let _slot = job.turn(s).await?;
    let (remote, head) = wrap(command, sudo.as_ref(), None);
    let report = reporter(app, id);
    let done = run(s, remote, head, source().await?, Sink::Memory(vec![]), report, job.cancelled()).await?;
    check_sudo(s, sudo.as_ref(), &done).await?;
    check(&done)
}

/// Komutun çıktısını yerel dosyaya akıtır. Yarım kalan indirme asıl dosyanın yerine geçmez.
#[tauri::command]
pub async fn download(
    app: AppHandle,
    state: State<'_, Sessions>,
    session: u64,
    id: String,
    local_path: String,
    command: String,
    sudo: bool,
) -> Result<()> {
    let s = state.get(session).await?;
    let sudo = sudo_for(&s, sudo).await?;
    let part = PathBuf::from(format!("{local_path}.terdesk-yarim"));
    let job = Transfer::new(&app, &id);
    let _slot = job.turn(&s).await?;
    let work = async {
        let file = tokio::fs::File::create(&part).await?;
        let (remote, head) = wrap(&command, sudo.as_ref(), None);
        let report = reporter(&app, &id);
        let empty = Source::Bytes(vec![]);
        let done = run(&s, remote, head, empty, Sink::File(file), report, job.cancelled()).await?;
        check_sudo(&s, sudo.as_ref(), &done).await?;
        check(&done)?;
        drop(done);
        tokio::fs::rename(&part, &local_path).await?;
        Ok(())
    };
    let result: Result<()> = work.await;
    if result.is_err() {
        let _ = tokio::fs::remove_file(&part).await;
    }
    result
}

#[tauri::command]
pub fn cancel_transfer(state: State<'_, Sessions>, id: String) {
    if let Some(stop) = state.transfers.lock().unwrap().get(&id) {
        stop.notify_one();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFile {
    path: String,
    name: String,
    size: u64,
    is_dir: bool,
}

/// Bırakılan ya da seçilen yerel dosyaların adı ve boyutu.
#[tauri::command]
pub fn local_file_info(paths: Vec<String>) -> Result<Vec<LocalFile>> {
    paths
        .into_iter()
        .map(|path| {
            let meta = std::fs::metadata(&path)?;
            let name = std::path::Path::new(&path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            Ok(LocalFile { name, size: meta.len(), is_dir: meta.is_dir(), path })
        })
        .collect()
}

/// Sunucuda çalışan sitenin kapısına bu bilgisayardan ulaşılıyor mu? Arada güvenlik duvarı olabilir.
#[tauri::command]
pub async fn can_reach(host: String, port: u16) -> bool {
    let open = TcpStream::connect((host_name(&host), port));
    tokio::time::timeout(ADDRESS_TIMEOUT, open).await.is_ok_and(|r| r.is_ok())
}

/// Siteyi tarayıcıda açar. Yalnızca web adresleri; başka bir şema bir programı başlatabilirdi.
#[tauri::command]
pub fn open_site(app: AppHandle, url: String) -> Result<()> {
    let ok = reqwest::Url::parse(&url).is_ok_and(|u| matches!(u.scheme(), "http" | "https"));
    if !ok {
        return Err(AppError::other("This is not a web address."));
    }
    app.opener().open_url(url, None::<&str>).map_err(AppError::other)
}

// ---------------------------------------------------------------- terminal

#[tauri::command]
pub async fn pty_open(
    app: AppHandle,
    state: State<'_, Sessions>,
    session: u64,
    cols: u32,
    rows: u32,
    command: Option<String>,
    output: IpcChannel<InvokeResponseBody>,
) -> Result<u64> {
    let s = state.get(session).await?;
    let (channel, slot) = start_pty(&s, cols, rows, command).await?;
    let id = state.next_id();
    let (input, rx) = mpsc::unbounded_channel();
    let control = Arc::new(PtyControl::default());
    state.ptys.lock().unwrap().insert(id, Pty { input, control: control.clone() });
    tauri::async_runtime::spawn(async move {
        let code = pump_pty(channel, rx, &control, &output, slot).await;
        app.state::<Sessions>().ptys.lock().unwrap().remove(&id);
        let _ = output.send(InvokeResponseBody::Json(serde_json::json!({ "exit": code }).to_string()));
    });
    Ok(id)
}

async fn start_pty(
    s: &Session,
    cols: u32,
    rows: u32,
    command: Option<String>,
) -> Result<(russh::Channel<client::Msg>, OwnedSemaphorePermit)> {
    let slot = s.pty_slots.clone().try_acquire_owned().map_err(|_| {
        AppError::other(format!("At most {PTY_SLOTS} terminals can be open at once. Close one and try again."))
    })?;
    let link = s.link.read().await.clone();
    let start = async {
        let channel = open_channel(s, link).await?;
        channel.request_pty(false, "xterm-256color", cols, rows, 0, 0, &[]).await?;
        match command {
            Some(c) => channel.exec(true, format!("sh -c {}", quote(&c))).await?,
            None => channel.request_shell(true).await?,
        }
        Ok::<_, AppError>(channel)
    };
    let channel = tokio::time::timeout(CONNECT_TIMEOUT, start).await.map_err(|_| AppError::Timeout)??;
    Ok((channel, slot))
}

async fn pump_pty(
    channel: russh::Channel<client::Msg>,
    mut input: mpsc::UnboundedReceiver<PtyInput>,
    control: &PtyControl,
    output: &IpcChannel<InvokeResponseBody>,
    _slot: OwnedSemaphorePermit,
) -> Option<u32> {
    let (mut reader, writer) = channel.split();
    let write = async {
        while let Some(m) = input.recv().await {
            let ok = match m {
                PtyInput::Data(d) => writer.data_bytes(d).await,
                PtyInput::Resize(c, r) => writer.window_change(c, r, 0, 0).await,
            };
            if ok.is_err() {
                break;
            }
        }
    };
    let read = async {
        let mut code = None;
        while let Some(msg) = reader.wait().await {
            match msg {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    // Arayüz yetişemiyorsa beklenir. Okunmayan kanal yalnızca kendi göndericisini
                    // durdurur; bu olmazsa `yes` gibi bir komut belleği doldurur ve Ctrl+C gecikir.
                    control.backlog.fetch_add(data.len(), Ordering::Relaxed);
                    let _ = output.send(InvokeResponseBody::Raw(data.to_vec()));
                    while control.backlog.load(Ordering::Relaxed) > PTY_BACKLOG {
                        control.drained.notified().await;
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                _ => {}
            }
        }
        code
    };
    let code = tokio::select! {
        code = read => code,
        _ = write => None,
        _ = control.close.notified() => None,
    };
    tokio::spawn(async move { drop(writer.close().await) });
    code
}

// Bunlar bilerek eşzamanlı (async değil): tuş vuruşları geldiği sırayla kuyruğa girmeli.

fn send_pty(state: &Sessions, id: u64, m: PtyInput) {
    if let Some(pty) = state.ptys.lock().unwrap().get(&id) {
        let _ = pty.input.send(m);
    }
}

#[tauri::command]
pub fn pty_write(state: State<'_, Sessions>, id: u64, data: String) {
    send_pty(&state, id, PtyInput::Data(data.into_bytes()));
}

#[tauri::command]
pub fn pty_resize(state: State<'_, Sessions>, id: u64, cols: u32, rows: u32) {
    send_pty(&state, id, PtyInput::Resize(cols, rows));
}

#[tauri::command]
pub fn pty_close(state: State<'_, Sessions>, id: u64) {
    if let Some(pty) = state.ptys.lock().unwrap().get(&id) {
        pty.control.close.notify_one();
    }
}

/// Arayüz bu kadar baytı ekrana işledi.
#[tauri::command]
pub fn pty_ack(state: State<'_, Sessions>, id: u64, bytes: usize) {
    if let Some(pty) = state.ptys.lock().unwrap().get(&id) {
        pty.control.seen(bytes);
    }
}

#[cfg(test)]
#[path = "ssh_canli.rs"]
mod canli;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_survives_single_quotes() {
        assert_eq!(quote("tek'tırnak $HOME"), r"'tek'\''tırnak $HOME'");
    }

    #[test]
    fn output_starts_after_the_mark_even_when_split() {
        let mut p = Preamble::default();
        assert!(p.strip(b"HOS GELDIN\n--terdesk-").is_empty());
        assert_eq!(&*p.strip(b"cikti--\nbir"), b"bir");
        assert_eq!(&*p.strip(b"--terdesk-cikti--\n"), b"--terdesk-cikti--\n");
    }

    #[test]
    fn host_names_match_the_way_openssh_records_them() {
        assert_eq!(host_name(" Sunucu.Ornek.COM "), "sunucu.ornek.com");
        assert_eq!(host_name("[2001:DB8::1]"), "2001:db8::1");
    }

    #[test]
    fn revoked_keys_are_recognised() {
        let body = "AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ";
        let key = russh::keys::parse_public_key_base64(body).unwrap();
        let file = std::env::temp_dir().join(format!("terdesk-revoked-{}", std::process::id()));
        std::fs::write(&file, format!("web ssh-ed25519 {body}\n")).unwrap();
        assert!(!is_revoked(&key, &file));
        std::fs::write(&file, format!("@revoked * ssh-ed25519 {body}\r\n")).unwrap();
        assert!(is_revoked(&key, &file));
        std::fs::remove_file(file).unwrap();
    }

    /// Çalışmayan bir IPv6 kaydı, çalışan adrese ulaşmayı engellememeli.
    #[tokio::test]
    async fn a_dead_address_does_not_hide_a_working_one() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dead = "10.255.255.1:22".parse().unwrap();
        let start = std::time::Instant::now();
        assert!(dial(vec![dead, l.local_addr().unwrap()]).await.is_ok());
        assert!(start.elapsed() < Duration::from_secs(6));
    }

    #[test]
    fn plain_command_sends_nothing_extra() {
        let (cmd, head) = wrap("ls", None, None);
        assert_eq!(cmd, format!("echo {STDOUT_MARK}; env LC_ALL=C.UTF-8 sh -c 'ls'"));
        assert!(head.is_empty());
        assert!(wrap("ls", None, Some(30)).0.ends_with("timeout -k 10 30 sh -c 'ls'"));
        // root kullanıcıda sudo kullanılmaz
        assert_eq!(wrap("ls", Some(&Sudo::NotNeeded), None).0, cmd);
    }

    #[test]
    fn sudo_password_goes_to_stdin_never_to_the_command_line() {
        let (cmd, head) = wrap("cat > /etc/x", Some(&Sudo::Password("gizli".into())), None);
        assert!(!cmd.contains("gizli"));
        assert_eq!(head, format!("gizli\n{STDIN_MARK}\n").into_bytes());
        let (_, head) = wrap("cat > /etc/x", Some(&Sudo::NoPassword), None);
        assert_eq!(head, format!("{STDIN_MARK}\n").into_bytes());
    }
}
