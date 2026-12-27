# Geliştirme ve deneme

[README'ye dön](../README.tr.md). İngilizce katkı rehberi: [CONTRIBUTING.md](../CONTRIBUTING.md).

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

## Gerçek sunucuda deneme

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

## README görüntülerini yenileme

Görüntüler `dev/vitrin` içindeki örnek sunucudan çekilir. Önce `dev/test-server/baslat.ps1` bir kez çalışmış olmalı.

```powershell
docker build -t terdesk-vitrin dev/vitrin
docker run -d --name terdesk-vitrin --hostname web-01 --privileged -p 127.0.0.1:2297:22 -v /var/lib/docker -v /var/lib/containerd terdesk-vitrin
docker cp dev/vitrin/kur.sh terdesk-vitrin:/tmp/
docker exec terdesk-vitrin sh -c "tr -d '\r' < /tmp/kur.sh | sh -s"     # dükkânı ve bozuk API'yi kurar
node dev/vitrin/cek.mjs cekim bağlan                    # ilk kez: sunucuyu kaydeder; listede başka sunucu olmamalı
node dev/vitrin/cek.mjs cekim film,masaüstü,docker,güvenlik,proje en
node dev/vitrin/cek.mjs cekim film,masaüstü,docker,güvenlik,proje tr
```

`dev/vitrin/donustur.sh`, `cekim` klasörünün içinde ffmpeg ile çalıştırılınca animasyonları ve küçültülmüş görüntüleri üretir.
Pencereler, komutlar ve arıza gerçektir; yalnızca asistanın cümlelerini Claude yerine betik yazar.
