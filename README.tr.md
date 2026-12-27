# TerDesk

[English](README.md) · **Türkçe**

![TerDesk masaüstü](docs/desktop.tr.png)

Ubuntu sunucularını SSH üzerinden masaüstü gibi kullanmanı sağlayan Windows uygulaması. Sunucuda bir masaüstü çalışmaz
ve sunucuya hiçbir şey kurulmaz: her tıklama arkada sıradan bir terminal komutu çalıştırır, TerDesk çıktısını pencereye çevirir.

Her pencerenin altındaki şerit, gördüğün şeyi üreten komutu gösterir. Üstüne basınca komutun tamamını görür, kopyalar ya da
terminale yazdırırsın.

## İndir

[Son sürüm](https://github.com/mustafawiped/terdesk/releases/latest): `setup.exe` kurar, `portable.exe` kurmadan çalışır. Windows 10 ve 11, 64 bit.
Arayüz Türkçe ve İngilizce; Windows'un diliyle açılır, bağlantı ekranından değiştirilir.
Dosyalar imzalı olmadığı için SmartScreen uyarabilir: **Ek bilgi → Yine de çalıştır**.

## Pencereler

| Pencere | Ne yapar | Arkadaki komutlar |
|---|---|---|
| Dosyalar | Gezme, kopyalama, taşıma, silme, izinler, yükleme (sürükle bırak), indirme | `find`, `cp`, `mv`, `rm`, `chmod`, `cat`, `tar` |
| Düzenleyici | Renkli düzenleme, sudo ile kaydetme, başkası değiştirdiyse uyarma | `cat`, `stat` |
| Terminal | Gerçek kabuk | |
| Sistem | İşlemci, bellek, ağ, disk, süreçler | `/proc`, `df`, `ps`, `kill` |
| Servisler | Başlatma, durdurma, açılış ayarı, kayıtlar | `systemctl`, `journalctl` |
| Güncellemeler | Güvenlik ve sistem güncellemeleri, otomatik güncelleme, yeni Ubuntu sürümü, yeniden başlatma | `apt`, `apt-get`, `dpkg`, `do-release-upgrade`, `systemctl reboot` |
| Paketler | Arama, kurma, kaldırma | `apt-get`, `apt-cache`, `dpkg-query` |
| Docker | Kapsayıcılar, imajlar (indirme, başlatma, silme), birimler, ağlar, temizlik | `docker` |
| Projeler | Proje klasörünü bırak, komutları onayla, sunucuda çalışsın; durdurma, yeniden başlatma, kayıtlar, güncelleme | `tar`, `npm`, `systemctl`, `docker` |
| Komut günlüğü | Bu oturumda çalışan bütün komutlar | |

Servisler, Güncellemeler, Paketler ve Docker yalnızca sunucuda karşılıkları varsa görünür.

## Klasörden proje çalıştırma

Proje klasörünü Windows'tan masaüstüne ya da Projeler penceresine sürükle. TerDesk klasörü okur, nasıl çalışacağını bulur ve
komutları gösterir. Sen onaylamadan hiçbir şey gönderilmez ve çalışmaz.

- **Hazır kurallar** Node.js (npm, pnpm, yarn; Next.js, Vite, React, Astro, Nuxt), Dockerfile, Docker Compose ve düz HTML projelerini tanır.
- **Gerisi için istersen yapay zekâ yardım eder:** projeyi okuyup komut önerir, proje çalışmazsa kaydı okuyup düzeltme önerir.
  Kendi API anahtarını (Claude, OpenAI, Gemini ya da uyumlu bir sağlayıcı) veya kendi bilgisayarındaki [Ollama](https://ollama.com)'yı
  kullanırsın. Önerileri de aynı onaydan geçer.
- **Proje TerDesk kapanınca da çalışır:** kendi kullanıcınla çalışan bir systemd servisi ya da kapsayıcı olarak.
- **Güncelle** yalnızca değişen dosyaları gönderir. Veritabanı dosyası gibi sunucuda da değişmiş bir dosyaya sen istemedikçe dokunmaz.

Her proje çalışmaz: veritabanı, `.env` dosyası ya da ücretli bir hesap isteyen projeye bunları yine sen vermelisin. TerDesk
anlayabildiğinde söyler. Kapı dinleyen bir proje, o kapıya ulaşabilen herkese açıktır.

**Yapay zekâya ne gider:** dosya adları, `README` ve `package.json` gibi dosyaların metni ya da projenin kaydı. Metnin tamamını
göndermeden önce okuyabilirsin. `.env` gibi dosyalar hiç gitmez; değerleri ve bilinen anahtar biçimleri kalan metinden de silinir.
Silme kalıplara göre yapılır, bu yüzden kodunun içine yazılmış gizli bilgi varsa metne kendin de bak.

**Sunucuda ne kalır:** projenin klasörü, `~/.terdesk` içinde küçük bir kayıt ve `terdesk-<ad>` adlı servis ya da kapsayıcı.
Sunucuda Node.js yoksa ya da eskiyse TerDesk onu `~/.terdesk` içine indirmeyi önerir. **Kaldır** servisi ve kaydı siler.

## Güvenlik

- SSH ve sudo parolaları yalnızca bellekte tutulur. Diske, komut satırına ve komut günlüğüne yazılmaz.
- Sunucu kimlikleri Windows'taki `~/.ssh/known_hosts` dosyasından denetlenir. Yeni sunucuda parmak izini onaylarsın;
  kimliği değişen, anahtarı başka türde gelen ya da `@revoked` işaretli sunucuya bağlanılmaz.
- Süresi dolan ya da vazgeçilen komut sunucuda da sonlandırılır. Diskte yer yetmiyorsa var olan dosyanın üstüne yazılmaz.
- Yapay zekâ anahtarı da yalnızca bellekte durur ve şifresiz bağlantıyla gönderilmez. Sen bağlamadıkça hiçbir yapay zekâya ulaşılmaz.
- Silme, durdurma ve süreç kapatma gibi işlemler, çalışacak komutu gösterip onay ister.
- Silinen dosya çöp kutusuna gitmez, geri alınamaz.
- Kayıtlı sunucular `%APPDATA%\dev.mustafawiped.terdesk\servers.json` içindedir, parola içermez.

## Şimdilik yok

Ara sunucu (ProxyJump), iki adımlı giriş, parola hatırlama. 2 MB'tan büyük ve UTF-8 olmayan dosyalar
düzenleyicide açılmaz. Kullanıcının kabuğu `fish` ise ters bölü içeren dosya adları sorun çıkarabilir.

## Geliştirme

Gerekenler: Rust, Node.js 24, `cargo install tauri-cli --version "^2" --locked`.

```powershell
npm --prefix ui install
cargo tauri dev      # geliştirme
cargo tauri build    # kurulum dosyası: src-tauri/target/release/bundle/nsis
```

```powershell
npm --prefix ui test                                  # komut üretici ve çözücü testleri
cargo test --manifest-path src-tauri/Cargo.toml       # SSH motoru testleri
```

Kod nerede:

- `src-tauri/src/ssh.rs`: bağlantı, komut çalıştırma, sudo, aktarım, terminal
- `ui/src/lib/shell.ts`: her eylemin komutu; `ui/src/lib/parse.ts`: çıktıların çözümü
- `ui/src/lib/project.ts`: klasörü tanıyan kurallar, çalıştırma adımları; `ui/src/lib/ai.ts`: yapay zekâya giden metin ve yanıtın denetimi
- `src-tauri/src/folder.rs`: yerel klasörü paketleme; `src-tauri/src/ai.rs`: yapay zekâ sağlayıcıları
- `ui/src/desktop/`: pencereler ve görev çubuğu; `ui/src/apps/`: pencerelerin içi

### Gerçek sunucuda deneme

`dev/test-server/baslat.ps1`, Docker'da atılabilir bir Ubuntu kurar (yalnızca `127.0.0.1:2299`). `dev/deneme/ac.ps1` hata ayıklama
derlemesini ayrı bir veri klasörüyle açar, önce `npm --prefix ui run dev` çalışıyor olmalı. Sonra:

```powershell
node dev/deneme/baglan.mjs $env:TEMP          # ilk kez: sunucuyu kaydeder
node dev/deneme/dosyalar.mjs $env:TEMP
node dev/deneme/uygulamalar.mjs $env:TEMP     # Docker bölümü için sunucuda "selam" adlı bir kapsayıcı gerekir
node dev/deneme/pencereler.mjs $env:TEMP
node dev/deneme/docker-guncelleme.mjs $env:TEMP   # aynı "selam" kapsayıcısı ve bekleyen en az bir güncelleme gerekir
node dev/deneme/projeler.mjs $env:TEMP        # yapay zekâ yerine sahte bir sağlayıcı kullanır; ilk seferde sunucuya Node ve Docker kurar
node dev/deneme/guvenlik.mjs $env:TEMP
node dev/deneme/ingilizce.mjs $env:TEMP      # İngilizce arayüzde çevrilmemiş ve sığmayan yazı arar
```

Bağlantı motorunun canlı testleri (kopan ve donan ağ, dolu oturumlar, değişen kimlik ve sudo parolası) aynı sunucuyu
kullanır, uygulama penceresi gerekmez:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=4
```

Başka bir Ubuntu sürümü için `TERDESK_TEST_BOX` (kapsayıcı adı) ve `TERDESK_TEST_PORT` ayarlanabilir; betikler de bunlara uyar.
Betiğin ardına yazılan ad yalnızca o adımları çalıştırır: `node dev/deneme/projeler.mjs $env:TEMP yükleme,güncelleme`.

## Lisans

[MIT](LICENSE)
