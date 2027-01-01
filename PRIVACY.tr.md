# TerDesk gizlilik politikası

Son güncelleme: 1 Ocak 2027 · [English](PRIVACY.md)

Bu politika, [mustafawiped](https://github.com/mustafawiped) tarafından [github.com/mustafawiped/terdesk](https://github.com/mustafawiped/terdesk)
adresinde yayımlanan açık kaynak Windows uygulaması TerDesk'in bütün sürümlerini kapsar. Projeler, Yönlendirme, Asistan, Güvenlik, Telegram ve
Kod oturumları 0.3.0 sürümünden beri vardır; onlar için yazılanlar daha eski sürümlerde geçerli değildir. İki dil arasında fark olursa
[İngilizce metin](PRIVACY.md) geçerlidir.

## Kısaca

- TerDesk'te hesap, reklam, kullanım istatistiği ve hata raporu gönderimi yoktur. Yapımcısına hiçbir şey göndermez.
- Bilgisayarını SSH üzerinden **senin** seçtiğin sunuculara bağlar. Yazdıkların ve taşıdığın dosyalar o sunuculara gider.
- Sunucu listeni ve ayarlarını bilgisayarında saklar. SSH ve sudo parolaları hiçbir zaman diske yazılmaz.
- Bunların ötesindeki her şey, örneğin bir yapay zekâ sağlayıcısı ya da Telegram, ancak sen kurarsan kullanılır.

## Bilgisayarında ne saklanır

| Ne | Nerede |
|---|---|
| Sunucu listen: ad, adres, kapı, kullanıcı adı, giriş yöntemi, SSH anahtar dosyasının yolu ve renk. Parola da anahtarın kendisi de yoktur. | `%APPDATA%\dev.mustafawiped.terdesk\servers.json` |
| Onayladığın sunucuların kimlik anahtarları | `~/.ssh/known_hosts`; OpenSSH de bu dosyayı kullanır |
| Ayarlar: dil, görünüm, seçtiğin yapay zekâ sağlayıcısı, adresi ve modeli, kod oturumu kipi, projeler ve kod oturumları için son kullandığın klasörler | `%LOCALAPPDATA%\dev.mustafawiped.terdesk` |
| Yapay zekâ anahtarı; yalnızca bağlanırken "Bu bilgisayarda şifreli sakla" işaretliyse (başta işaretli gelir; kaldırırsan anahtar yalnızca bellekte durur) | `%APPDATA%\dev.mustafawiped.terdesk\ai-*.kilitli`, şifreli |

Saklanan yapay zekâ anahtarı Windows hesabına, varsa bilgisayarın güvenlik yongasına (TPM) da bağlı olarak şifrelenir. Kendi Windows hesabında
çalışan bir program ona yine de ulaşabilir. Anahtar saklıyken, onu kullanan bir pencereyi açtığında TerDesk o sağlayıcıya kendiliğinden bağlanır.

TerDesk ayrıca içindeki sunucuları listelemek için `~/.ssh/config` dosyasını, giriş yapmak için de seçtiğin SSH anahtar dosyasını okur. Özel anahtarın hiçbir yere gönderilmez.

**Yalnızca bellekte tutulanlar:** SSH ve sudo parolaları, anahtar parolaları, komut günlüğü ve asistanla konuşman. TerDesk'i kapatınca silinirler.

## Sunucularına ne gider

TerDesk, bağlandığın sunucuda komut çalıştırarak çalışır. Şifreli SSH bağlantısı üzerinden şunları gönderir:

- kullanıcı adını ve girişini (parola ya da anahtarın sende olduğunun kanıtı), yazdığında da sudo parolanı,
- pencerelerin arkasındaki komutları ve terminalde yazdıklarını; orada çalışan program isterse fare hareketlerini de,
- yüklediğin ya da düzenlediğin dosyaları ve proje klasörlerini. Proje klasöründeki `.env` dosyası da ötekilerle birlikte sunucuna gider.

Sunucunun yanıtları, örneğin dosyalar, kayıtlar ve süreç listeleri, gösterilmek üzere bilgisayarına gelir. TerDesk bilgisayarının ekranını
kaydetmez ve paylaşmaz.

Bazı bölümler sunucuda dosya bırakır; hepsi [rehberde](docs/guide.tr.md) yazar: projeler, gece güvenlik denetimi, Telegram görevlisi, kod oturumları,
küçük bir Nginx kaydı (saat, alan adı, yanıt kodu ve yanıtı veren hedef; ziyaretçinin adresi yoktur) ve asistanın değiştirdiği dosyaların eski halleri.
Sunucunun yöneticisi orada yaptıklarını görebilir.

## Başkalarına ne gider, ne zaman

Bu hizmetlerin her biri, aldığı bilgiyi kendi gizlilik politikasına göre işler.

| Kime | Ne zaman | Ne |
|---|---|---|
| **Anthropic (Claude)** | Asistanı kendi API anahtarınla bağlayıp ona yazdığında | Mesajların, sunucunun adı, sistemi, kullanıcı adı ve ev klasörü, açık TerDesk pencerelerinin başlıkları ve seçili satırları, bir de asistanın yanıt vermek için okudukları: kayıtlar, ayarlar, dosyalar, servis listeleri. Her okumada ayrıca sormaz; okuduğu her şeyin gönderilen hali konuşmada açılıp okunabilir. Onayladığın komutların çıktısı da gider. |
| **Seçtiğin yapay zekâ sağlayıcısı:** Anthropic, OpenAI, Google (Gemini) ya da yazdığın bir adres | Bir projeyi yapay zekâya sorduğunda | Dosya adları, `README` ve `package.json` gibi dosyaların metni, projenin komutları ve kaydının sonu. Gidecek metni göndermeden önce birebir okuyabilirsin. Kendi bilgisayarındaki [Ollama](https://ollama.com) ile dışarıya hiçbir şey çıkmaz. |
| **Anthropic (Claude Code)** | Sunucuna Claude Code kurup orada kullandığında ya da Telegram'dan verdiğin emirleri ona planlattığında | İstediklerin ve sunucuda okudukları. Girişini sunucuda Claude Code saklar. |
| **Telegram** | Kendi botunu bağladığında | Sunucunun, kapsayıcıların ve projelerin adları, sunucunun durumu ve bilinen açıklar; iş emrine izin verirsen emirlerin, komutlar ve çıktılarının sonu da. Botun anahtarı sunucuda, yalnızca yöneticinin okuyabildiği bir dosyada durur. |
| **[OSV](https://osv.dev), npm ve postgresql.org** | Güvenlik denetimini çalıştırdığında ya da gece denetimini açtığında | Sunucudaki paketlerin adları ve sürümleri. Soran sunucundur; bilgisayarının değil, sunucunun adresini görürler. |
| **Let's Encrypt** | HTTPS sertifikası istediğinde | Alan adı ve yazarsan e-posta adresin. |
| **İndirme kaynakları:** Ubuntu, Docker depoları, npm, nodejs.org ve claude.ai gibi | Sunucuya bir şey kurduğunda ya da güncellediğinde | Her indirmede görünen bilgiler: sunucunun adresi ve ne istendiği. |

**Gizli bilgiler ve yapay zekâ:** Metin bir yapay zekâ sağlayıcısına gitmeden önce TerDesk özel anahtarları, parola dosyalarını ve `.env` dosyalarındaki
değerleri çıkarır; bilinen parolaları ve yaygın anahtar biçimlerini kalan metinden siler. Bu, dosya adına ve kalıplara göre yapılır; alışılmadık
biçimde yazılmış bir gizli bilgi gözden kaçabilir. Sunucudaki kayıtlarda ve dosyalarda başka kişilerin kişisel bilgileri de olabilir. Seninkinde
varsa asistanı kullanmadan önce onları okumasını isteyip istemediğine karar ver. Bu silme, sunucudaki dosyaları kendisi okuyan Claude Code için geçerli değildir.

TerDesk veri satmaz, veriyi reklam için kullanmaz.

## Windows ve indirmeler

TerDesk güncellemeleri kendiliğinden denetlemez. Penceresini Windows'un bir parçası olan Microsoft Edge WebView2 çizer; eksikse kurulum dosyası onu Microsoft'tan indirir.
WebView2 için [Microsoft'un gizlilik bildirimi](https://privacy.microsoft.com/privacystatement) geçerlidir. TerDesk'i GitHub'dan indirir ya da winget ile
kurarsan GitHub ve Microsoft bu indirmeyi ötekiler gibi görür.

## Verilerini silme

- **Listedeki bir sunucu:** giriş ekranında **Listeden kaldır**'a bas. Onunla kullandığın klasörler, ayarları silene kadar ayarlarda kalır.
- **Saklanan yapay zekâ anahtarı:** anahtarın yanındaki **Sil**'e bas. Anahtarın kendisini iptal etmek için sağlayıcının sayfasını kullan.
- **TerDesk'in bilgisayarında tuttuğu her şey:** önce saklanan anahtarları sil, sonra uygulamayı **Delete the application data** kutusunu işaretleyerek kaldır
  ya da yukarıdaki iki `dev.mustafawiped.terdesk` klasörünü elle sil. `~/.ssh/known_hosts` içindeki kayıtlar kalır, çünkü onları OpenSSH de kullanır.
- **Sunucuda:** **Güvenlik denetimini kaldır**, denetimi, Telegram görevlisini ve botun anahtarını siler, veritabanı yedeklerini bırakır. Projedeki **Kaldır**,
  servisini ve kaydını siler, klasörünü bırakır. Kalanların yeri rehberde yazar.
- **Yukarıdaki hizmetlerde:** onlara başvur. TerDesk'in yapımcısında verinin kopyası yoktur; bu yüzden ona bakamaz, sana gönderemez ve silemez.

## Değişiklikler ve iletişim

TerDesk verileri başka türlü işlemeye başlarsa bu sayfa güncellenir; [geçmişi](https://github.com/mustafawiped/terdesk/commits/main/PRIVACY.tr.md)
her değişikliği gösterir. Soruların için [issue aç](https://github.com/mustafawiped/terdesk/issues). Issue'lar herkese açıktır; parola ve kişisel bilgi yazma.
