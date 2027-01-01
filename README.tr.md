<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="">

# TerDesk

**Ubuntu sunucun, düz SSH üzerinden bir masaüstü gibi.**<br>
Neyin çalıştığını, neyin neden bozulduğunu gör. Bir tıkla düzelt, arkadaki gerçek komutu hep gör.

[![Sürüm](https://img.shields.io/github/v/release/mustafawiped/terdesk?label=s%C3%BCr%C3%BCm)](https://github.com/mustafawiped/terdesk/releases/latest)
[![CI](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml)
[![Lisans: MIT](https://img.shields.io/badge/lisans-MIT-blue)](LICENSE)

[**Windows için indir**](https://github.com/mustafawiped/terdesk/releases/latest) · [Nasıl çalışır](docs/guide.tr.md) · [English](README.md)

![Bir adres yanıt vermiyor. Harita isteğin nerede durduğunu gösterir, asistan ayar dosyasındaki hatayı bulur, tek onaydan sonra yol yeniden çalışır.](docs/demo.tr.gif)

</div>

*Bir adres çalışmaz olmuş. Harita isteğin nerede bittiğini gösteriyor, asistan hatayı buluyor ve sen Onayla'ya basana kadar hiçbir şey
değişmiyor. Sunucu ve arıza gerçek; asistanın cümleleri bu kayıt için önceden yazıldı.*

## Neden TerDesk

- **Sunucuya bir şey kurulmaz.** Ajan yok, web paneli yok, SSH dışında açık kapı yok. Gece güvenlik denetimi gibi sunucuda duran ekler
  yalnızca sen açınca konur; her birinin sunucuda ne bıraktığı [ayrıntılarda](docs/guide.tr.md) yazar.
- **Komutu hep görürsün.** Her pencerenin altındaki şerit, gördüğün şeyi üreten komutu gösterir. Oku, kopyala ya da terminale yazdır.
  Komut satırını öğrenebileceğin bir arayüz.
- **Önce sorar.** Silme, durdurma, kurma ve asistanın her planı, çalışacak komutları gösterip onayını bekler.

## Sunucuna giden yolu gör

![Yönlendirme penceresi: shop.example.com/api adresinin Nginx'ten geçip kimsenin dinlemediği kapıya giden yolu](docs/routing.tr.png)

Bir adres yaz; isteğin HAProxy, Nginx, Traefik ve Docker Swarm'dan geçip yanıtı veren kapsayıcıya ya da programa giden yolunu izle.
Çalışmayan kırmızıdır. Alan adını ücretsiz HTTPS sertifikasıyla bağla; bozuk Nginx ayarı yayına girmez.
[Yönlendirme ayrıntıları](docs/guide.tr.md#alan-adı-yönlendirme)

## Sor, planı oku, onayla

![Asistan penceresi: yönlendirmeyi, bir kaydı ve ayar dosyasını okumuş, onay bekleyen iki adımlı planını gösteriyor](docs/assistant.tr.png)

Asistan önünde hangi pencerenin açık olduğunu bilir; "bu neden çalışmıyor?" demen yeter. Kayıtları, servisleri ve ayarları kendisi okur,
yapacağı bütün değişiklikleri tek planda gösterir. Claude ile, kendi API anahtarınla çalışır; bilinen parolalar gönderilenden silinir.
[Asistan ayrıntıları](docs/guide.tr.md#asistan)

## Bilinen açıklar sen uyurken kapansın

![Güvenlik penceresi: sunucu bir duvar gibi; PostgreSQL tuğlası kırık, kapatılabilir 93 açığı var](docs/security.tr.png)

TerDesk Ubuntu'yu, kapsayıcılarını ve projelerini herkese açık açık listeleriyle karşılaştırır. İzin verirsen gece görevi düzeltmeleri kurar,
her şeyin hâlâ yanıt verdiğine bakar, vermeyeni geri alır. Sonucu Telegram'dan bildirir; oradan rapor isteyebilir, onaylamadan çalışmayan
iş emirleri verebilirsin. [Güvenlik ayrıntıları](docs/guide.tr.md#bilinen-açıkları-kapatma)

## Klasörü bırak, proje çalışsın

![Projeler penceresi: sunucuda çalışacak komutlar onay bekliyor](docs/projects.tr.png)

Projeni Windows'tan sürükle. TerDesk Node.js, Docker, Compose ve düz HTML projelerini tanır, komutları gösterir, onaylayınca çalıştırır.
Proje TerDesk kapanınca da çalışır; **Güncelle** yalnızca değişeni gönderir. [Proje ayrıntıları](docs/guide.tr.md#klasörden-proje-çalıştırma)

## Ve her günkü işler

| | |
|---|---|
| ![Yan yana dosyalar ve terminal](docs/desktop.tr.png) | ![Docker penceresinde kapsayıcılar ve kayıtlar](docs/docker.tr.png) |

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

Kod oturumları [Claude Code'u sunucunun kendisinde](docs/guide.tr.md#sunucuda-claude-code) çalıştırır; bilgisayarın kapalıyken de sürer.

Servisler, Güncellemeler, Paketler, Docker ve Yönlendirme yalnızca sunucuda karşılıkları varsa görünür.
Arayüz Türkçe ve İngilizce; Windows'un diliyle açılır, bağlantı ekranından değiştirilir.

## Kur

[Son sürümden](https://github.com/mustafawiped/terdesk/releases/latest) bir dosya indir:

- `TerDesk_x.y.z_x64-setup.exe` yalnızca senin hesabına kurar, yönetici izni istemez.
- `TerDesk_x.y.z_x64-portable.exe` kurmadan çalışır.

64 bit Windows 10 ve 11'de çalışır. Sunucuda SSH ve Ubuntu gerekir; 24.04 ve 26.04 ile denendi.

Dosyalar imzalı olmadığı için SmartScreen uyarabilir: **Ek bilgi → Yine de çalıştır**. Dosyaları bu depodan
[GitHub Actions](.github/workflows/release.yml) derler; bunu kendin denetleyebilirsin:

```
gh attestation verify <indirdiğin dosya> --repo mustafawiped/terdesk
```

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

Neyin saklandığı ve kime ne gönderildiği [gizlilik politikasında](PRIVACY.tr.md) yazar.

## Gerçek sunucuda denenenler

0.3.0'ın yeni pencereleri önce örnek sunucularda denendi. 28 Aralık 2026 itibarıyla gerçek bir sunucudaki durum:

| Parça | Gerçek sunucuda |
|---|---|
| Telegram | ✅ Çalıştı |
| Otomatik güncelleme | ✅ Çalıştı |
| Let's Encrypt ile HTTPS sertifikası | ✅ Çalıştı |
| Sunucuda Claude Code girişi | ✅ Çalıştı |
| PostgreSQL'i yedekten döndürme | ✅ Çalıştı |
| Yönlendirme haritası ve gerçek API anahtarıyla asistan | ✅ Çalıştı |
| Gece güvenlik görevini kaldırma | ✅ Çalıştı |
| Windows'tan proje klasörü sürükleme | ✅ Çalıştı |

Bu tek bir sunucu, geliştiricinin kendi sunucusu; seninkinde farklı olabilir. Sende çalışan ya da çalışmayan bir şey olursa
[bildir](https://github.com/mustafawiped/terdesk/issues), tabloya eklensin.

## Şimdilik yok

macOS ve Linux sürümleri. Ara sunucu (ProxyJump), iki adımlı giriş, parola hatırlama. 2 MB'tan büyük ve UTF-8 olmayan dosyalar
düzenleyicide açılmaz. Kullanıcının kabuğu `fish` ise ters bölü içeren dosya adları sorun çıkarabilir.

## Geliştirme

Rust, Node.js 24 ve `cargo install tauri-cli --version "^2" --locked` gerekir. Derleme, testler ve deneme sunucusu:
[docs/gelistirme.md](docs/gelistirme.md). Katkı için: [CONTRIBUTING.md](CONTRIBUTING.md).

## Lisans

[MIT](LICENSE)
