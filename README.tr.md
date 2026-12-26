# TerDesk

[English](README.md) · **Türkçe**

**Ubuntu sunucun için, düz SSH üzerinden çalışan bir masaüstü. Sunucuya hiçbir şey kurulmaz.**

[**Windows için indir**](https://github.com/mustafawiped/terdesk/releases/latest) · [Güvenle dene](#atılabilir-bir-sunucuda-dene) · [Sorular](#sorular)

![TerDesk kullanımda](docs/demo.gif)

Ubuntu sunucularını SSH üzerinden masaüstü gibi kullanmanı sağlayan Windows uygulaması. Sunucuda bir masaüstü çalışmaz
ve sunucuya hiçbir şey kurulmaz: her tıklama arkada sıradan bir terminal komutu çalıştırır, TerDesk çıktısını pencereye çevirir.

Her pencerenin altındaki şerit, gördüğün şeyi üreten komutu gösterir. Üstüne basınca komutun tamamını görür, kopyalar ya da
terminale yazdırırsın.

![TerDesk masaüstü](docs/desktop.tr.png)

## Kimin için

Bir ya da birkaç Ubuntu sunucun var, kiraladığın bir VPS ya da evdeki bir makine, ve Windows'ta çalışıyorsun. Terminali
kullanabiliyorsun ama her seferinde `journalctl` ya da `docker` seçeneklerini aramak istemiyorsun; sunucuya bir web paneli daha
kurmak da istemiyorsun.

Aynı anda çok sayıda sunucu yönetiyorsan ya da bugün başka bir dağıtıma ihtiyacın varsa büyük olasılıkla sana göre değil.
[Cockpit](https://cockpit-project.org) daha çok dağıtımı kapsar; tarayıcıdan ve sunucudaki bir servisle çalışır.

## İndir

[Son sürüm](https://github.com/mustafawiped/terdesk/releases/latest): `setup.exe` kurar, `portable.exe` kurmadan çalışır. Windows 10 ve 11, 64 bit.
Arayüz Türkçe ve İngilizce; Windows'un diliyle açılır, bağlantı ekranından değiştirilir.
Sunucuda SSH ve Ubuntu olmalı; 24.04 ve 26.04 ile denendi.

Dosyalar imzalı olmadığı için SmartScreen uyarabilir: **Ek bilgi → Yine de çalıştır**. Dosyaları
[GitHub Actions](.github/workflows/release.yml) bu depodan derler, bunu kendin de denetleyebilirsin:

```
gh attestation verify TerDesk_0.2.0_x64-setup.exe --repo mustafawiped/terdesk
```

### Atılabilir bir sunucuda dene

Önemsediğin bir sunucuyla başlamak zorunda değilsin. Docker Desktop varsa bu komutlar, yalnızca kendi bilgisayarından
erişilebilen geçici bir Ubuntu kurar:

```
git clone https://github.com/mustafawiped/terdesk
docker build -t terdesk-test terdesk/dev/test-server
docker run -d --name terdesk-test --hostname web-01 --privileged -p 127.0.0.1:2299:22 terdesk-test
```

Adres `127.0.0.1`, port `2299`, kullanıcı `deneme`, parola `terdesk-deneme`. İçinde Docker yok, o yüzden Docker penceresi görünmez.
Kapsayıcı, systemd gerektirdiği için ayrıcalıklı çalışır. İşin bitince sil: `docker rm -f terdesk-test`.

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
| Komut günlüğü | Bu oturumda çalışan bütün komutlar | |

Servisler, Güncellemeler, Paketler ve Docker yalnızca sunucuda karşılıkları varsa görünür.

Parola, anahtar dosyası ya da Windows SSH aracısıyla girilir. `~/.ssh/config` içindeki sunucular kendiliğinden listelenir.
Birkaç sunucu aynı anda açık kalabilir; her birine ayrı masaüstü rengi verirsen hangisinde olduğunu hep bilirsin.

## Güvenlik

- SSH ve sudo parolaları yalnızca bellekte tutulur. Diske, komut satırına ve komut günlüğüne yazılmaz.
- Sunucu kimlikleri Windows'taki `~/.ssh/known_hosts` dosyasından denetlenir. Yeni sunucuda parmak izini onaylarsın;
  kimliği değişen, anahtarı başka türde gelen ya da `@revoked` işaretli sunucuya bağlanılmaz.
- Süresi dolan ya da vazgeçilen komut sunucuda da sonlandırılır. Diskte yer yetmiyorsa var olan dosyanın üstüne yazılmaz.
- Silme, durdurma ve süreç kapatma gibi işlemler, çalışacak komutu gösterip onay ister.
- Silinen dosya çöp kutusuna gitmez, geri alınamaz.
- Kayıtlı sunucular `%APPDATA%\dev.mustafawiped.terdesk\servers.json` içindedir, parola içermez.

## Sorular

**Sunucuda bir şey bırakır mı?** Program ya da servis bırakmaz. Dosya kaydederken ve yüklerken yeni içerik önce geçici bir dosyaya
yazılır, aktarım bitince o dosya silinir.

**Verimi bir yere gönderir mi?** Hesap, telemetri ve güncelleme denetimi yok. TerDesk yalnızca senin seçtiğin sunuculara bağlanır.

**Debian'da ya da başka dağıtımlarda çalışır mı?** Orada henüz denenmedi. Denersen
[ne olduğunu yaz](https://github.com/mustafawiped/terdesk/discussions).

**Sunucumu bozabilir mi?** Kullanıcının yapabildiği her şeyi yapabilir, yani evet, terminal gibi. Riskli işlemler komutunu gösterip onay
ister. Kökün hemen altındaki bir klasörü silmek ya da Ubuntu sürümünü yükseltmek için ayrıca bir ad yazman gerekir.

## Şimdilik yok

Ara sunucu ([#2](https://github.com/mustafawiped/terdesk/issues/2)), macOS ve Linux sürümü
([#3](https://github.com/mustafawiped/terdesk/issues/3)), iki adımlı giriş, klasör yükleme, parola hatırlama. 2 MB'tan büyük ve UTF-8 olmayan dosyalar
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
node dev/deneme/guvenlik.mjs $env:TEMP
node dev/deneme/ingilizce.mjs $env:TEMP      # İngilizce arayüzde çevrilmemiş ve sığmayan yazı arar
```

Bağlantı motorunun canlı testleri (kopan ve donan ağ, dolu oturumlar, değişen kimlik ve sudo parolası) aynı sunucuyu
kullanır, uygulama penceresi gerekmez:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=4
```

Başka bir Ubuntu sürümü için `TERDESK_TEST_BOX` (kapsayıcı adı) ve `TERDESK_TEST_PORT` ayarlanabilir.

## Lisans

[MIT](LICENSE)
