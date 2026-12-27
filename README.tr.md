# TerDesk

[English](README.md) · **Türkçe**

![TerDesk masaüstü](docs/desktop.tr.png)

Ubuntu sunucularını SSH üzerinden masaüstü gibi kullanmanı sağlayan Windows uygulaması. Sunucuda bir masaüstü çalışmaz
ve sunucuya hiçbir şey kurulmaz (istersen açacağın gece güvenlik görevi dışında): her tıklama arkada sıradan bir terminal komutu çalıştırır, TerDesk çıktısını pencereye çevirir.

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
| Yönlendirme | Gelen isteğin HAProxy, Nginx, Traefik ve Docker Swarm'dan geçip hangi kapsayıcıya ya da programa vardığını canlı gösterir; alan adı bağlama, HTTPS, hedef değiştirme | `nginx`, `docker`, `ss`, `certbot`, `tail` |
| Güvenlik | Ubuntu'daki, kapsayıcılardaki ve projelerdeki bilinen açıkları bulur; istersen her gece kendiliğinden kapatır ve Telegram'dan haber verir; oradan rapor da istenir, iş emri de verilir | `apt-get`, `docker`, `npm`, `systemctl`, `python3` |
| Kod oturumları | Sunucuya Claude Code kurar ve seçtiğin klasörde çalıştırır; pencereyi kapatsan da bağlantın kopsa da oturum sürer | `claude`, `tmux`, `curl` |
| Asistan | Ne istediğini yazarsın; sunucuyu okur, planını gösterir, onaylarsan yapar | Yukarıdakilerin hepsi |
| Komut günlüğü | Bu oturumda çalışan bütün komutlar | |
| Görünüm | Tema, sunucunun rengi, yazı boyutu, hareket ve görev çubuğundaki simgeler | |

Servisler, Güncellemeler, Paketler, Docker ve Yönlendirme yalnızca sunucuda karşılıkları varsa görünür.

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

## Alan adı yönlendirme

Yönlendirme penceresi sunucuya giden yolu harita olarak çizer. İstek internetten bir kapıya gelir, orada onu karşılayana uğrar
ve yanıtı veren kapsayıcıda, projede ya da programda biter. Katmanlar gerçekte hangi sıradaysa öyle görünür:

- **HAProxy, Nginx, Traefik ve Docker Swarm** sunucuda kullanılıyorsa ayrı birer durak olur. HAProxy istekleri Nginx'e veriyorsa
  Nginx onun altında durur. Swarm servisinin kopyaları tek tek, bir yığına aitse yığının içinde görünür.
- **Bir adres dene:** `ornek.com/api` yaz, isteğin izlediği yol haritada adım adım yansın.
- **Çalışmayan hedef kırmızıdır,** istekler geldikçe çizgilerin üzerinden akar.

TerDesk yalnızca Nginx'i değiştirir. HAProxy, Traefik ve Swarm'ı okur ama ayarlarına dokunmaz.

- **Alan adı bağla:** adı yaz, hedefi seç, komutları onayla. İstersen Let's Encrypt'ten ücretsiz sertifika da alınır.
  Alan adının DNS kaydı bu sunucuyu göstermiyorsa hangi adresi yazman gerektiğini söyler.
- **Elle yazdığın ayarlar** haritada görünür ama TerDesk onlarda yalnızca hedefin adresini değiştirir; geri kalanına dokunmaz.
- **Bozuk ayar yayına girmez:** her değişiklik `nginx -t` ile denenir, geçmezse eski dosya geri konur.

Canlı sayaç için Nginx'e küçük bir kayıt eklenir: yalnızca saat, alan adı, yanıt kodu ve yanıtı veren hedef; ziyaretçinin adresi ve açtığı sayfa yazılmaz.

## Bilinen açıkları kapatma

Güvenlik penceresi sunucuyu bir duvar gibi çizer: altta Ubuntu, üstünde kapsayıcıların ve projelerin. Bilinen açığı olan tuğla kırık görünür.
**Yalnızca bakmak** sunucuda hiçbir şeyi değiştirmez ve oraya bir şey yazmaz.

**Kendiliğinden kapansın** dersen sunucuya küçük bir gece görevi konur; bilgisayarın kapalıyken de çalışır. İzni bir kez, ne yapacağını
okuyarak verirsin. Sonrasında sormaz, bitince haber verir:

- **Ubuntu:** yalnızca güvenlik güncellemelerini kurar. Onları kullanan servisler yeniden başlayabilir.
- **PostgreSQL:** resmi imajı aynı ana sürüm içinde yükseltir (16.3 yerine 16.16 gibi). Önce bütün veritabanlarının yedeğini alır.
- **Next.js:** kaynağı sunucudaysa aynı ana sürüm içinde yükseltip yeniden derler. Kendi bilgisayarındaki projede de yükseltmelisin;
  yoksa bir sonraki gönderimde açık geri gelir. Bildirim bunu hatırlatır.
- **Yanıt vermeyen geri alınır:** yeni sürüm açılmazsa eskisine dönülür ve aynı sürüm bir daha kendiliğinden denenmez.

Yeniden başlatma, ana sürüm değişikliği, veritabanı birimde değil kapsayıcının içinde duran PostgreSQL, hazır indirilmiş öteki imajlar ve
düzeltmesi henüz çıkmamış açıklar sana kalır; neden kaldığı yazılır. İstediğin kapsayıcıyı dışarıda bırakabilir, tek düğmeyle kapatmayı
durdurabilir, görevi sunucudan bütünüyle kaldırabilirsin.

**Bilgi nereden gelir:** [OSV](https://osv.dev) (Ubuntu, npm ve PostgreSQL kayıtları), Ubuntu'nun kendi güvenlik deposu, npm ve postgresql.org.
Oraya yalnızca paket adları ve sürümleri gider. **Telegram** için kendi botunu bağlarsın; anahtarı sunucuda, yalnızca yöneticinin
okuyabildiği dosyada durur. Bildirimlerde sunucunun, kapsayıcıların ve açıkların adı yazar, bunlar Telegram'dan geçer.

### Telegram'dan rapor ve iş emri

Bot bağlandıktan sonra ona ne yazabileceğini, pencerenin ayarlarındaki **Telegram'dan istekler** belirler:

- **Yalnızca rapor:** `rapor` yazınca yük, bellek, disk, hata veren servisler, kapsayıcılar ve projeler; `güvenlik` yazınca bilinen açıklar gelir.
- **Rapor ve iş emri:** ne istediğini kendi sözünle yazarsın. Bot çalışacak komutları **Onayla** ve **Vazgeç** düğmeleriyle birebir gösterir,
  onaylamadan hiçbiri çalışmaz. `iptal` süren işi durdurur. "nginx'i yeniden başlat" gibi emirler ek bir şey istemez; ötekilerde emri,
  sunucuda giriş yaptığın Claude Code okuyup planını yazar. O sırada disk ona salt okunurdur, `sudo` ve Docker kapalıdır.

Yalnızca senin özel sohbetine yanıt verilir. Onayladığın komutlar yönetici olarak çalışabilir; Telegram'ını açabilen herkes de aynısını
yapabilir, o yüzden orada iki adımlı doğrulamayı aç. Emirler, planlar ve komut çıktılarının sonu Telegram'dan geçer; yanıtlardan ve
çıktılardan bilinen parola kalıpları silinir, komutlar ise olduğu gibi gösterilir.

Bu, her açığı kapatmaz: kendi kodundaki hataları, zayıf parolaları ve henüz yayımlanmamış açıkları göremez.

**Sunucuda ne kalır:** `/usr/local/lib/terdesk`, `/etc/terdesk`, `/var/lib/terdesk/guvenlik` ve `guvenlik-terdesk` adlı zamanlayıcı;
Telegram'dan isteklere izin verdiysen `telegram-terdesk` adlı servis.
**Güvenlik denetimini kaldır** bunları siler; `/var/lib/terdesk/guvenlik/yedek` içindeki veritabanı yedekleri ve elle geri dönebilmen için
Docker'da `terdesk-eski/` adıyla tutulan önceki imajlar kalır.

## Sunucuda Claude Code

Kod oturumları penceresi [Claude Code](https://code.claude.com)'u sunucunun kendisinde, üzerinde çalıştığı kodun yanında açar.

- **Kurulum:** adımları onaylarsın, Anthropic'in kendi kurulum betiği programı ev klasörüne koyar (yaklaşık 300 MB). `tmux` yoksa o da kurulur.
- **Giriş:** Claude Code bir adres gösterir; açıp giriş yapar, aldığın kodu penceresine yapıştırırsın. Ücretli bir Claude aboneliği ya da
  Anthropic Console hesabı gerekir. TerDesk girişi saklamaz; Claude Code onu sunucuda `~/.claude` içinde tutar.
- **Oturum sunucuda yaşar.** Pencereyi kapatsan, bağlantın kopsa, bilgisayarını kapatsan da sürer; dönene kadar ekranı pencerede küçük
  olarak görünür. Sunucu yeniden başlarsa biter, konuşma aynı klasörden sürdürülebilir.
- **İzinler:** her değişiklikte sorsun, önce plan yapsın ya da dosyaları kendisi düzenlesin.

Claude Code, sunucudaki kullanıcının yapabildiği her şeyi yapabilir. O kullanıcı root ise ya da `docker` grubundaysa bu her şey demektir:
izin vermeden önce komutu oku. Sordukların ve okuduğu dosyalar Anthropic'e gider.

## Asistan

Asistan, hangi pencerelerin açık olduğunu ve öndeki pencerede neyi seçtiğini bilir: "bu neden durmuş?" diye sorabilirsin.
Claude ile, kendi API anahtarınla çalışır; ücretini Anthropic sana yazar.

- **Okurken sormaz:** servisler, kapsayıcılar, projeler, kayıtlar, dosyalar ve ayarlar için kendi araçları vardır. Gerekirse yönetici yetkisiyle okur.
- **Değiştirmeden önce sorar:** bütün adımları komutlarıyla tek listede gösterir, bir kez onaylarsın. Takılan adımda durur.
  Değiştirdiği dosyanın eski hali sunucuda saklanır.
- **Neyi gönderdiğini görürsün:** okuduğu her şeyin gönderilen hali konuşmada açılıp okunabilir.

Özel anahtarları, parola özetlerini ve oturum dosyalarını okumaz; `.env` dosyalarında yalnızca adları görür. Bilinen parolalar kalan
metinden de silinir. Silme kalıplara göre yapılır, alışılmadık biçimde yazılmış bir parola gözden kaçabilir. Onayladığın komutun
çıktısı da gider. Asistan yanılabilir: onaylamadan önce komutlara bak.

## Güvenlik

- SSH ve sudo parolaları yalnızca bellekte tutulur. Diske, komut satırına ve komut günlüğüne yazılmaz.
- Sunucu kimlikleri Windows'taki `~/.ssh/known_hosts` dosyasından denetlenir. Yeni sunucuda parmak izini onaylarsın;
  kimliği değişen, anahtarı başka türde gelen ya da `@revoked` işaretli sunucuya bağlanılmaz.
- Süresi dolan ya da vazgeçilen komut sunucuda da sonlandırılır. Diskte yer yetmiyorsa var olan dosyanın üstüne yazılmaz.
- Yapay zekâ anahtarı şifresiz bağlantıyla gönderilmez. TerDesk'in saklamasına izin verirsen iki kez şifrelenir: hem Windows hesabına bağlı
  olarak, hem de bu bilgisayarın güvenlik yongasından (TPM) hiç çıkmayan bir anahtarla. Dosyanın ya da diskin tamamının kopyası başka yerde
  açılmaz. Yonga yoksa yalnızca ilki kullanılır ve bu söylenir. Anahtar yalnızca birlikte saklandığı adrese gider. İşareti kaldırırsan
  yalnızca bellekte durur. Kendi Windows hesabında çalışan bir program ona yine de ulaşabilir; sağlayıcının sayfasında harcama sınırı koy.
- Sen bağlamadıkça ya da anahtarını saklamadıkça hiçbir yapay zekâya ulaşılmaz.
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
- `ui/src/lib/nginx.ts`: Nginx ayarını okuma ve değiştirme; `ui/src/lib/assistant.ts`: asistanın araçları ve kuralları
- `ui/src/lib/guard.py`: sunucuda çalışan güvenlik görevi; `ui/src/lib/guard.ts` ve `ui/src/apps/guard/`: raporunun okunması ve penceresi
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
node dev/deneme/yonlendirme.mjs $env:TEMP     # sunucuda nginx, haproxy, docker.io, curl, openssl, logrotate ve busybox-static gerekir; certbot'un yerine sahtesini koyar
node dev/deneme/gorunum.mjs $env:TEMP         # görünüm tercihleri; sunucuda bir şey gerekmez
node dev/deneme/asistan.mjs $env:TEMP         # aynı paketler; Claude yerine sahte bir sağlayıcı kullanır
node dev/deneme/guvenlik.mjs $env:TEMP
node dev/deneme/anahtar.mjs $env:TEMP sakla dev/.veri   # sonra TerDesk'i kapatıp aç ve "sakla" yerine "aç" yaz
node dev/deneme/guvenlik-gorevi.mjs $env:TEMP    # Güvenlik penceresi; Telegram yerine sahtesini kullanır
node dev/deneme/telegram-emir.mjs $env:TEMP       # Telegram'dan rapor ve iş emri; Telegram'ın ve Claude Code'un sahtesiyle
node dev/deneme/guvenlik-yukseltme.mjs           # eski PostgreSQL ve Next.js kurup yükseltmeyi ve geri almayı dener; pencere gerekmez, birkaç dakika sürer
node dev/deneme/kod-oturumlari.mjs $env:TEMP     # Claude Code'u gerçekten indirir (300 MB); hesap istemez, giriş adresine kadar gider
node dev/deneme/ingilizce.mjs $env:TEMP      # İngilizce arayüzde çevrilmemiş ve sığmayan yazı arar
```

Güvenlik görevinin ve Telegram görevlisinin kuralları Linux ister, aynı sunucuda koşar:

```powershell
docker cp ui/src/lib/guard.py terdesk-test:/tmp/
docker cp dev/deneme/gorev_test.py terdesk-test:/tmp/
docker exec terdesk-test python3 /tmp/gorev_test.py
docker cp ui/src/lib/bot.py terdesk-test:/tmp/
docker cp dev/deneme/bot_test.py terdesk-test:/tmp/
docker exec terdesk-test python3 /tmp/bot_test.py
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
