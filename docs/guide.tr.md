# Pencereler ayrıntılı olarak nasıl çalışır

[README'ye dön](../README.tr.md) · [English](guide.md)

TerDesk'in büyük pencerelerinde ne yaptığı, sunucuda ne bıraktığı ve kime ne gönderdiği.

- [Yönlendirme](#alan-adı-yönlendirme)
- [Asistan](#asistan)
- [Güvenlik](#bilinen-açıkları-kapatma) ve [Telegram](#telegramdan-rapor-ve-iş-emri)
- [Projeler](#klasörden-proje-çalıştırma)
- [Claude Code](#sunucuda-claude-code)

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
