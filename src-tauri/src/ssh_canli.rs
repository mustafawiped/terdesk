//! Gerçek bir sshd'ye karşı bağlantı testleri. Önce `dev/test-server/baslat.ps1` ile sunucuyu aç, sonra:
//! `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=4`
//! Hepsi birden bağlanırsa sunucu, girişi bitmemiş 10 bağlantıdan sonrasını rastgele reddeder (MaxStartups).

use std::{
    process::Command,
    sync::LazyLock,
    time::Instant,
};

use tokio::net::{TcpListener, TcpStream};

use super::*;

static PORT: LazyLock<u16> = LazyLock::new(|| env("TERDESK_TEST_PORT", "2299").parse().unwrap());

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.into())
}

/// Başka bir Ubuntu sürümünde denemek için kapsayıcı ve kapı ortamdan değiştirilebilir.
fn server_box() -> String {
    env("TERDESK_TEST_BOX", "terdesk-test")
}

fn password(port: u16, password: &str) -> ConnectParams {
    ConnectParams {
        host: "127.0.0.1".into(),
        port,
        user: "deneme".into(),
        auth: Auth::Password { password: password.into() },
        accept_fingerprint: None,
    }
}

/// Test bitince, başarısız olsa bile, silinen geçici dosya.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        Self(std::env::temp_dir().join(format!("terdesk-canli-{}-{name}", std::process::id())))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn docker(script: &str) -> String {
    let out = Command::new("docker").args(["exec", &server_box(), "sh", "-c", script]).output().unwrap();
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// Bir kez sorulur: giriş yapmadan kopan her bağlantı OpenSSH 10'da ceza puanı yazdırır.
async fn fingerprint() -> String {
    static KNOWN: tokio::sync::OnceCell<String> = tokio::sync::OnceCell::const_new();
    let ask = async || match open(&password(*PORT, "x"), Scratch::new("parmak").0.clone(), Box::new(|| {})).await.err() {
        Some(AppError::UnknownHost { fingerprint, .. }) => fingerprint,
        other => panic!("parmak izi beklenirken: {other:?}"),
    };
    KNOWN.get_or_init(ask).await.clone()
}

async fn login(port: u16, name: &str, closed: OnClose) -> Session {
    let mut p = password(port, "terdesk-deneme");
    p.accept_fingerprint = Some(fingerprint().await);
    let link = open(&p, Scratch::new(name).0.clone(), closed).await.unwrap();
    link.arm();
    Session::new(link, p)
}

/// Sunucuyla aramızdaki ağ: istenince bütün baytları yutar (kablo çekilmiş gibi) ya da bağlantıyı RST ile keser.
struct Net {
    port: u16,
    frozen: Arc<AtomicBool>,
    reset: Arc<Notify>,
}

async fn net() -> Net {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (frozen, reset) = (Arc::new(AtomicBool::new(false)), Arc::new(Notify::new()));
    let (f, r) = (frozen.clone(), reset.clone());
    tokio::spawn(async move {
        while let Ok((near, _)) = listener.accept().await {
            let far = TcpStream::connect(("127.0.0.1", *PORT)).await.unwrap();
            let (f, r) = (f.clone(), r.clone());
            tokio::spawn(async move {
                let (mut a, mut b) = (vec![0; 65536], vec![0; 65536]);
                loop {
                    let thawed = async {
                        while f.load(Ordering::Relaxed) {
                            tokio::time::sleep(Duration::from_millis(20)).await;
                        }
                    };
                    tokio::select! {
                        _ = r.notified() => {
                            #[allow(deprecated)]
                            near.set_linger(Some(Duration::ZERO)).unwrap();
                            return;
                        }
                        done = async {
                            thawed.await;
                            tokio::select! {
                                _ = near.readable() => match near.try_read(&mut a) {
                                    Ok(0) => true,
                                    Ok(n) => push(&far, &a[..n]).await,
                                    Err(_) => false,
                                },
                                _ = far.readable() => match far.try_read(&mut b) {
                                    Ok(0) => true,
                                    Ok(n) => push(&near, &b[..n]).await,
                                    Err(_) => false,
                                },
                            }
                        } => if done { return },
                    }
                }
            });
        }
    });
    Net { port, frozen, reset }
}

async fn push(to: &TcpStream, mut bytes: &[u8]) -> bool {
    while !bytes.is_empty() {
        if to.writable().await.is_err() {
            return true;
        }
        match to.try_write(bytes) {
            Ok(n) => bytes = &bytes[n..],
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {}
            Err(_) => return true,
        }
    }
    false
}

async fn soon(what: impl Fn() -> bool) -> bool {
    for _ in 0..100 {
        if what() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    false
}

/// Kayıtlı sunucu başka türde bir anahtarla karşımıza çıkarsa bu "ilk bağlantı" değildir: araya girilmiş olabilir.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn another_key_type_from_a_known_host_is_a_changed_identity() {
    let file = Scratch::new("tur");
    let p384 = docker("rm -f /tmp/k*; ssh-keygen -q -t ecdsa -b 384 -N '' -f /tmp/k && cut -d' ' -f1,2 /tmp/k.pub");
    std::fs::write(&file.0, format!("[127.0.0.1]:{} {p384}", *PORT)).unwrap();
    let e = open(&password(*PORT, "terdesk-deneme"), file.0.clone(), Box::new(|| {})).await.err();
    assert!(matches!(e, Some(AppError::HostKeyChanged { .. })), "{e:?}");
}

/// Kayıtlı anahtar sunucuda hâlâ varsa, sunucu önce başka bir tür önerse bile sorunsuz bağlanılmalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn the_recorded_key_type_is_asked_for_first() {
    let file = Scratch::new("rsa");
    let rsa = docker("cut -d' ' -f1,2 /etc/ssh/ssh_host_rsa_key.pub");
    std::fs::write(&file.0, format!("[127.0.0.1]:{} {rsa}", *PORT)).unwrap();
    let r = open(&password(*PORT, "terdesk-deneme"), file.0.clone(), Box::new(|| {})).await;
    assert!(r.is_ok(), "{:?}", r.err());
}

/// Tek yanlış parola sunucuda tek hatalı deneme sayılmalı; fazlası fail2ban'e erken yakalatır.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn one_wrong_password_is_one_failed_attempt() {
    let mut p = password(*PORT, "yanlis");
    p.user = "deneme".into();
    p.accept_fingerprint = Some(fingerprint().await);
    docker("echo 'LogLevel DEBUG1' > /etc/ssh/sshd_config.d/zz-log.conf; systemctl reload ssh; sleep 1");
    let e = open(&p, Scratch::new("yanlis").0.clone(), Box::new(|| {})).await.err();
    assert!(matches!(e, Some(AppError::Auth { .. })), "{e:?}");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let log = docker("journalctl -u ssh -n 400 --no-pager -o cat | grep -E 'userauth-request for user deneme .* method (password|keyboard-interactive)' | tail -5; rm /etc/ssh/sshd_config.d/zz-log.conf; systemctl reload ssh");
    let tries = log.lines().filter(|l| !l.contains("failures 0")).count();
    assert!(!log.contains("keyboard-interactive"), "gereksiz ikinci deneme ({tries}):\n{log}");
}

/// Süre sınırı kanal açılırken de geçerli olmalı: ağ gidince komut dakikalarca asılı kalmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn the_time_limit_covers_opening_the_channel() {
    let net = net().await;
    let s = login(net.port, "donuk", Box::new(|| {})).await;
    assert_eq!(execute(&s, "echo bir", false, String::new(), 5).await.unwrap().stdout, "bir\n");
    net.frozen.store(true, Ordering::Relaxed);
    let start = Instant::now();
    let r = tokio::time::timeout(Duration::from_secs(8), execute(&s, "echo iki", false, String::new(), 2)).await;
    assert!(matches!(r, Ok(Err(AppError::Timeout))), "{:?} sonra hâlâ yanıt yok", start.elapsed());
    // Ağ geri gelince bekleyen kanal sunucuda açık kalmamalı, oturum da çalışmaya devam etmeli.
    net.frozen.store(false, Ordering::Relaxed);
    assert_eq!(execute(&s, "echo uc", false, String::new(), 5).await.unwrap().stdout, "uc\n");
}

/// Süresi dolan komutlar sunucuda yaşamaya devam ederse sshd'nin oturum hakkı (MaxSessions) biter.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn timed_out_commands_do_not_use_up_the_sessions() {
    docker("pkill -f '^sleep 4321'");
    let s = login(*PORT, "asili", Box::new(|| {})).await;
    for _ in 0..3 {
        let hung = || execute(&s, "sleep 4321", false, String::new(), 1);
        let (a, b, c, d) = tokio::join!(hung(), hung(), hung(), hung());
        for r in [a, b, c, d] {
            assert!(matches!(r, Err(AppError::Timeout)), "{:?}", r.err());
        }
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let left = docker("pgrep -fc '^sleep 4321'");
    let r = execute(&s, "echo ok", false, String::new(), 5).await;
    docker("pkill -f '^sleep 4321'");
    assert!(r.is_ok(), "{left} asılı komut kaldı, yeni komut: {:?}", r.err());
    assert_eq!(left.trim(), "0");
}

/// Karşı taraf bağlantıyı RST ile keserse de koptuğu haber verilmeli.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_reset_connection_is_reported_once() {
    let net = net().await;
    let count = Arc::new(AtomicUsize::new(0));
    let c = count.clone();
    let s = login(net.port, "rst", Box::new(move || { c.fetch_add(1, Ordering::Relaxed); })).await;
    net.reset.notify_waiters();
    assert!(soon(|| count.load(Ordering::Relaxed) == 1).await, "kopma hiç bildirilmedi");
    assert!(matches!(execute(&s, "true", false, String::new(), 5).await, Err(AppError::Disconnected)));
}

/// Başarısız denemeler ve yerine yenisi geçen bağlantı "koptu" diye haber vermemeli.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn only_the_connection_in_use_reports_its_end() {
    let count = Arc::new(AtomicUsize::new(0));
    let c = count.clone();
    let mut p = password(*PORT, "yanlis");
    p.accept_fingerprint = Some(fingerprint().await);
    assert!(open(&p, Scratch::new("olu").0.clone(), Box::new(move || { c.fetch_add(1, Ordering::Relaxed); })).await.is_err());
    let c = count.clone();
    let s = login(*PORT, "eski", Box::new(move || { c.fetch_add(1, Ordering::Relaxed); })).await;
    s.link.read().await.disarm();
    drop(s);
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(count.load(Ordering::Relaxed), 0);
}

/// Ağ donmuşken süren aktarımı iptal etmek hemen sonuç vermeli.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_transfer_can_be_cancelled_on_a_dead_network() {
    let net = net().await;
    let s = login(net.port, "iptal", Box::new(|| {})).await;
    let zeros = Source::Bytes(vec![0; 64 * 1024 * 1024]);
    let frozen = net.frozen.clone();
    let start = Instant::now();
    let stop = async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        frozen.store(true, Ordering::Relaxed);
        tokio::time::sleep(Duration::from_secs(1)).await;
        AppError::Cancelled
    };
    let r = run(&s, wrap("cat >/dev/null", None, None).0, vec![], zeros, Sink::Memory(vec![]), |_| {}, stop).await;
    assert!(matches!(r, Err(AppError::Cancelled)), "{:?}", r.err());
    assert!(start.elapsed() < Duration::from_secs(3), "{:?}", start.elapsed());
}

/// sudo parolası sunucuda değiştiyse eskisi unutulup yeniden sorulmalı; sudo'nun reddi komut hatası sanılmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_changed_sudo_password_is_asked_again() {
    docker("id degisen >/dev/null 2>&1 || useradd -m -s /bin/bash -G sudo degisen; echo 'degisen:terdesk-deneme' | chpasswd");
    let mut p = password(*PORT, "terdesk-deneme");
    p.user = "degisen".into();
    p.accept_fingerprint = Some(fingerprint().await);
    let s = Session::new(open(&p, Scratch::new("sudo").0.clone(), Box::new(|| {})).await.unwrap(), p);
    assert_ne!(sudo_accepts(&s, "yanlis").await.unwrap(), 0);
    assert_eq!(sudo_accepts(&s, "terdesk-deneme").await.unwrap(), 0);
    *s.sudo.lock().await = Sudo::Password("terdesk-deneme".into());
    let r = execute(&s, "id -u; cat", true, "girdi".into(), 10).await.unwrap();
    assert_eq!((r.code, r.stdout.as_str()), (0, "0\ngirdi"));
    let hung = execute(&s, "sleep 4323", true, String::new(), 1).await;
    assert!(matches!(hung, Err(AppError::Timeout)));
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(docker("pgrep -fc '^sleep 4323'").trim(), "0", "sudo ile açılan komut sunucuda kaldı");
    docker("echo 'degisen:baska-parola' | chpasswd");
    let r = execute(&s, "id -u", true, String::new(), 10).await;
    assert!(matches!(r, Err(AppError::SudoRequired)), "{r:?}");
    assert!(matches!(*s.sudo.lock().await, Sudo::Unknown));
}

/// Terminal girdiyi okumuyorken yapıştırılan büyük metin, pencerenin kapanmasını engellememeli.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_terminal_closes_even_when_input_is_stuck() {
    let s = login(*PORT, "yapistir", Box::new(|| {})).await;
    let (channel, slot) = start_pty(&s, 80, 24, Some("stty raw -echo; sleep 4322".into())).await.unwrap();
    let (tx, rx) = mpsc::unbounded_channel();
    let output = IpcChannel::new(|_| Ok(()));
    let control = Arc::new(PtyControl::default());
    let c = control.clone();
    let pump = tokio::spawn(async move { pump_pty(channel, rx, &c, &output, slot).await });
    tokio::time::sleep(Duration::from_millis(500)).await;
    tx.send(PtyInput::Data(vec![b'x'; 8 * 1024 * 1024])).ok().unwrap();
    tokio::time::sleep(Duration::from_secs(1)).await;
    control.close.notify_one();
    let closed = tokio::time::timeout(Duration::from_secs(4), pump).await.is_ok();
    docker("pkill -f '^sleep 4322'");
    assert!(closed, "terminal kapanmıyor, yeri de boşalmıyor");
}

/// Kabuk açılış dosyasının yazdığı selamlama, komut çıktısına ve indirilen dosyaya karışmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn shell_greetings_do_not_leak_into_output() {
    docker("id gurultu >/dev/null 2>&1 || { useradd -m -s /bin/bash gurultu; echo 'gurultu:terdesk-deneme' | chpasswd; }; echo 'echo HOS GELDIN' > /home/gurultu/.bashrc");
    let mut p = password(*PORT, "terdesk-deneme");
    p.user = "gurultu".into();
    p.accept_fingerprint = Some(fingerprint().await);
    let s = Session::new(open(&p, Scratch::new("gurultu").0.clone(), Box::new(|| {})).await.unwrap(), p);
    assert_eq!(execute(&s, "echo temiz", false, String::new(), 5).await.unwrap().stdout, "temiz\n");
}

/// Sunucu sık sık yeniden anahtarlaşırken iki yönde aktarım ve araya giren komutlar bozulmadan bitmeli.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn transfers_survive_rekeying_with_commands_in_between() {
    let s = Arc::new(login(strict_sshd("RekeyLimit=16M").await, "rekey", Box::new(|| {})).await);
    let local = Scratch::new("aktarim");
    let size = 200 * 1024 * 1024usize;
    let mut bytes = vec![0u8; size];
    let mut x = 1u64;
    for b in bytes.chunks_mut(8) {
        x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        b.copy_from_slice(&x.to_le_bytes()[..b.len()]);
    }
    tokio::fs::write(&local.0, &bytes).await.unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let (busy, flag) = (s.clone(), stop.clone());
    let side = tokio::spawn(async move {
        let (mut n, mut worst) = (0, Duration::ZERO);
        while !flag.load(Ordering::Relaxed) {
            let start = Instant::now();
            assert_eq!(execute(&busy, "echo ara", false, String::new(), 20).await.unwrap().stdout, "ara\n");
            worst = worst.max(start.elapsed());
            n += 1;
        }
        (n, worst)
    });
    let start = Instant::now();
    let file = Source::File(tokio::fs::File::open(&local.0).await.unwrap());
    let up = run(&s, wrap("cat > /tmp/buyuk; sha256sum < /tmp/buyuk", None, None).0, vec![], file, Sink::Memory(vec![]), |_| {}, std::future::pending()).await.unwrap();
    let up_time = start.elapsed();
    let start = Instant::now();
    let back = Scratch::new("geri");
    let sink = Sink::File(tokio::fs::File::create(&back.0).await.unwrap());
    let down = run(&s, wrap("cat /tmp/buyuk", None, None).0, vec![], Source::Bytes(vec![]), sink, |_| {}, std::future::pending()).await.unwrap();
    let down_time = start.elapsed();
    drop(down);
    stop.store(true, Ordering::Relaxed);
    let (n, worst) = side.await.unwrap();
    let mb = |t: Duration| 200.0 / t.as_secs_f64();
    println!("yükleme {:.0} MB/s, indirme {:.0} MB/s, arada {n} komut, en yavaşı {worst:?}", mb(up_time), mb(down_time));
    assert_eq!(up.code, 0);
    assert!(tokio::fs::read(&back.0).await.unwrap() == bytes, "inen dosya farklı");
    docker("rm -f /tmp/buyuk");
}

/// Bütün yerler doluyken (4 komut, 1 aktarım, 5 terminal) sunucunun sınırına takılınmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn every_slot_can_be_used_at_once() {
    let s = login(*PORT, "dolu", Box::new(|| {})).await;
    let mut open = vec![];
    for _ in 0..PTY_SLOTS {
        open.push(start_pty(&s, 80, 24, None).await.unwrap());
    }
    assert!(start_pty(&s, 80, 24, None).await.is_err());
    let transfer = run(&s, wrap("sleep 2", None, None).0, vec![], Source::Bytes(vec![]), Sink::Memory(vec![]), |_| {}, std::future::pending());
    let many = async {
        let all = (0..40).map(|_| execute(&s, "sleep 0.1; echo ok", false, String::new(), 20));
        let mut set = vec![];
        for f in all {
            set.push(Box::pin(f));
        }
        let mut ok = 0;
        for f in futures_join(set).await {
            ok += usize::from(f.map(|r| r.stdout == "ok\n").unwrap_or(false));
        }
        ok
    };
    let (t, ok) = tokio::join!(transfer, many);
    assert_eq!((t.unwrap().code, ok), (0, 40));
}

/// Aynı sunucuda, ayarı yalnızca bu bağlantı için değişen bir sshd. Çalışan servise ve ayar dosyasına dokunmaz.
async fn strict_sshd(option: &'static str) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((near, _)) = listener.accept().await {
            let mut sshd = Command::new("docker")
                .args(["exec", "-i", &server_box(), "/usr/sbin/sshd", "-i", "-o", option])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let (mut to, mut from) = (sshd.stdin.take().unwrap(), sshd.stdout.take().unwrap());
            let mut up = near.into_std().unwrap();
            up.set_nonblocking(false).unwrap();
            let mut down = up.try_clone().unwrap();
            std::thread::spawn(move || relay(&mut up, &mut to));
            std::thread::spawn(move || {
                relay(&mut from, &mut down);
                let _ = down.shutdown(std::net::Shutdown::Both);
                let _ = sshd.wait();
            });
        }
    });
    port
}

/// `std::io::copy` boruya yazarken bekletmez ama her parçadan sonra boşaltmaz da; burada küçük paketler beklememeli.
fn relay(from: &mut impl std::io::Read, to: &mut impl std::io::Write) {
    let mut part = [0; 32 * 1024];
    while let Ok(n @ 1..) = from.read(&mut part) {
        if to.write_all(&part[..n]).and_then(|()| to.flush()).is_err() {
            return;
        }
    }
}

fn has_spare(s: &Session) -> bool {
    matches!(*s.spare.lock().unwrap(), Spare::Ready(..))
}

/// Hazır kanal sıradaki komutta kullanılmalı, yerine yenisi açılmalı ve komut yeri tutmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn the_next_command_uses_the_channel_opened_ahead() {
    let s = login(*PORT, "hazir", Box::new(|| {})).await;
    for _ in 0..3 {
        assert_eq!(execute(&s, "echo bir", false, String::new(), 5).await.unwrap().stdout, "bir\n");
        assert!(soon(|| has_spare(&s)).await, "sıradaki komut için kanal açılmadı");
        assert_eq!(s.exec_slots.available_permits(), EXEC_SLOTS);
    }
    let link = s.link.read().await.clone();
    assert!(take_spare(&s.spare, &link).await.is_some());
    assert!(!has_spare(&s));
    // Eski bağlantının kanalı yenisinde kullanılmaz.
    prepare_spare(&s, &link);
    assert!(soon(|| has_spare(&s)).await);
    let other = login(*PORT, "hazir2", Box::new(|| {})).await.link.read().await.clone();
    assert!(take_spare(&s.spare, &other).await.is_none());
}

/// Tek oturuma izin veren sunucuda hazır kanal, terminalin ya da komutun yerini kapmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_server_with_a_single_session_still_works() {
    let s = login(strict_sshd("MaxSessions=1").await, "tek", Box::new(|| {})).await;
    for _ in 0..3 {
        assert_eq!(execute(&s, "echo bir", false, String::new(), 10).await.unwrap().stdout, "bir\n");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert!(start_pty(&s, 80, 24, None).await.is_ok());
}

/// Sunucunun boşta diye kapattığı hazır kanal sıradaki komutu bozmamalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_prepared_channel_closed_by_the_server_is_replaced() {
    let s = login(strict_sshd("ChannelTimeout=session=1s").await, "bosta", Box::new(|| {})).await;
    for _ in 0..2 {
        assert_eq!(execute(&s, "echo bir", false, String::new(), 10).await.unwrap().stdout, "bir\n");
        assert!(soon(|| has_spare(&s)).await);
        tokio::time::sleep(Duration::from_millis(2500)).await;
    }
}

/// Yönetici yetkisi tek soruda anlaşılmalı; parola isteyen kullanıcıda cevap "bilinmiyor" olmalı.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_user_who_needs_a_password_is_recognised() {
    let s = login(*PORT, "yetki", Box::new(|| {})).await;
    assert!(ask_sudo(&s).await.unwrap().is_none());
}

async fn futures_join<F: Future>(mut all: Vec<std::pin::Pin<Box<F>>>) -> Vec<F::Output> {
    let mut out: Vec<Option<F::Output>> = all.iter().map(|_| None).collect();
    std::future::poll_fn(|cx| {
        for (f, o) in all.iter_mut().zip(out.iter_mut()).filter(|(_, o)| o.is_none()) {
            if let std::task::Poll::Ready(v) = f.as_mut().poll(cx) {
                *o = Some(v);
            }
        }
        if out.iter().all(Option::is_some) { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    out.into_iter().map(Option::unwrap).collect()
}

/// Klasör arşivi sunucuda birebir açılır; yarım kalanı sunucu reddeder ve geride bir şey bırakmaz.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "test sunucusu ister"]
async fn a_folder_arrives_whole_or_not_at_all() {
    use crate::folder::{pack, tests::Dir};
    let s = login(*PORT, "klasor", Box::new(|| {})).await;
    let big = "satır\n".repeat(300_000);
    let d = Dir::new("canli", &[(".env", "SIR=1"), ("src/ğüş ı'.js", "x"), ("büyük.txt", &big)]);
    let files: Vec<String> = [".env", "src/ğüş ı'.js", "büyük.txt"].map(String::from).into();
    let receive = "rm -rf /tmp/kls; mkdir /tmp/kls && tar -xzf - -C /tmp/kls --no-same-owner";
    let arrive = async |files: Vec<String>| {
        let (remote, head) = wrap(receive, None, None);
        run(&s, remote, head, Source::Folder(pack(d.0.clone(), files)), Sink::Memory(vec![]), |_| {}, std::future::pending()).await
    };
    let done = arrive(files.clone()).await.unwrap();
    check(&done).unwrap();
    let r = execute(&s, "cd /tmp/kls && stat -c '%a %s %n' .env src/* büyük.txt", false, String::new(), 20).await.unwrap();
    assert_eq!(r.stdout, format!("600 5 .env\n644 1 src/ğüş ı'.js\n644 {} büyük.txt\n", big.len()));

    let e = arrive(["büyük.txt", "yok"].map(String::from).into()).await.err();
    assert!(matches!(e, Some(AppError::Other { message }) if message.contains("yok")));
}
