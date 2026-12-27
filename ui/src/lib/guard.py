#!/usr/bin/python3 -I
"""TerDesk güvenlik görevi.

Sunucudaki Ubuntu paketlerini, kapsayıcıları ve TerDesk projelerini bilinen açıklarla karşılaştırır; izin verilmişse
düzeltmesi yayımlanmış olanları kapatır, bozulursa geri alır ve sonucu bildirir. Yalnızca Python'un kendi
kitaplığını kullanır, ek program indirmez. Ubuntu 20.04'ün Python 3.8'iyle de çalışmalıdır.

  tara              yalnızca bakar, hiçbir şeyi değiştirmez; sonucu JSON olarak yazar
  calis [--yeniden] bakar, kapatır, bildirir (--yeniden: daha önce olmayanları da yeniden dener)
  kurtar            yarıda kalmış bir değişikliği geri alır
  telegram-ad       girdideki bot anahtarını sınar ve kaydeder
  telegram-bekle K  bota "/start K" yazılmasını bekler, yazan sohbeti kaydeder
  telegram-dene     deneme bildirimi gönderir

Dışarıya yalnızca paket adları ve sürümleri (OSV, npm), sürüm listesi isteği (PostgreSQL) ve bildirim (Telegram) gider.
"""
import calendar
import concurrent.futures
import contextlib
import fcntl
import gzip
import hashlib
import http.client
import json
import os
import pwd
import re
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

CONFIG = "/etc/terdesk/guvenlik.json"
TELEGRAM = "/etc/terdesk/telegram.json"
STATE = "/var/lib/terdesk/guvenlik"
OSV = os.environ.get("TERDESK_OSV", "https://api.osv.dev")
TELEGRAM_API = os.environ.get("TERDESK_TELEGRAM_API", "https://api.telegram.org")
NPM = "https://registry.npmjs.org"
PUBLISHED = {}
PG_VERSIONS = "https://www.postgresql.org/versions.json"

ORDER = ["critical", "high", "medium", "low", "unknown"]
NAMES = {"moderate": "medium", "important": "high", "negligible": "low", "none": "low"}
# Resmi imajların sürümünü taşıyan ortam değişkenleri ve OSV'deki karşılıkları. Bunlar için yalnızca haber verilir.
KNOWN = {
    "NGINX_VERSION": "nginx", "REDIS_VERSION": "redis", "NODE_VERSION": "node", "MYSQL_VERSION": "mysql", "MARIADB_VERSION": "mariadb",
    "MONGO_VERSION": "mongodb", "RABBITMQ_VERSION": "rabbitmq", "PHP_VERSION": "php", "PYTHON_VERSION": "python",
}
SUITES = {"11": "bullseye", "12": "bookworm", "13": "trixie", "14": "forky"}
GB = 1 << 30

TEXT = {
    "tr": {
        "auto": "Sıradaki çalışmada kendiliğinden kapatılacak.",
        "nofix": "Düzeltmesi henüz yayımlanmadı. Yayımlanınca haber veririm.",
        "major": "Bu ana sürümde düzeltmesi yok; daha yeni bir ana sürüme geçmek gerekiyor ({0}). Uygulamayı bozabileceği için kendiliğinden yapılmaz.",
        "eol": "PostgreSQL {0} artık güvenlik düzeltmesi almıyor. Yeni bir ana sürüme geçmek gerekiyor; veriyi dönüştürdüğü için kendiliğinden yapılmaz.",
        "skipped": "Bunu otomatik kapatmanın dışında bıraktın.",
        "level": "Yalnızca yüksek ve kritik açıklar kendiliğinden kapatılıyor.",
        "off": "Otomatik kapatma açık değil.",
        "prebuilt": "Projenin kaynağı bu sunucuda değil. Kendi bilgisayarında next@{0} sürümüne yükseltip yeniden gönder.",
        "manager": "Bu projede {0} kullanılıyor; yalnızca npm projelerini kendim yükseltebiliyorum. Projede next@{1} sürümüne yükseltip yeniden derle.",
        "workspace": "Proje birden çok paketten oluşuyor. next@{0} sürümüne elle yükseltip yeniden derle.",
        "changed": "Proje dosyaları son derlemeden sonra değişmiş. Yarım bir işi yayına almamak için dokunmadım; projeyi yeniden çalıştırınca devam ederim.",
        "swarm": "Swarm servisi. {0} sürümüne servisin tanımından yükselt.",
        "composegone": "Compose dosyası sunucuda bulunamadı. {0} sürümüne elle yükselt.",
        "composedrift": "Compose dosyası, kapsayıcı başlatıldıktan sonra değişmiş. Önce `docker compose up -d` ile güncel haline getir.",
        "composeline": "Compose dosyasında imaj satırını güvenle bulamadım. {0} sürümüne elle yükselt.",
        "nocompose": "Sunucuda `docker compose` yok, bu yüzden elle yükseltmek gerekiyor ({0}).",
        "novolume": "Veritabanının verisi bir Docker biriminde değil, kapsayıcının içinde. Yenilenirse silinirdi; önce veriyi bir birime taşı.",
        "pgdown": "postgresql.org yanıt vermediği için düzeltilmiş sürümü öğrenemedim. Sıradaki çalışmada yeniden bakarım.",
        "autoremove": "Durunca silinen (--rm) bir kapsayıcı; yenilemek güvenli değil.",
        "shared": "Başka bir kapsayıcı bunun ağını kullanıyor; yenilemek onu da koparırdı.",
        "derived": "Bu imaj resmi PostgreSQL imajı değil. PostgreSQL {0} içeren yeni sürümünü yayımlayanından al.",
        "image": "İmajın yeni sürümünü al ve kapsayıcıyı yeniden oluştur. Bunun için kendiliğinden bir şey yapılmaz.",
        "deps": "Kendi bilgisayarında `npm audit fix` çalıştırıp yeniden gönder. Onun kapatamadıkları, o paketi kullanan yazılımın yeni sürümünü bekler.",
        "depsname": "Projenin öteki paketleri",
        "notyet": "{0} yayımlandı ama imajı henüz çıkmamış. Yarın yeniden bakarım.",
        "failed": "Denendi ama olmadı, eski haline döndürüldü: {0}",
        "stuck": "Denendi ama olmadı ve eskisi de geri gelmedi. Hemen bak: {0}",
        "oldimage": "Çalışan kapsayıcının imajı Docker'da artık yok; geri dönülemeyeceği için dokunulmadı. Projeyi bir kez yeniden çalıştır.",
        "space": "Diskte yeterli yer yok (en az {0} GB boş olmalı).",
        "memory": "Projeyi derlemek için yeterli bellek yok.",
        "backup": "Yedek alınamadı, bu yüzden dokunulmadı.",
        "pgask": "Veritabanına bağlanıp durumunu okuyamadım, bu yüzden dokunmadım.",
        "surprise": "beklenmeyen bir hata ({0}); ayrıntısı kaydında",
        "sick": "yeni sürüm sağlıklı çalışmadı",
        "version": "yenilendi ama sürüm beklenen gibi değil",
        "build": "derleme hata verdi",
        "lock": "paket listesi güncellenemedi",
        "collation": "yeni imajın sıralama kuralları farklı; dizinler bozulabilirdi",
        "dbs": "veritabanlarının listesi değişti",
        "nobuild": "Projenin derlenmiş hali bulunamadı. Projeyi bir kez yeniden çalıştır.",
        "dpkg": "Yarım kalmış bir paket kurulumu var. Güncellemeler penceresinden bitir.",
        "apt": "Ubuntu güncellemeleri kurulamadı: {0}",
        "docker": "Docker'a bağlanılamadı; kapsayıcılara bakılamadı.",
        "dockerroot": "Kapsayıcılara bakmak için yönetici yetkisi gerekiyor.",
        "unknown": "İçinde tanıdığım bir şey yok. Bu, güvenli olduğu anlamına gelmez.",
        "unread": "İçine bakılamadı.",
        "source": "Açık veritabanına ulaşılamadı: {0}",
        "release": "Ubuntu'nun bu sürümü artık güvenlik güncellemesi almıyor olabilir; veritabanında karşılığı yok.",
        "n_closed": "Kapatıldı",
        "n_failed": "Olmadı",
        "n_open": "Sana kalan",
        "n_reboot": "Sunucunun yeniden başlatılması gerekiyor; çekirdek düzeltmeleri ancak o zaman geçerli olur.",
        "n_local": "Bilgisayarındaki projede de next@{0} sürümüne yükselt; yoksa bir sonraki gönderimde açık geri gelir.",
        "n_error": "Güvenlik denetimi bu gece tamamlanamadı: {0}",
        "n_fine": "Haftalık özet: denetim çalışıyor. Bu hafta kapatılan: {0}, sana kalan: {1}.",
        "n_test": "TerDesk güvenlik bildirimleri buraya gelecek.",
        "n_more": "ve {0} tane daha",
        "n_down": "{0} artık yanıt vermiyor. Yeniden başlattım ama düzelmedi; hemen bak.",
        "n_recovered": "Yarıda kalmış bir güncelleme geri alındı: {0}",
        "s_scan": "Bakılıyor: {0}",
        "s_fix": "Kapatılıyor: {0}",
        "s_backup": "Yedek alınıyor: {0}",
        "s_check": "Sınanıyor: {0}",
        "s_ask": "Bilinen açıklarla karşılaştırılıyor",
        "t_token": "Telegram bu anahtarı tanımadı. BotFather'ın verdiği anahtarın tamamını yapıştır.",
        "t_net": "Sunucu Telegram'a ulaşamadı.",
        "t_hook": "Bu bot başka bir programda kullanılıyor. BotFather'da yeni bir bot aç.",
        "t_wait": "Bottan mesaj gelmedi. Telegram'da bağlantıyı açıp Başlat'a bas, sonra yeniden dene.",
    },
    "en": {
        "auto": "Will be closed by itself on the next run.",
        "nofix": "No fix has been published yet. You will hear when there is one.",
        "major": "There is no fix in this major version; it needs a newer one ({0}). That can break the app, so it is not done by itself.",
        "eol": "PostgreSQL {0} no longer gets security fixes. It needs a new major version; that converts the data, so it is not done by itself.",
        "skipped": "You left this out of automatic fixing.",
        "level": "Only high and critical holes are closed by themselves.",
        "off": "Automatic fixing is not turned on.",
        "prebuilt": "The project's source is not on this server. Upgrade to next@{0} on your own computer and send it again.",
        "manager": "This project uses {0}; only npm projects can be upgraded here. Upgrade it to next@{1} and build again.",
        "workspace": "The project has several packages. Upgrade it to next@{0} by hand and build again.",
        "changed": "Project files changed after the last build. Left alone so that unfinished work does not go live; run the project again and this will continue.",
        "swarm": "A Swarm service. Upgrade it to {0} in the service's definition.",
        "composegone": "The compose file was not found on the server. Upgrade to {0} by hand.",
        "composedrift": "The compose file changed after the container was started. Apply it first with `docker compose up -d`.",
        "composeline": "The image line could not be found safely in the compose file. Upgrade to {0} by hand.",
        "nocompose": "The server has no `docker compose`, so this must be upgraded by hand ({0}).",
        "novolume": "The database keeps its data inside the container, not in a Docker volume. Replacing it would delete the data; move it to a volume first.",
        "pgdown": "postgresql.org did not answer, so the fixed version is not known. The next run looks again.",
        "autoremove": "This container is deleted when it stops (--rm); replacing it is not safe.",
        "shared": "Another container uses this one's network; replacing it would cut that one off too.",
        "derived": "This is not the official PostgreSQL image. Get a newer one with PostgreSQL {0} from its publisher.",
        "image": "Get a newer version of the image and create the container again. Nothing is done by itself here.",
        "deps": "Run `npm audit fix` on your own computer and send it again. What that cannot close waits for a new version of whatever uses the package.",
        "depsname": "Other packages of the project",
        "notyet": "{0} is out but its image is not published yet. Will look again tomorrow.",
        "failed": "Tried, did not work, and put back as it was: {0}",
        "stuck": "Tried, did not work, and the old one did not come back either. Look at it now: {0}",
        "oldimage": "Docker no longer has the image of the running container; with no way back, nothing was touched. Run the project again once.",
        "space": "Not enough disk space (at least {0} GB must be free).",
        "memory": "Not enough memory to build the project.",
        "backup": "The backup failed, so nothing was touched.",
        "pgask": "Could not connect to the database to read its state, so nothing was touched.",
        "surprise": "an unexpected error ({0}); its log has the details",
        "sick": "the new version did not run properly",
        "version": "it was replaced but the version is not the expected one",
        "build": "the build failed",
        "lock": "the package list could not be updated",
        "collation": "the new image sorts text differently; indexes could have been damaged",
        "dbs": "the list of databases changed",
        "nobuild": "The built project was not found. Run the project again once.",
        "dpkg": "A package installation was left unfinished. Finish it in the Updates window.",
        "apt": "Ubuntu updates could not be installed: {0}",
        "docker": "Could not connect to Docker; containers were not checked.",
        "dockerroot": "Checking containers needs administrator rights.",
        "unknown": "Nothing in here is recognised. That does not mean it is safe.",
        "unread": "Could not look inside.",
        "source": "The vulnerability database could not be reached: {0}",
        "release": "This Ubuntu release may no longer get security updates; the database does not know it.",
        "n_closed": "Closed",
        "n_failed": "Did not work",
        "n_open": "Left for you",
        "n_reboot": "The server needs a restart; kernel fixes only take effect then.",
        "n_local": "Also upgrade the project on your computer to next@{0}; otherwise the hole returns the next time you send it.",
        "n_error": "The security check could not finish tonight: {0}",
        "n_fine": "Weekly summary: the check is running. Closed this week: {0}, left for you: {1}.",
        "n_test": "TerDesk security notices will arrive here.",
        "n_more": "and {0} more",
        "n_down": "{0} stopped answering. It was restarted but that did not help; look at it now.",
        "n_recovered": "An update that was cut off has been undone: {0}",
        "s_scan": "Looking at {0}",
        "s_fix": "Closing: {0}",
        "s_backup": "Backing up {0}",
        "s_check": "Testing {0}",
        "s_ask": "Comparing with known holes",
        "t_token": "Telegram does not know this key. Paste the whole key that BotFather gave you.",
        "t_net": "The server could not reach Telegram.",
        "t_hook": "Another program uses this bot. Create a new bot in BotFather.",
        "t_wait": "No message came from the bot. Open the link in Telegram, press Start, then try again.",
    },
}
LANG = "tr"


def say(key, *args):
    return TEXT.get(LANG, TEXT["en"])[key].format(*args)


class Refused(Exception):
    """Dokunulmadı; metni kullanıcıya gösterilir."""


class Failed(Exception):
    """Değişiklik başladı ama olmadı; geri alınmalı."""


# ------------------------------------------------------------ küçük araçlar

def log(text):
    print(text, file=sys.stderr, flush=True)


def run(args, timeout=600, data=None, quiet=False, env=None, cwd=None):
    """Komutu çalıştırır; ne çalıştığı günlükte kalır."""
    if not quiet:
        log("$ " + " ".join(args))
    try:
        r = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, env=env, cwd=cwd,
                           stdin=subprocess.DEVNULL if data is None else None)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 127, "", str(e)
    out, err = r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace")
    if r.returncode and not quiet:
        log((err or out)[-4000:])
    return r.returncode, out, err


def fetch(url, body=None, timeout=20, headers=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url, data, {"User-Agent": "terdesk", "Content-Type": "application/json", "Accept-Encoding": "gzip", **(headers or {})})
    for wait in (1, 4, None):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as r:
                body = r.read()
                return json.loads(gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body)
        except urllib.error.HTTPError as e:
            if wait is None or (e.code < 500 and e.code != 429):
                raise
        except (OSError, ValueError, http.client.HTTPException) as e:
            if wait is None:
                raise
            log("yeniden denenecek: %s (%s)" % (url, type(e).__name__))
        time.sleep(wait)


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json(path, value, mode=0o600, gid=0):
    """Yarım kalan yazma eskisini bozmaz."""
    fd, temp = tempfile.mkstemp(dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
        os.chown(temp, 0, gid)
        os.chmod(temp, mode)
        os.replace(temp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(temp)
        raise


@contextlib.contextmanager
def acting_as(uid, gid):
    """Kullanıcının klasörüne root olarak yazılmaz: araya konmuş bir bağlantı sistem dosyasını ezdirebilirdi."""
    if os.geteuid() != 0 or uid == 0:
        yield
        return
    groups = os.getgroups()
    os.setgroups([])
    os.setegid(gid)
    os.seteuid(uid)
    try:
        yield
    finally:
        os.seteuid(0)
        os.setegid(0)
        os.setgroups(groups)


def read_text(path, owner=None):
    """`owner` verilirse dosya onun yetkisiyle okunur: bağlantı üzerinden root dosyası okutulamaz."""
    with acting_as(owner.pw_uid, owner.pw_gid) if owner else contextlib.nullcontext():
        with open(path, encoding="utf-8", newline="") as f:
            return f.read()


def write_text(path, text, uid, gid):
    with acting_as(uid, gid):
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644), "w", encoding="utf-8", newline="") as f:
            f.write(text)


def free_space(path):
    s = os.statvfs(path)
    return s.f_bavail * s.f_frsize


def when(iso):
    """Docker'ın zamanı: 2026-01-02T03:04:05.678Z ya da +03:00."""
    m = re.match(r"(\d+-\d+-\d+T\d+:\d+:\d+)(?:\.\d+)?(?:Z|([+-])(\d\d):(\d\d))?", iso or "")
    if not m:
        return 0
    t = calendar.timegm(time.strptime(m.group(1), "%Y-%m-%dT%H:%M:%S"))
    return t - (int(m.group(3)) * 3600 + int(m.group(4)) * 60) * (1 if m.group(2) == "+" else -1) if m.group(2) else t


# ------------------------------------------------------------ sürümler ve açık kayıtları

def version_key(v):
    """npm sırası: 15.0.0-canary.2 < 15.0.0-canary.10 < 15.0.0."""
    main, _, pre = v.split("+")[0].lstrip("v").partition("-")
    numbers = [int(n) if n.isdigit() else 0 for n in main.split(".")[:3]]
    numbers += [0] * (3 - len(numbers))
    parts = [(0, int(p), "") if p.isdigit() else (1, 0, p) for p in pre.split(".")] if pre else [(2, 0, "")]
    return numbers, parts


def is_affected(record, version):
    v = version_key(version)
    for events in record["ranges"]:
        inside = False
        for kind, at in events:
            if kind == "introduced" and (at == "0" or v >= version_key(at)):
                inside = True
            elif kind == "fixed" and v >= version_key(at):
                inside = False
            elif kind == "last_affected" and v > version_key(at):
                inside = False
        if inside:
            return True
    return False


def severity(vuln):
    if vuln["id"].startswith("MAL-"):
        return "critical"
    word = next((s["score"] for s in vuln.get("severity") or [] if s.get("type") == "Ubuntu"), None)
    word = str(word or (vuln.get("database_specific") or {}).get("severity") or "unknown").lower()
    word = NAMES.get(word, word)
    return word if word in ORDER else "unknown"


def digest(vuln, package=None):
    """Kaydın işe yarayan kısmı. `package` verilirse o paketin etkilenen sürüm aralıkları da."""
    names = [vuln["id"]] + (vuln.get("aliases") or []) + (vuln.get("upstream") or [])
    text = (vuln.get("summary") or vuln.get("details") or "").strip().split("\n")[0]
    ranges = []
    for a in vuln.get("affected") or []:
        if package and (a.get("package") or {}).get("name") == package:
            for r in a.get("ranges") or []:
                if r.get("type") != "GIT":
                    ranges.append([list(e.items())[0] for e in r.get("events") or []])
    return {
        "id": next((n for n in names if n.startswith("CVE-")), vuln["id"]), "osv": vuln["id"], "severity": severity(vuln),
        "text": text[:240], "ranges": ranges,
    }


def usable(vuln):
    return not vuln.get("withdrawn")


class Database:
    """OSV sorguları. Ayrıntılar diskte saklanır: her gece yalnızca yeni ya da değişmiş kayıtlar iner."""

    def __init__(self, path):
        self.path = path
        self.known = read_json(path, {}) if path else {}
        self.packages = {}

    def package(self, name, ecosystem):
        """Bir paketin bütün kayıtları, aralıklarıyla."""
        key = (name, ecosystem)
        if key not in self.packages:
            found, token = [], None
            while True:
                body = {"package": {"name": name, "ecosystem": ecosystem}}
                if token:
                    body["page_token"] = token
                answer = fetch(OSV + "/v1/query", body)
                found += [digest(v, name) for v in answer.get("vulns") or [] if usable(v)]
                token = answer.get("next_page_token")
                if not token:
                    break
            self.packages[key] = found
        return self.packages[key]

    def holes(self, name, ecosystem, version):
        return [r for r in self.package(name, ecosystem) if is_affected(r, version)]

    def many(self, items):
        """[(ad, ekosistem, sürüm)] → her biri için kayıt listesi."""
        found = [[] for _ in items]
        waiting = [(i, None) for i in range(len(items))]
        while waiting:
            part, waiting = waiting[:900], waiting[900:]
            queries = []
            for i, token in part:
                name, ecosystem, version = items[i]
                q = {"package": {"name": name, "ecosystem": ecosystem}, "version": version}
                if token:
                    q["page_token"] = token
                queries.append(q)
            for (i, _), r in zip(part, fetch(OSV + "/v1/querybatch", {"queries": queries}, timeout=90)["results"]):
                found[i] += [(v["id"], v.get("modified")) for v in r.get("vulns") or []]
                if r.get("next_page_token"):
                    waiting.append((i, r["next_page_token"]))
        need = {k: m for ids in found for k, m in ids if self.known.get(k, {}).get("modified") != m}
        with concurrent.futures.ThreadPoolExecutor(12) as pool:
            for (key, modified), v in zip(need.items(), pool.map(lambda k: fetch(OSV + "/v1/vulns/" + urllib.parse.quote(k)), need)):
                self.known[key] = {**digest(v), "modified": modified, "gone": not usable(v)}
        return [[self.known[k] for k, _ in ids if not self.known[k]["gone"]] for ids in found]

    def save(self):
        if self.path:
            write_json(self.path, self.known)


def ranked(records):
    """Aynı açığın birden çok kaydı olabilir; en ağırı kalır."""
    best = {}
    for r in sorted(records, key=lambda r: ORDER.index(r["severity"])):
        best.setdefault(r["id"], r)
    return list(best.values())


def issue(package, version, records, to=None, state="open", why=""):
    top = ranked(records)
    return {
        "package": package, "from": version, "to": to, "worst": top[0]["severity"] if top else "unknown", "count": len(top),
        "holes": [{"id": r["id"], "severity": r["severity"], "text": r["text"], "url": "https://osv.dev/vulnerability/" + r["osv"]} for r in top[:12]],
        "state": state, "why": why,
    }


def best_upgrade(records, current, versions):
    """Aynı ana sürümde en az açık bırakan, eşitse en yakın sürüm. Şimdikinden iyisi yoksa None."""
    def left(v):
        n = [0] * len(ORDER)
        for r in records:
            if is_affected(r, v):
                n[ORDER.index(r["severity"])] += 1
        return n
    here = version_key(current)
    same = sorted((v for v in versions if "-" not in v and version_key(v)[0][0] == here[0][0] and version_key(v) > here), key=version_key)
    if not same:
        return None
    best = min(same, key=lambda v: (left(v), version_key(v)))
    return best if left(best) < left(current) else None


# ------------------------------------------------------------ Docker

class DockerSocket(http.client.HTTPConnection):
    def __init__(self, timeout):
        super().__init__("docker", timeout=timeout)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect("/var/run/docker.sock")


def docker(method, path, body=None, timeout=120):
    if method != "GET":
        log("docker api: %s %s" % (method, path))
    c = DockerSocket(timeout)
    try:
        c.request(method, path, None if body is None else json.dumps(body), {"Content-Type": "application/json"})
        r = c.getresponse()
        text = r.read().decode("utf-8", "replace")
        if r.status >= 400:
            raise OSError("docker %s %s: %s %s" % (method, path, r.status, text.strip()[:400]))
        return json.loads(text) if text.strip() else None
    finally:
        c.close()


def inspect(name):
    return docker("GET", "/containers/%s/json" % urllib.parse.quote(name))


def image_of(ref):
    return docker("GET", "/images/%s/json" % urllib.parse.quote(ref, safe="/:@"))


def env_of(config):
    return dict(e.split("=", 1) for e in (config.get("Env") or []) if "=" in e)


PACKAGE = re.compile(r"(?:^|/)node_modules/((?:@[^/]+/)?[^/@][^/]*)/package\.json$")
GLOBAL = re.compile(r"^\.?/?(?:usr/|opt/)")  # npm'in kendisi; projenin parçası değil


def package_name(text):
    try:
        p = json.loads(text)
        name, version = p.get("name"), p.get("version")
        return (name, version) if isinstance(name, str) and isinstance(version, str) and re.match(r"\d", version) else None
    except (ValueError, AttributeError):
        return None


def packages_in_container(cid):
    """Kapsayıcının dosyalarını akarken okur: içinde komut çalıştırmaz, diske açmaz. Birimler dahil değildir."""
    found = set()
    c = DockerSocket(600)
    try:
        c.request("GET", "/containers/%s/export" % cid)
        r = c.getresponse()
        if r.status != 200:
            raise OSError("export: %s" % r.status)
        with tarfile.open(fileobj=r, mode="r|") as tar:
            for m in tar:
                if m.isreg() and m.size < 1 << 20 and PACKAGE.search(m.name) and not GLOBAL.match(m.name):
                    p = package_name(tar.extractfile(m).read())
                    if p:
                        found.add(p)
                tar.members = []  # Yoksa tarfile yüz binlerce üyeyi bellekte tutar.
    finally:
        c.close()
    return found


def packages_on_disk(top):
    """`top/node_modules` içindeki paketler, iç içe olanlar dahil."""
    found = set()
    if not os.path.isdir(os.path.join(top, "node_modules")):
        return found
    for folder, dirs, files in os.walk(os.path.join(top, "node_modules")):
        if "package.json" in files:
            path = os.path.join(folder, "package.json")
            if PACKAGE.search(path) and not os.path.islink(path):
                with contextlib.suppress(OSError):
                    if os.path.getsize(path) < 1 << 20:
                        with open(path, "rb") as f:
                            p = package_name(f.read())
                        if p:
                            found.add(p)
    return found


# ------------------------------------------------------------ yanıt veriyor mu

def answer(host, port):
    """HTTP kodu, yalnızca bağlanıyorsa "tcp", hiçbiri değilse None."""
    try:
        c = http.client.HTTPConnection(host, port, timeout=6)
        try:
            c.request("GET", "/", headers={"User-Agent": "terdesk"})
            return c.getresponse().status
        finally:
            c.close()
    except http.client.HTTPException:
        return "tcp"
    except OSError:
        try:
            socket.create_connection((host, port), 3).close()
            return "tcp"
        except OSError:
            return None


def answers(ins):
    """Kapsayıcının dinlediği kapıların yanıtları."""
    out = {}
    ips = [n["IPAddress"] for n in (ins["NetworkSettings"].get("Networks") or {}).values() if n.get("IPAddress")]
    for spec in ins["NetworkSettings"].get("Ports") or {}:
        port, _, kind = spec.partition("/")
        if kind == "tcp" and ips:
            got = answer(ips[0], int(port))
            if got is not None:
                out[port] = got
    return out


def still_fine(before, now):
    return all(now.get(p) is not None and (b == "tcp" or now[p] == "tcp" or b >= 500 or now[p] < 500) for p, b in before.items())


def settled(name, before, seconds=120):
    """Kapsayıcı ayakta, sağlıklı, yeniden başlamıyor ve eskiden yanıt veren kapıları yine yanıt veriyor mu?"""
    good, seen, restarts, limit = 0, 0, None, time.time() + seconds
    while time.time() < limit:
        try:
            i = inspect(name)
            s = i["State"]
            health = (s.get("Health") or {}).get("Status")
            if health == "unhealthy" or (not s["Running"] and not s.get("Restarting") and i["HostConfig"]["RestartPolicy"]["Name"] in ("", "no")):
                return False
            count = i.get("RestartCount", 0)
            restarts = count if restarts is None else restarts
            if count - restarts >= 3:  # Durmadan çöküyor: beklemek yalnızca kapalı kaldığı süreyi uzatır.
                return False
            if count != seen:
                good, seen = 0, count
            ok = s["Running"] and not s.get("Restarting") and health in (None, "none", "healthy") and still_fine(before, answers(i))
        except (OSError, KeyError):
            ok = False
        good = good + 1 if ok else 0
        if good >= 3:
            return True
        time.sleep(2)
    return False


# ------------------------------------------------------------ compose

class Compose:
    """Kapsayıcıyı başlatan compose projesi; etiketlerinden bulunur."""

    def __init__(self, ins, to):
        labels = ins["Config"].get("Labels") or {}
        prefix = "com.docker.compose."
        self.service = labels[prefix + "service"]
        folder = labels.get(prefix + "project.working_dir", "")
        self.files = [f for f in labels.get(prefix + "project.config_files", "").split(",") if f]
        if not self.files or not all(os.path.isfile(f) for f in self.files):
            raise Refused(say("composegone", to))
        if run(["docker", "compose", "version"], quiet=True)[0]:
            raise Refused(say("nocompose", to))
        self.base = ["docker", "compose", "-p", labels[prefix + "project"], "--project-directory", folder]
        for f in self.files:
            self.base += ["-f", f]
        for e in filter(None, labels.get(prefix + "project.environment_file", "").split(",")):
            self.base += ["--env-file", e]
        # Dosya sonradan değiştiyse `up`, kullanıcının henüz istemediği değişiklikleri de uygulardı.
        code, out, _ = run(self.base + ["config", "--hash", self.service], quiet=True)
        if code or out.split()[-1:] != [labels.get(prefix + "config-hash")]:
            raise Refused(say("composedrift"))

    def config(self):
        code, out, _ = run(self.base + ["config", "--format", "json"], quiet=True)
        if code:
            raise Failed(say("sick"))
        return json.loads(out)

    def up(self):
        return run(self.base + ["up", "-d", "--no-deps", "--no-build", self.service], timeout=900)[0] == 0


def image_line(text, service, old, new):
    """`services: <ad>: image: <eski>` satırını değiştirir. Emin olunamayan her durumda None."""
    lines, inside, depth, own, child = text.split("\n"), False, None, False, None
    hits = []
    for n, line in enumerate(lines):
        bare = line.rstrip("\r")
        if not bare.strip() or bare.lstrip().startswith("#"):
            continue
        indent = len(bare) - len(bare.lstrip(" "))
        if indent == 0:
            inside, depth, own = bool(re.match(r"services:\s*(#.*)?$", bare)), None, False
            continue
        if not inside:
            continue
        depth = depth or indent
        if indent == depth:
            own, child = bool(re.match(r"\s*([\"']?)%s\1:\s*(#.*)?$" % re.escape(service), bare)), None
        elif own:
            child = child or indent
            m = re.match(r"(\s*image:\s*)([\"']?)([^\s\"'#]+)\2(\s*(?:#.*)?\r?)$", line)
            if m and indent == child and m.group(3) == old:
                hits.append((n, m.group(1) + m.group(2) + new + m.group(2) + m.group(4)))
    if len(hits) != 1:
        return None
    lines[hits[0][0]] = hits[0][1]
    return "\n".join(lines)


# ------------------------------------------------------------ kapsayıcıyı yenileme

def replacement(ins, old_image, image):
    """Aynı kapsayıcı, yeni imajla. İmajdan gelen varsayılanlar taşınmaz; yoksa eski sürümün ayarları yenisini ezerdi."""
    config, base = dict(ins["Config"]), old_image.get("Config") or {}
    same_entry = config.get("Entrypoint") == base.get("Entrypoint")
    for key in ("Entrypoint", "WorkingDir", "User", "Healthcheck", "StopSignal", "OnBuild", "Shell", "ExposedPorts", "Volumes"):
        if config.get(key) == base.get(key):
            config.pop(key, None)
    if same_entry and config.get("Cmd") == base.get("Cmd"):
        config.pop("Cmd", None)
    config["Env"] = [e for e in config.get("Env") or [] if e not in (base.get("Env") or [])]
    config["Labels"] = {k: v for k, v in (config.get("Labels") or {}).items() if (base.get("Labels") or {}).get(k) != v}
    config.pop("MacAddress", None)
    if config.get("Hostname") == ins["Id"][:12]:
        config.pop("Hostname")
    host = dict(ins["HostConfig"])
    mode = host.get("NetworkMode") or "default"
    if mode == "host" or mode.startswith("container:"):
        config.pop("Hostname", None)
        config.pop("Domainname", None)
    # Adsız birimler ayarda görünmez, yalnızca bağlama listesindedir. Taşınmazsa veri geride kalırdı.
    binds = list(host.get("Binds") or [])
    taken = {b.split(":")[1] for b in binds if ":" in b} | {m.get("Target") for m in host.get("Mounts") or []}
    for m in ins.get("Mounts") or []:
        if m["Type"] == "volume" and m["Destination"] not in taken:
            binds.append("%s:%s%s" % (m["Name"], m["Destination"], "" if m.get("RW", True) else ":ro"))
    host["Binds"] = binds
    ports = {k: [dict(p) for p in v or []] for k, v in (host.get("PortBindings") or {}).items()}
    for k, v in ports.items():
        real = (ins["NetworkSettings"].get("Ports") or {}).get(k) or []
        for p in v:
            if not p.get("HostPort") and real:
                p["HostPort"] = real[0]["HostPort"]
    host["PortBindings"] = ports
    nets = {}
    if mode != "none" and mode != "host" and not mode.startswith("container:"):
        for name, n in (ins["NetworkSettings"].get("Networks") or {}).items():
            aliases = [a for a in n.get("Aliases") or [] if a != ins["Id"][:12]]
            nets[name] = {} if name == "bridge" else {"IPAMConfig": n.get("IPAMConfig"), "Aliases": aliases, "Links": n.get("Links"), "DriverOpts": n.get("DriverOpts")}
    first = mode if mode in nets else "bridge" if "bridge" in nets else next(iter(nets), None)
    body = {**config, "Image": image, "HostConfig": host, "NetworkingConfig": {"EndpointsConfig": {first: nets[first]} if first else {}}}
    return body, {k: v for k, v in nets.items() if k != first}


def replaceable(ins, everything):
    if ins["HostConfig"].get("AutoRemove"):
        raise Refused(say("autoremove"))
    name = ins["Name"].lstrip("/")
    for other in everything:
        mode = other["HostConfig"].get("NetworkMode") or ""
        if mode in ("container:" + ins["Id"], "container:" + name) or any(l.split(":")[0].lstrip("/") == name for l in other["HostConfig"].get("Links") or []):
            raise Refused(say("shared"))


def keep_image(ins):
    """Çalışan imaja ikinci bir ad verir. Adı yeni imaja geçen eski imajı Docker kendiliğinden silebilir; o zaman geri dönülemezdi."""
    safe = re.sub(r"[^a-z0-9]+", "-", ins["Name"].lower()).strip("-")
    ref = "terdesk-eski/%s:%s" % (safe or "x", ins["Image"].split(":")[-1][:12])
    if run(["docker", "tag", ins["Image"], ref])[0]:
        raise Refused(say("oldimage"))
    return ref


class Journal:
    """Değişiklik sürerken nasıl geri alınacağı diskte durur: elektrik kesilse de `kurtar` tamamlar."""
    path = STATE + "/yarim.json"

    @classmethod
    def open(cls, **plan):
        write_json(cls.path, plan)
        return plan

    @classmethod
    def close(cls):
        with contextlib.suppress(FileNotFoundError):
            os.unlink(cls.path)

    @classmethod
    def undo(cls, plan):
        """Eski hale döner. True: eskisi yeniden çalışıyor."""
        log("geri alınıyor: %s" % plan["name"])
        for path, text, uid, gid in plan.get("files", []):
            write_text(path, text, uid, gid)
        for image, ref in plan.get("tags", []):
            run(["docker", "tag", image, ref])
        ok = True
        if plan["kind"] == "run":
            with contextlib.suppress(OSError):
                now = inspect(plan["name"])
                if now["Id"] != plan["old"]:
                    # Eskisi yoksa iş zaten bitmişti; yenisi kalır.
                    inspect(plan["old"])
                    docker("DELETE", "/containers/%s?force=1" % now["Id"])
            try:
                old = inspect(plan["old"])
                if old["Name"].lstrip("/") != plan["name"]:
                    docker("POST", "/containers/%s/rename?name=%s" % (plan["old"], plan["name"]))
                if not old["State"]["Running"]:
                    docker("POST", "/containers/%s/start" % plan["old"])
            except OSError as e:
                log(str(e))
        elif plan["kind"] == "compose":
            run(plan["base"] + ["up", "-d", "--no-deps", "--no-build", plan["service"]], timeout=900)
        elif plan["kind"] == "service":
            ok = Service.restore(plan)
        if plan["kind"] in ("run", "compose"):
            ok = settled(plan["name"], plan.get("answers", {}), 90)
        cls.close()
        return ok


def swap(ins, old_image, image, check, extra):
    """`docker run` ile açılmış kapsayıcıyı yeniler. Eskisi, yenisi sınanana kadar durur."""
    name, old = ins["Name"].lstrip("/"), ins["Id"]
    body, rest = replacement(ins, old_image, image)
    Journal.open(kind="run", name=name, old=old, **extra)
    docker("POST", "/containers/%s/rename?name=%s" % (old, urllib.parse.quote(name + "-terdesk-eski")))
    docker("POST", "/containers/%s/stop" % old, timeout=180)
    new = docker("POST", "/containers/create?name=%s" % urllib.parse.quote(name), body)["Id"]
    for net, settings in rest.items():
        docker("POST", "/networks/%s/connect" % urllib.parse.quote(net), {"Container": new, "EndpointConfig": settings})
    docker("POST", "/containers/%s/start" % new)
    check(name)
    # Birimler bilerek silinmez (v=1 yok): yenisi onları kullanıyor.
    docker("DELETE", "/containers/%s" % old)
    Journal.close()


# ------------------------------------------------------------ PostgreSQL

class Postgres:
    package = "PostgreSQL"

    def __init__(self, ins):
        self.ins, self.name = ins, ins["Name"].lstrip("/")
        env = env_of(ins["Config"])
        self.full = env["PG_VERSION"]
        self.version = re.match(r"[\d.]+", self.full).group(0)
        self.major = self.version.split(".")[0]
        self.user = env.get("POSTGRES_USER") or "postgres"
        self.data = env.get("PGDATA") or "/var/lib/postgresql/data"
        self.ref = ins["Config"]["Image"]
        m = re.match(r"(?:docker\.io/)?(?:library/)?(postgres)(?::([^@]+))?(?:@.*)?$", self.ref)
        self.official, self.tag = bool(m), (m.group(2) or "latest") if m else ""
        self.suite = self.suite_of(self.full)

    @staticmethod
    def suite_of(full):
        m = re.search(r"pgdg(\d\d)", full)  # Eski imajlarda pgdg120, yenilerde pgdg12 yazar.
        return SUITES.get(m.group(1), "?") if m else "alpine"

    def keeps_data(self):
        """Veri, kapsayıcı silinince de duracak bir yerde mi?"""
        return any((self.data + "/").startswith(m["Destination"].rstrip("/") + "/") for m in self.ins.get("Mounts") or [])

    def ask(self, sql, database="postgres"):
        code, out, err = run(["docker", "exec", self.name, "psql", "-U", self.user, "-d", database, "-Atqc", sql], timeout=60, quiet=True)
        if code:
            log(err[-500:])
            raise OSError("psql")
        return out.strip()

    def facts(self):
        """Yenilemeden önce ve sonra aynı kalması gerekenler."""
        out = {"databases": self.ask("select string_agg(datname, ',' order by datname) from pg_database"), "size": int(self.ask("select sum(pg_database_size(oid)) from pg_database where datallowconn"))}
        out["collation"] = 0
        if int(self.major) >= 15:
            out["collation"] = int(self.ask("select count(*) from pg_database where datcollversion is distinct from pg_database_collation_actual_version(oid)"))
        return out

    def find_image(self, version):
        """Aynı Linux tabanı üstünde yeni sürüm. Taban değişirse metin sıralaması da değişir ve dizinler bozulabilir."""
        base = self.ref.split("@")[0].rsplit(":", 1)[0] if self.tag and ":" in self.ref.split("@")[0] else self.ref.split("@")[0]
        floating = [self.tag] if not re.search(r"\d+\.\d+", self.tag.split("-")[0]) and "@" not in self.ref else []
        variant = self.tag.partition("-")[2] if self.suite == "alpine" else self.suite
        wanted = floating + ["%s-%s" % (version, variant or "alpine")] + (["%s-alpine" % version] if self.suite == "alpine" else [])
        for tag in dict.fromkeys(wanted):
            ref = "%s:%s" % (base, tag)
            code, _, err = run(["docker", "pull", "-q", ref], timeout=1800)
            if code == 0:
                full = env_of(image_of(ref)["Config"]).get("PG_VERSION", "")
                if re.match(re.escape(version) + r"(?![\d.])", full) and self.suite_of(full) == self.suite:
                    return (self.ref if tag == self.tag and floating else ref)
            elif not re.search(r"not found|manifest unknown", err):
                raise Failed(err.strip().split("\n")[-1][:200])
        raise Refused(say("notyet", "PostgreSQL " + version))

    def backup(self, size):
        folder = STATE + "/yedek"
        os.makedirs(folder, mode=0o700, exist_ok=True)
        if free_space(folder) < size + 2 * GB:
            raise Refused(say("space", (size + 2 * GB) // GB + 1))
        safe = re.sub(r"[^\w.-]", "_", self.name)
        path = "%s/%s_%s_%s.sql.gz" % (folder, safe, self.version, time.strftime("%Y%m%d-%H%M%S"))
        log("$ docker exec %s pg_dumpall -U %s | gzip > %s" % (self.name, self.user, path))
        tail = b""
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=5) as f:
            p = subprocess.Popen(["docker", "exec", self.name, "pg_dumpall", "-U", self.user], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
            try:
                for chunk in iter(lambda: p.stdout.read(1 << 18), b""):
                    f.write(chunk)
                    tail = (tail + chunk)[-4096:]
            except BaseException:
                p.kill()
                raise
            finally:
                p.stdout.close()
                code = p.wait()
        if code or b"cluster dump complete" not in tail:
            os.unlink(path)
            raise Refused(say("backup"))
        mine = sorted(f for f in os.listdir(folder) if f.startswith(safe + "_"))
        for old in mine[:-3]:
            os.unlink(os.path.join(folder, old))
        return path

    def close(self, version, everything, progress):
        replaceable(self.ins, everything)
        if not self.keeps_data():
            raise Refused(say("novolume"))
        labels = self.ins["Config"].get("Labels") or {}
        compose = Compose(self.ins, "PostgreSQL " + version) if "com.docker.compose.service" in labels else None
        if free_space(docker("GET", "/info")["DockerRootDir"]) < 2 * GB:
            raise Refused(say("space", 2))
        try:
            before = self.facts()
        except (OSError, ValueError):
            raise Refused(say("pgask"))
        kept = keep_image(self.ins)
        old_image = image_of(kept)
        ref = self.find_image(version)
        progress(say("s_backup", self.name))
        backup = self.backup(before["size"])

        def check(name):
            progress(say("s_check", self.name))
            if not settled(name, {}, 120):
                raise Failed(say("sick"))
            for left in range(30):
                try:
                    after, real = self.facts(), self.ask("show server_version").split()[0]
                    break
                except (OSError, ValueError):
                    time.sleep(2)
            else:
                raise Failed(say("sick"))
            if real != version:
                raise Failed(say("version"))
            if after["databases"] != before["databases"]:
                raise Failed(say("dbs"))
            if after["collation"] > before["collation"]:
                raise Failed(say("collation"))

        progress(say("s_fix", self.name))
        tags = [[kept, self.ref]] if ref == self.ref else []
        if not compose:
            swap(self.ins, old_image, ref, check, {"tags": tags})
            return backup
        files = []
        if ref != self.ref:
            for path in compose.files:
                text = read_text(path)
                new = image_line(text, compose.service, self.ref, ref)
                if new is not None:
                    files.append((path, text, new, os.stat(path)))
            if len(files) != 1:
                raise Refused(say("composeline", "PostgreSQL " + version))
        shape = compose.config()
        Journal.open(kind="compose", name=self.name, base=compose.base, service=compose.service, tags=tags,
                     files=[[p, t, s.st_uid, s.st_gid] for p, t, _, s in files])
        for path, _, new, s in files:
            write_text(path, new, s.st_uid, s.st_gid)
        shape["services"][compose.service]["image"] = ref
        if compose.config() != shape or not compose.up():
            raise Failed(say("sick"))
        check(self.name)
        Journal.close()
        return backup


# ------------------------------------------------------------ Next.js

SKIP_DIRS = {"node_modules", ".git", ".next"}


def next_folders(top):
    """`next` kullanan package.json'ların klasörleri."""
    found = []
    for folder, dirs, files in os.walk(top):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        if folder[len(top):].count(os.sep) >= 3:
            dirs[:] = []
        if "package.json" in files:
            p = read_json(os.path.join(folder, "package.json"), {})
            if isinstance(p, dict) and any("next" in (p.get(k) or {}) for k in ("dependencies", "devDependencies")):
                found.append(folder)
    return found


def changed_after(top, moment, but, known):
    """Son derlemeden sonra değişen bir dosya var mı? Değişme zamanı (ctime) bakılır: yükleme eski tarihi korur."""
    for folder, dirs, files in os.walk(top):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and os.path.join(folder, d) not in but]
        for f in files:
            path = os.path.join(folder, f)
            if path in but or f.endswith(".log") or f == "next-env.d.ts" or f.endswith(".tsbuildinfo"):
                continue
            with contextlib.suppress(OSError):
                if os.lstat(path).st_ctime > moment + 5 and known.get(path) != fingerprint(path):
                    log("sonradan değişmiş: " + path)
                    return True
    return False


def fingerprint(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def raised(text, version):
    """package.json metninde yalnızca next'in sürümü değişir; ^ ve ~ işaretleri kalır."""
    new, n = re.subn(r'("next"\s*:\s*")([\^~]?)[^"]*(")', lambda m: m.group(1) + m.group(2) + version + m.group(3), text)
    return new if n == 1 else None


def new_manifest(folder, version, owner, node):
    """package.json ve package-lock.json'ın yeni hali: [(yol, eski, yeni)]. Asıl klasöre dokunmaz."""
    package, lock = os.path.join(folder, "package.json"), os.path.join(folder, "package-lock.json")
    text = read_text(package, owner)
    if json.loads(text).get("workspaces"):
        raise Refused(say("workspace", version))
    new = raised(text, version)
    if new is None:
        raise Refused(say("workspace", version))
    out = [(package, text, new)]
    if not os.path.exists(lock):
        return out
    with tempfile.TemporaryDirectory(prefix="terdesk-") as temp:
        os.chown(temp, owner.pw_uid, owner.pw_gid)
        for name, body in (("package.json", new), ("package-lock.json", read_text(lock, owner))):
            write_text(os.path.join(temp, name), body, owner.pw_uid, owner.pw_gid)
        if os.path.isfile(os.path.join(folder, ".npmrc")):
            write_text(os.path.join(temp, ".npmrc"), read_text(os.path.join(folder, ".npmrc"), owner), owner.pw_uid, owner.pw_gid)
        # Paketlerin betikleri çalışmaz; yalnızca kilit dosyası hesaplanır.
        npm = ["npm", "install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"]
        if node:
            code = as_user(owner, temp, [" ".join(npm)], node, 600)
        else:
            code = run(["docker", "run", "--rm", "--user", "%d:%d" % (owner.pw_uid, owner.pw_gid), "-e", "HOME=/tmp", "-v", temp + ":/w", "-w", "/w", "node:lts-alpine"] + npm, timeout=900)[0]
        made = read_text(os.path.join(temp, "package-lock.json"), owner)
        locked = (json.loads(made).get("packages") or json.loads(made).get("dependencies") or {})
        entry = locked.get("node_modules/next") or locked.get("next") or {}
        if code or entry.get("version") != version:
            raise Failed(say("lock"))
        out.append((lock, read_text(lock, owner), made))
    return out


def as_user(owner, folder, lines, node_dir=None, timeout=3600):
    """Projenin kendi komutları projenin sahibi olarak çalışır, root olarak değil."""
    path = (node_dir + ":" if node_dir else "") + "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
    return run(["runuser", "-u", owner.pw_name, "--", "env", "-i", "HOME=" + owner.pw_dir, "USER=" + owner.pw_name, "LANG=C.UTF-8", "PATH=" + path,
                "sh", "-ec", "cd -- \"$0\"\n" + "\n".join(lines), folder], timeout=timeout)[0]


def enough_for_build(path):
    if free_space(path) < 3 * GB:
        raise Refused(say("space", 3))
    with open("/proc/meminfo") as f:
        m = dict(re.findall(r"(\w+):\s+(\d+)", f.read()))
    if int(m["MemAvailable"]) + int(m["SwapFree"]) < 1200000:
        raise Refused(say("memory"))


def npm_only(folder, version):
    for f, name in (("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "Yarn"), ("bun.lock", "Bun"), ("bun.lockb", "Bun")):
        if os.path.exists(os.path.join(folder, f)):
            raise Refused(say("manager", name, version))


class NextContainer:
    package = "Next.js"

    def __init__(self, ins, version, records):
        self.ins, self.name, self.version, self.projects = ins, ins["Name"].lstrip("/"), version, records

    def close(self, version, everything, progress):
        replaceable(self.ins, everything)
        labels = self.ins["Config"].get("Labels") or {}
        compose, project = None, None
        if "com.docker.compose.service" in labels:
            compose = Compose(self.ins, "next@" + version)
            build = compose.config()["services"][compose.service].get("build")
            if not build or not os.path.isdir(build.get("context", "")):
                raise Refused(say("prebuilt", version))
            top = build["context"]
        else:
            project = next((p for p in self.projects if p["kind"] == "container" and "terdesk-" + p["name"] == self.name), None)
            if not project:
                raise Refused(say("prebuilt", version))
            top = project["folder"]
        folders = next_folders(top)
        if len(folders) != 1:
            raise Refused(say("workspace", version))
        folder = folders[0]
        npm_only(folder, version)
        kept = keep_image(self.ins)
        old_image = image_of(kept)
        mounts = {m.get("Source") for c in everything for m in c.get("Mounts") or []}
        built = max(when(self.ins["Created"]), when(old_image["Created"]))
        if changed_after(top, built, mounts, State.data["restored"]):
            raise Refused(say("changed"))
        enough_for_build(docker("GET", "/info")["DockerRootDir"])
        progress(say("s_fix", self.name))
        s = os.stat(os.path.join(folder, "package.json"))
        owner = pwd.getpwuid(s.st_uid)
        files = new_manifest(folder, version, owner, os.path.dirname(shutil.which("npm") or "") or None)
        before, ref = answers(self.ins), self.ins["Config"]["Image"]
        restore = [[p, old, s.st_uid, s.st_gid] for p, old, _ in files]
        plan = {"files": restore, "tags": [[kept, ref]], "answers": before}
        # Derleme bitene kadar çalışan kapsayıcıya dokunulmaz; dosyalar yine de geri dönebilmeli.
        Journal.open(kind="files", name=self.name, **plan)
        for path, _, new in files:
            write_text(path, new, s.st_uid, s.st_gid)

        def check(name):
            progress(say("s_check", self.name))
            if not settled(name, before, 150):
                raise Failed(say("sick"))
            if version not in {v for n, v in packages_in_container(inspect(name)["Id"]) if n == "next"}:
                raise Failed(say("version"))

        if compose:
            if run(compose.base + ["build", compose.service], timeout=3600)[0]:
                raise Failed(say("build"))
            Journal.open(kind="compose", name=self.name, base=compose.base, service=compose.service, **plan)
            if not compose.up():
                raise Failed(say("sick"))
            check(self.name)
            Journal.close()
        else:
            if run(["docker", "build", "-t", ref, top], timeout=3600)[0]:
                raise Failed(say("build"))
            swap(self.ins, old_image, ref, check, plan)


class Service:
    """TerDesk'in systemd servisi olarak çalıştırdığı Next.js projesi."""
    package = "Next.js"
    PARTS = ["package.json", "package-lock.json", "node_modules", ".next"]

    def __init__(self, project, version):
        self.project, self.name, self.version = project, project["name"], version
        self.unit = "terdesk-%s.service" % project["name"]

    @staticmethod
    def restore(plan):
        owner = pwd.getpwnam(plan["owner"])
        run(["systemctl", "stop", plan["unit"]])
        for part in Service.PARTS:
            as_user(owner, plan["folder"], ["if [ -e '%s' ]; then rm -rf -- ./'%s'; mv -- '%s' ./'%s'; fi" % ((plan["backup"] + "/" + part).replace("'", "'\\''"), part, (plan["backup"] + "/" + part).replace("'", "'\\''"), part)])
        run(["systemctl", "reset-failed", plan["unit"]], quiet=True)
        run(["systemctl", "start", plan["unit"]])
        return Service.alive(plan["unit"], plan["port"], plan["was"], 90)

    @staticmethod
    def alive(unit, port, was, seconds):
        good, limit = 0, time.time() + seconds
        while time.time() < limit:
            state = run(["systemctl", "is-active", unit], quiet=True)[1].strip()
            if state == "failed":  # systemd denemeyi bıraktı.
                return False
            up = state == "active"
            ok = up and (was is None or still_fine({"p": was}, {"p": answer("127.0.0.1", port)}))
            good = good + 1 if ok else 0
            if good >= 3:
                return True
            time.sleep(2)
        return False

    def close(self, version, everything, progress):
        p = self.project
        folder, owner = p["folder"], pwd.getpwuid(p["uid"])
        npm_only(folder, version)
        build = os.path.join(folder, ".next", "BUILD_ID")
        if not os.path.isfile(build) or not p["setup"]:
            raise Refused(say("nobuild"))
        if changed_after(folder, os.lstat(build).st_ctime, set(), State.data["restored"]):
            raise Refused(say("changed"))
        enough_for_build(folder)
        progress(say("s_fix", self.name))
        files = new_manifest(folder, version, owner, p["nodeDir"] or os.path.dirname(shutil.which("npm") or "") or None)
        backup = os.path.join(p["state"], "yedek")
        quoted = backup.replace("'", "'\\''")
        if as_user(owner, folder, ["rm -rf -- '%s'" % quoted, "mkdir -p -- '%s'" % quoted] + ["if [ -e ./'%s' ]; then cp -a --reflink=auto -- ./'%s' '%s/'; fi" % (x, x, quoted) for x in self.PARTS]):
            raise Refused(say("backup"))
        was = answer("127.0.0.1", p["port"]) if p["port"] else None
        Journal.open(kind="service", name=self.name, unit=self.unit, folder=folder, backup=backup, owner=owner.pw_name, port=p["port"], was=was)
        for path, _, new in files:
            write_text(path, new, owner.pw_uid, owner.pw_gid)
        if as_user(owner, folder, p["setup"], p["nodeDir"]):
            raise Failed(say("build"))
        run(["systemctl", "restart", self.unit])
        progress(say("s_check", self.name))
        if not self.alive(self.unit, p["port"], was, 150):
            raise Failed(say("sick"))
        if version not in {v for n, v in packages_on_disk(folder) if n == "next"}:
            raise Failed(say("version"))
        Journal.close()
        as_user(owner, folder, ["rm -rf -- '%s'" % quoted])


def projects():
    """TerDesk'in kayıtlı projeleri. Kayıt, ancak bulunduğu evin sahibine aitse sayılır; komutları da onun yetkisiyle çalışır."""
    out = []
    for user in pwd.getpwall():
        top = os.path.join(user.pw_dir, ".terdesk/projects")
        if user.pw_uid not in (0,) and user.pw_uid < 1000:
            continue
        try:
            names = os.listdir(top)
        except OSError:
            continue
        for name in names:
            path = os.path.join(top, name, "project.json")
            try:
                if os.lstat(path).st_uid != user.pw_uid:
                    continue
            except OSError:
                continue
            p = read_json(path, None)
            if not isinstance(p, dict) or p.get("name") != name or not re.match(r"[a-z0-9][a-z0-9-]*$", name) or not str(p.get("dir", "")).startswith("/"):
                continue
            out.append({
                "name": name, "kind": p.get("kind"), "folder": os.path.normpath(os.path.join(p["dir"], str(p.get("cwd") or ""))), "uid": user.pw_uid,
                "state": os.path.join(top, name), "setup": [str(x) for x in p.get("setup") or []], "nodeDir": p.get("nodeDir") or None,
                "port": p.get("port") if isinstance(p.get("port"), int) else None,
            })
    return out


# ------------------------------------------------------------ Ubuntu

def release():
    with open("/etc/os-release", encoding="utf-8") as f:
        r = dict(l.rstrip("\n").replace('"', "").split("=", 1) for l in f if "=" in l)
    return r


class Ubuntu:
    package = "Ubuntu"
    name = "Ubuntu"
    PATTERN = re.compile(r"^Inst (\S+) \[([^\]]+)\] \((\S+) (.*?)\[")

    def __init__(self):
        r = release()
        self.title = r.get("PRETTY_NAME", "Ubuntu")
        self.code = r.get("VERSION_CODENAME", "")
        self.ecosystem = "Ubuntu:%s%s" % (r.get("VERSION_ID"), ":LTS" if "LTS" in r.get("VERSION", "") else "")
        code, out, _ = run(["dpkg-query", "-W", "-f", "${db:Status-Status} ${binary:Package} ${source:Package} ${source:Version}\n"], quiet=True)
        self.source, self.installed = {}, {}
        for l in out.splitlines():
            status, binary, source, version = (l.split(" ") + [""] * 4)[:4]
            if status == "installed":
                self.source[binary] = self.source[binary.split(":")[0]] = source
                # Eski çekirdekler de kurulu kalır; sayılan en yenisidir.
                if source not in self.installed or run(["dpkg", "--compare-versions", version, "gt", self.installed[source]], quiet=True)[0] == 0:
                    self.installed[source] = version

    def waiting(self):
        """Güvenlik deposunda bekleyenler: {paket: (eski, yeni)}. Tutulmuş (hold) paketlere dokunulmaz."""
        found = {}
        for pick in ([], ["-t", self.code + "-security"]):
            code, out, err = run(["apt-get", "-s", "-o", "Debug::NoLocking=1"] + pick + ["--with-new-pkgs", "upgrade"], quiet=True, timeout=180, env={**os.environ, "LC_ALL": "C"})
            for l in out.splitlines():
                m = self.PATTERN.match(l)
                if m and "-security" in m.group(4):
                    found[m.group(1)] = (m.group(2), m.group(3))
        return found

    @staticmethod
    def reboot():
        return os.path.exists("/run/reboot-required")

    def scan(self, db):
        waiting = self.waiting()
        sources = sorted(self.installed.items())
        records = dict(zip((s for s, _ in sources), db.many([(s, self.ecosystem, v) for s, v in sources])))
        upgrades = {}
        for binary, (old, new) in waiting.items():
            upgrades.setdefault(self.source.get(binary, binary), (old, new))
        after = dict(zip(upgrades, db.many([(s, self.ecosystem, new) for s, (_, new) in upgrades.items()])))
        issues = []
        for s, (old, new) in upgrades.items():
            left = {r["osv"] for r in after[s]}
            closed = [r for r in records.get(s, []) if r["osv"] not in left and not r["osv"].startswith("USN-")]
            issues.append(issue(s, old, closed, new, "auto"))
        for s, version in sources:
            left = after.get(s, records[s])
            heavy = [r for r in left if r["severity"] in ("critical", "high") and not r["osv"].startswith("USN-")]
            if heavy:
                issues.append(issue(s, version, heavy, None, "open", say("nofix")))
        note = say("release") if not any(records.values()) else ""
        return {"id": "ubuntu", "kind": "ubuntu", "name": self.title, "detail": "", "checked": [], "packages": len(sources), "note": note, "issues": issues}

    def close(self, progress):
        progress(say("s_fix", "Ubuntu"))
        if run(["dpkg", "--audit"], quiet=True)[1].strip():
            raise Refused(say("dpkg"))
        env = {**os.environ, "LC_ALL": "C.UTF-8", "DEBIAN_FRONTEND": "noninteractive", "NEEDRESTART_MODE": "a", "APT_LISTCHANGES_FRONTEND": "none"}
        waiting = self.waiting()
        if not waiting:
            return
        code, out, err = run(["apt-get", "install", "-y", "--only-upgrade", "-o", "DPkg::Lock::Timeout=900", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"]
                             + ["%s=%s" % (n, new) for n, (_, new) in sorted(waiting.items())], timeout=3600, env=env)
        if code:
            raise Failed(say("apt", (err or out).strip().split("\n")[-1][:200]))


def refresh_lists():
    """Başka bir apt çalışıyorsa bekler."""
    for wait in (0, 30, 60, 120, 240):
        time.sleep(wait)
        code, _, err = run(["apt-get", "update", "-q", "-o", "DPkg::Lock::Timeout=300"], timeout=900, env={**os.environ, "LC_ALL": "C"})
        if code == 0 or "lock" not in err:
            return code == 0
    return False


# ------------------------------------------------------------ tarama

class State:
    """Geceden geceye hatırlananlar."""
    path = STATE + "/durum.json"
    data = {"failed": {}, "told": [], "restored": {}, "images": {}, "weekly": 0, "broken": ""}

    @classmethod
    def load(cls):
        cls.data = {**cls.data, **read_json(cls.path, {})}

    @classmethod
    def save(cls):
        write_json(cls.path, cls.data)


def packages_of(ins, mounts_too):
    """Kapsayıcıdaki npm paketleri. İçeriği değişmediği için aynı kapsayıcıya ikinci kez bakılmaz."""
    cache = "%s/paketler/%s.json" % (STATE, ins["Id"]) if os.geteuid() == 0 and os.path.isdir(STATE) else None
    seen = read_json(cache, None) if cache else None
    if seen is None:
        seen = sorted(packages_in_container(ins["Id"]))
        if cache:
            os.makedirs(os.path.dirname(cache), mode=0o700, exist_ok=True)
            write_json(cache, seen)
    found = {tuple(p) for p in seen}
    for m in (ins.get("Mounts") or []) if mounts_too else []:
        with contextlib.suppress(OSError):
            if os.path.isdir(m.get("Source", "")) and m.get("Source") != "/":
                for top in [m["Source"]] + [e.path for e in os.scandir(m["Source"]) if e.is_dir(follow_symlinks=False)][:50]:
                    found |= packages_on_disk(top)
    return found


def published(name):
    """Paketin yayımlanmış sürümleri. Liste büyüktür; bir çalışmada bir kez istenir."""
    if name not in PUBLISHED:
        PUBLISHED[name] = fetch(NPM + "/" + name, headers={"Accept": "application/vnd.npm.install-v1+json"}, timeout=90)["versions"]
    return PUBLISHED[name]


def postgres_lines(db):
    """postgresql.org'un ana sürüm listesi. Bir çalışmada bir kez istenir; site yanıt vermezse son bilinen, o da yoksa None."""
    if "postgres" not in PUBLISHED:
        kept = os.path.join(os.path.dirname(db.path), "postgres.json") if db.path else None
        try:
            lines = fetch(PG_VERSIONS, timeout=8)
            if kept:
                write_json(kept, lines)
        except (OSError, ValueError, http.client.HTTPException) as e:
            log("postgresql.org: %s" % e)
            lines = read_json(kept, None) if kept else None
        PUBLISHED["postgres"] = lines
    return PUBLISHED["postgres"]


def npm_issues(found, db, target):
    """next kendi satırında, öteki paketler tek satırda toplanır."""
    out = []
    versions = [v for n, v in found if n == "next"]
    if versions:
        current = min(versions, key=version_key)
        target["checked"].append({"name": "Next.js", "version": current})
        holes = db.holes("next", "npm", current)
        if holes:
            listed = published("next")
            to = best_upgrade(db.package("next", "npm"), current, listed)
            left = [r for r in holes if to and is_affected(r, to)]
            if to:
                out.append(issue("Next.js", current, [r for r in holes if r not in left], to, "auto"))
            stuck = left if to else holes
            if stuck:
                newer = [v for v in listed if "-" not in v and version_key(v)[0][0] > version_key(current)[0][0] and not any(is_affected(r, v) for r in stuck)]
                nearest = min(newer, key=lambda v: (version_key(v)[0][0], [-n for n in version_key(v)[0]])) if newer else None
                out.append(issue("Next.js", to or current, stuck, None, "open", say("major", "next@" + nearest) if nearest else say("nofix")))
    others = sorted(p for p in found if p[0] != "next")
    if others:
        target["packages"] = len(found)
        records = db.many([(n, "npm", v) for n, v in others])
        bad = [(n, v, [r for r in rs if r["severity"] in ("critical", "high")]) for (n, v), rs in zip(others, records)]
        bad = [b for b in bad if b[2]]
        if bad:
            i = issue(say("depsname"), "", [r for b in bad for r in b[2]], None, "open", say("deps"))
            i["parts"] = ["%s %s" % (n, v) for n, v, _ in bad][:40]
            out.append(i)
    return out


def scan_container(ins, db, services):
    name, labels = ins["Name"].lstrip("/"), ins["Config"].get("Labels") or {}
    env = env_of(ins["Config"])
    target = {"id": "kap:" + name, "kind": "container", "name": name, "detail": ins["Config"]["Image"].split("@")[0], "checked": [], "packages": 0, "note": "", "issues": []}
    fixers = {}
    if "PG_VERSION" in env and "PG_MAJOR" in env and re.match(r"\d", env["PG_VERSION"]):
        pg = Postgres(ins)
        target["checked"].append({"name": "PostgreSQL", "version": pg.version})
        lines = postgres_lines(db)
        line = next((v for v in lines or [] if v["major"] == pg.major), None)
        latest = "%s.%s" % (pg.major, line["latestMinor"]) if line else None
        holes = db.holes("postgresql", "Bitnami", pg.version)
        if holes:
            newer = latest and version_key(latest) > version_key(pg.version)
            left = [r for r in holes if newer and is_affected(r, latest)]
            if newer:
                i = issue("PostgreSQL", pg.version, [r for r in holes if r not in left], latest, "auto")
                if not pg.official:
                    i.update(state="open", why=say("derived", latest))
                elif not pg.keeps_data():
                    i.update(state="open", why=say("novolume"))
                target["issues"].append(i)
                fixers["PostgreSQL"] = pg
            if left or not newer:
                target["issues"].append(issue("PostgreSQL", latest if newer else pg.version, left or holes, None, "open", say("pgdown") if lines is None else say("nofix") if line and line["supported"] else say("eol", pg.major)))
    else:
        for key, package in KNOWN.items():
            m = re.match(r"\d+(?:\.\d+)+", env.get(key, ""))
            if m:
                target["checked"].append({"name": package, "version": m.group(0)})
                holes = [r for r in db.holes(package, "Bitnami", m.group(0)) if r["severity"] in ("critical", "high")]
                if holes:
                    target["issues"].append(issue(package, m.group(0), holes, None, "open", say("image")))
    try:
        found = packages_of(ins, os.geteuid() == 0)
        target["issues"] += npm_issues(found, db, target)
        version = next((v["version"] for v in target["checked"] if v["name"] == "Next.js"), None)
        if version:
            fixers["Next.js"] = NextContainer(ins, version, services)
        if not target["checked"] and not found:
            target["note"] = say("unknown")
    except (OSError, tarfile.TarError) as e:
        log("%s: %s" % (name, e))
        target["note"] = say("unread")
    if "com.docker.swarm.service.name" in labels:
        for i in target["issues"]:
            if i["state"] == "auto":
                i.update(state="open", why=say("swarm", "%s %s" % (i["package"], i["to"])))
    return target, fixers


def running():
    return [inspect(c["Id"]) for c in docker("GET", "/containers/json")]


def scan(config, progress):
    """Bakar, hiçbir şeyi değiştirmez. (rapor, düzelticiler, kapsayıcılar)"""
    db = Database(STATE + "/osv.json" if os.geteuid() == 0 and os.path.isdir(STATE) else None)
    services, targets, fixers, containers = projects(), [], {}, []
    progress(say("s_scan", "Ubuntu"))
    ubuntu = Ubuntu()
    progress(say("s_ask"))
    targets.append(ubuntu.scan(db))
    problem = ""
    if os.path.exists("/var/run/docker.sock"):
        try:
            containers = running()
        except PermissionError:
            problem = say("dockerroot")
        except OSError as e:
            log(str(e))
            problem = say("docker")
    for ins in containers:
        progress(say("s_scan", ins["Name"].lstrip("/")))
        target, own = scan_container(ins, db, services)
        targets.append(target)
        fixers[target["id"]] = own
    for p in services:
        if p["kind"] != "service":
            continue
        progress(say("s_scan", p["name"]))
        target = {"id": "proje:" + p["name"], "kind": "project", "name": p["name"], "detail": p["folder"], "checked": [], "packages": 0, "note": "", "issues": []}
        found = packages_on_disk(p["folder"])
        target["issues"] = npm_issues(found, db, target)
        if not found:
            target["note"] = say("unknown")
        targets.append(target)
        fixers[target["id"]] = {"Next.js": Service(p, next((c["version"] for c in target["checked"]), ""))}
    db.save()
    for t in targets:
        for i in t["issues"]:
            if i["state"] != "auto":
                continue
            failed = State.data["failed"].get(failure_key(t, i))
            if not config.get("on"):
                i.update(state="off", why=say("off"))
            elif t["id"] in config.get("skip", []):
                i.update(state="skipped", why=say("skipped"))
            elif config.get("level") == "high" and i["worst"] not in ("critical", "high"):
                i.update(state="skipped", why=say("level"))
            elif failed:
                i.update(state="failed", why=failed)
            else:
                i["why"] = say("auto")
        t["issues"].sort(key=lambda i: (ORDER.index(i["worst"]), i["package"]))
    report = {"v": 1, "at": int(time.time()), "host": socket.gethostname(), "problem": problem, "reboot": ubuntu.reboot(), "targets": targets}
    return report, fixers, containers, ubuntu


def failure_key(target, i):
    return "%s|%s|%s" % (target["id"], i["package"], i["to"])


# ------------------------------------------------------------ bildirim

def telegram(method, token, body=None, timeout=30):
    """Adreste bot anahtarı var; hata metinleri bu yüzden olduğu gibi yazılmaz."""
    try:
        return fetch("%s/bot%s/%s" % (TELEGRAM_API, token, method), body or {}, timeout=timeout)["result"]
    except urllib.error.HTTPError as e:
        raise OSError({401: "token", 404: "token", 409: "hook"}.get(e.code, "net")) from None
    except (OSError, ValueError, KeyError, http.client.HTTPException):
        raise OSError("net") from None


def notify(lines):
    t = read_json(TELEGRAM, {})
    if not t.get("chat"):
        return
    text = "%s\n%s" % (socket.gethostname(), "\n".join(lines))
    try:
        telegram("sendMessage", t["token"], {"chat_id": t["chat"], "text": text[:4000], "disable_web_page_preview": True})
    except OSError as e:
        log("telegram: %s" % e)


def few(items, n=8):
    return items[:n] + ([say("n_more", len(items) - n)] if len(items) > n else [])


def message(report, done, extra):
    """Yalnızca yeni bir şey varsa gönderilir; her gece aynı liste gelmez."""
    lines = []
    good, bad = [d for d in done if d["ok"]], [d for d in done if not d["ok"]]
    if good:
        lines += ["", say("n_closed")]
        for d in few_done(good):
            lines.append(d)
        upgraded = {d["to"] for d in good if d["package"] == "Next.js"}
        lines += [say("n_local", v) for v in sorted(upgraded)]
    if bad:
        lines += ["", say("n_failed")] + ["• %s, %s: %s" % (d["name"], d["package"], d["text"]) for d in bad]
    told, now, fresh = set(State.data["told"]), [], []
    for t in report["targets"]:
        for i in t["issues"]:
            if i["worst"] in ("critical", "high") and i["state"] in ("open", "auto", "off"):
                # Aynı satıra yeni bir açık eklenirse yeniden haber verilir.
                keys = ["%s|%s|%s" % (t["id"], i["package"], h["id"]) for h in i["holes"]]
                now += keys
                if not told.issuperset(keys):
                    fresh.append("• %s, %s%s: %s" % (t["name"], i["package"], " " + i["from"] if i["from"] else "", i["why"]))
    if fresh:
        lines += ["", say("n_open")] + few(fresh)
    if report["reboot"] and "reboot" not in told:
        lines += ["", say("n_reboot")]
    State.data["told"] = now + (["reboot"] if report["reboot"] else [])
    lines += [""] + extra if extra else []
    week = time.time() - 7 * 86400
    if lines:
        State.data["weekly"] = int(time.time())
        notify(lines)
    elif State.data["weekly"] < week:
        State.data["weekly"] = int(time.time())
        closed = sum(1 for h in history() if h["ok"] and h["at"] > week)
        notify([say("n_fine", closed, sum(1 for t in report["targets"] for i in t["issues"]))])


def few_done(done):
    """Ubuntu paketleri tek satırda; onlarcası mesajı doldurmasın."""
    system = [d for d in done if d["target"] == "ubuntu"]
    out = []
    if system:
        out.append("• Ubuntu: " + ", ".join(few([d["package"] for d in system], 10)))
    for d in done:
        if d["target"] != "ubuntu":
            more = " +%d" % (d["count"] - 3) if d["count"] > 3 else ""
            out.append("• %s: %s %s → %s (%s%s)" % (d["name"], d["package"], d["from"], d["to"], ", ".join(d["ids"][:3]), more))
    return out


HISTORY = STATE + "/gecmis.jsonl"


def history():
    try:
        with open(HISTORY, encoding="utf-8") as f:
            return [json.loads(l) for l in f if l.strip()]
    except (OSError, ValueError):
        return []


def remember(entries, gid):
    old = history()[-400:]
    fd, temp = tempfile.mkstemp(dir=STATE)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        for e in old + entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    os.chown(temp, 0, gid)
    os.chmod(temp, 0o640)
    os.replace(temp, HISTORY)


# ------------------------------------------------------------ gece çalışması

def wake(before):
    """Yenilenen veritabanı ya da Docker yüzünden düşen öteki kapsayıcıları kaldırır. Düzelmeyenlerin adları."""
    down = []
    for ins, was in before:
        name = ins["Name"].lstrip("/")

        def fine():
            with contextlib.suppress(OSError):
                now = inspect(name)
                return now["State"]["Running"] and still_fine(was, answers(now))
            return False
        for _ in range(10):
            if fine():
                break
            with contextlib.suppress(OSError):
                if not inspect(name)["State"]["Running"]:
                    docker("POST", "/containers/%s/start" % name)
            time.sleep(3)
        else:
            with contextlib.suppress(OSError):
                docker("POST", "/containers/%s/restart" % name)
            for _ in range(15):
                time.sleep(3)
                if fine():
                    break
            else:
                down.append(name)
    return down


def forget_images(name):
    """Bir önceki imaj elle geri dönmek için kalır, ondan öncekilerin adı silinir."""
    safe = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    _, out, _ = run(["docker", "images", "terdesk-eski/" + safe, "--format", "{{.Repository}}:{{.Tag}}"], quiet=True)
    mine, last = out.split(), State.data["images"].get(name)
    newest = "terdesk-eski/%s:%s" % (safe, last) if last else None
    for ref in mine:
        if newest in mine and ref != newest:
            run(["docker", "image", "rm", ref], quiet=True)


def work(again):
    config = read_json(CONFIG, {})
    gid = int(config.get("gid", 0))
    os.makedirs(STATE, mode=0o750, exist_ok=True)
    os.chown(STATE, 0, gid)
    os.chmod(STATE, 0o750)
    lock = open(STATE + "/kilit", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("zaten çalışıyor")
        return 0
    State.load()

    def progress(text):
        log("== " + text)
        write_json(STATE + "/simdi.json", {"text": text, "at": int(time.time())}, 0o640, gid)

    extra = recover()
    # Pencereden "yeniden dene" denmişse daha önce olmayanlar da denenir.
    if again or os.path.exists(STATE + "/yeniden"):
        State.data["failed"] = {}
        with contextlib.suppress(FileNotFoundError):
            os.unlink(STATE + "/yeniden")
    done = []
    try:
        refresh_lists()
        report, fixers, containers, ubuntu = scan(config, progress)
        before = [(c, answers(c)) for c in containers]

        def attempt(target, items, act):
            # Bir hedefteki sorun ötekileri durdurmaz.
            outcome, state = "", "ok"
            try:
                act()
            except Refused as e:
                outcome, state = str(e), "refused"
            except KeyboardInterrupt:
                undo_open()
                raise
            except Exception as e:  # noqa: BLE001 - beklenmeyen hata da geri alınmalı
                if not isinstance(e, Failed):
                    log("%s: %s" % (type(e).__name__, e))
                back = undo_open()
                outcome, state = say("failed" if back else "stuck", str(e)[:300] if isinstance(e, Failed) else say("surprise", type(e).__name__)), "failed"
            for i in items:
                if state == "refused":
                    i.update(state="open", why=outcome)
                    continue
                if state == "failed":
                    State.data["failed"][failure_key(target, i)] = outcome
                    i.update(state="failed", why=outcome)
                done.append({"at": int(time.time()), "target": target["id"], "name": target["name"], "package": i["package"], "from": i["from"], "to": i["to"],
                             "ok": state == "ok", "text": outcome, "count": i["count"], "ids": [h["id"] for h in i["holes"]], "worst": i["worst"]})
            State.save()

        for target in report["targets"]:
            items = [i for i in target["issues"] if i["state"] == "auto"]
            if not items:
                continue
            if target["id"] == "ubuntu":
                attempt(target, items, lambda: ubuntu.close(progress))
            else:
                for i in items:
                    fixer = fixers[target["id"]].get(i["package"])
                    fresh = running() if containers else []
                    attempt(target, [i], lambda: fixer.close(i["to"], fresh, progress))
                    if done and done[-1]["ok"] and hasattr(fixer, "ins"):
                        State.data["images"][target["name"]] = fixer.ins["Image"].split(":")[-1][:12]
                        forget_images(target["name"])
        if any(d["ok"] for d in done):
            down = wake(before)
            extra += [say("n_down", n) for n in down]
            left = {(t["id"], i["package"]): i for t in report["targets"] for i in t["issues"]}
            # Kapandığı söylenen her şey, yeniden bakılarak doğrulanır.
            report, _, _, _ = scan(config, progress)
            for t in report["targets"]:
                for i in t["issues"]:
                    old = left.get((t["id"], i["package"]))
                    if old and i["state"] == "auto" and old["state"] == "open":
                        i.update(state="open", why=old["why"])
        report["extra"] = extra
        report["done"] = len(done)
        remember(done, gid)
        message(report, done, extra)
        State.data["broken"] = ""
        write_json(STATE + "/rapor.json", report, 0o640, gid)
        keep = {c["Id"] + ".json" for c in containers} | {c["Id"] + ".json" for c in (running() if containers else [])}
        for f in os.listdir(STATE + "/paketler") if os.path.isdir(STATE + "/paketler") else []:
            if f not in keep:
                os.unlink(STATE + "/paketler/" + f)
        return 0
    except Exception as e:  # noqa: BLE001 - sessizce durmuş bir denetim, hiç olmamasından kötüdür
        text = say("source", type(e).__name__ + ": " + str(e)[:200]) if isinstance(e, (urllib.error.URLError, socket.timeout)) else "%s: %s" % (type(e).__name__, str(e)[:200])
        log(text)
        remember(done, gid)
        old = read_json(STATE + "/rapor.json", {"v": 1, "at": 0, "host": socket.gethostname(), "reboot": False, "targets": []})
        write_json(STATE + "/rapor.json", {**old, "error": text, "tried": int(time.time())}, 0o640, gid)
        if State.data["broken"] != text:
            State.data["broken"] = text
            notify([say("n_error", text)])
        return 1
    finally:
        State.save()
        with contextlib.suppress(FileNotFoundError):
            os.unlink(STATE + "/simdi.json")


def undo_open():
    """Açık kalmış değişikliği geri alır. True: eski hali çalışıyor."""
    plan = read_json(Journal.path, None)
    if not plan:
        return True
    ok = Journal.undo(plan)
    # Geri yazılan dosyalar "sonradan değişmiş" sayılmasın.
    for path, *_ in plan.get("files", []):
        with contextlib.suppress(OSError):
            State.data["restored"][path] = fingerprint(path)
    if plan["kind"] == "service":
        for part in Service.PARTS[:2]:
            with contextlib.suppress(OSError):
                State.data["restored"][os.path.join(plan["folder"], part)] = fingerprint(os.path.join(plan["folder"], part))
    return ok


def recover():
    plan = read_json(Journal.path, None)
    if not plan:
        return []
    undo_open()
    State.save()
    return [say("n_recovered", plan["name"])]


# ------------------------------------------------------------ Telegram bağlantısı

def telegram_state(**value):
    """Pencerenin okuduğu kısım; bot anahtarı burada yoktur."""
    write_json(STATE + "/telegram", value, 0o640, int(read_json(CONFIG, {}).get("gid", 0)))


def telegram_name():
    token = sys.stdin.read().strip()
    if not re.match(r"\d+:[\w-]{30,}$", token):
        raise OSError("token")
    me = telegram("getMe", token)
    os.makedirs(os.path.dirname(TELEGRAM), mode=0o755, exist_ok=True)
    old = read_json(TELEGRAM, {})
    same = old.get("token") == token
    write_json(TELEGRAM, {"token": token, "bot": me["username"], **({"chat": old["chat"]} if same and old.get("chat") else {})})
    telegram_state(bot=me["username"], ok=bool(same and old.get("chat")))
    print(json.dumps({"bot": me["username"]}))


def telegram_wait(code):
    """Yalnızca doğru kodu yazan sohbet bağlanır; botun adını bilen başkası bildirimleri alamaz."""
    t = read_json(TELEGRAM, {})
    limit, offset = time.time() + 170, 0
    while time.time() < limit:
        for u in telegram("getUpdates", t["token"], {"timeout": 20, "offset": offset, "allowed_updates": ["message"]}, timeout=40):
            offset = u["update_id"] + 1
            m = u.get("message") or {}
            if m.get("text", "").split() == ["/start", code]:
                write_json(TELEGRAM, {**t, "chat": m["chat"]["id"]})
                telegram_state(bot=t["bot"], ok=True)
                telegram("getUpdates", t["token"], {"timeout": 0, "offset": offset})
                telegram("sendMessage", t["token"], {"chat_id": m["chat"]["id"], "text": "%s\n%s" % (socket.gethostname(), say("n_test"))})
                print(json.dumps({"ok": True}))
                return
        time.sleep(1)
    raise OSError("wait")


def telegram_test():
    t = read_json(TELEGRAM, {})
    telegram("sendMessage", t["token"], {"chat_id": t["chat"], "text": "%s\n%s" % (socket.gethostname(), say("n_test"))})


def main(args):
    global LANG
    LANG = read_json(CONFIG, {}).get("lang", "en")
    if "--dil" in args:
        n = args.index("--dil")
        LANG = args[n + 1]
        del args[n:n + 2]
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    what = args[0] if args else ""
    if what == "tara":
        config = read_json(CONFIG, {}) if os.geteuid() == 0 else {}
        if os.geteuid() == 0:
            State.load()
        report, _, _, _ = scan(config, lambda text: log("== " + text))
        print(json.dumps(report, ensure_ascii=False))
    elif what == "calis":
        return work("--yeniden" in args)
    elif what == "kurtar":
        State.load()
        for line in recover():
            notify([line])
    elif what in ("telegram-ad", "telegram-bekle", "telegram-dene"):
        try:
            {"telegram-ad": telegram_name, "telegram-bekle": lambda: telegram_wait(args[1]), "telegram-dene": telegram_test}[what]()
        except OSError as e:
            key = "t_" + str(e)
            print(say(key if key in TEXT["en"] else "t_net"), file=sys.stderr)
            return 1
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
