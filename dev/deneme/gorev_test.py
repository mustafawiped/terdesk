"""Güvenlik görevinin (ui/src/lib/guard.py) yan etkisiz parçaları. Linux ister; deneme sunucusunda koşturulur:
docker cp ui/src/lib/guard.py terdesk-test:/tmp/ && docker cp dev/deneme/gorev_test.py terdesk-test:/tmp/ && docker exec terdesk-test python3 /tmp/gorev_test.py"""
import importlib.util
import os
import sys
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("guard", os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard.py"))
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)


def hole(name, sev, *ranges):
    return {"id": name, "osv": name, "severity": sev, "text": "", "ranges": [[list(e) for e in r] for r in ranges]}


class Surumler(unittest.TestCase):
    def test_sira(self):
        listed = ["15.0.0", "15.0.0-canary.10", "14.2.35", "15.0.0-canary.2", "15.10.0", "15.9.1"]
        self.assertEqual(sorted(listed, key=g.version_key), ["14.2.35", "15.0.0-canary.2", "15.0.0-canary.10", "15.0.0", "15.9.1", "15.10.0"])

    def test_aralik(self):
        r = hole("a", "high", [("introduced", "13.0.0"), ("fixed", "13.5.9")], [("introduced", "15.0.0"), ("fixed", "15.2.3")])
        self.assertEqual([g.is_affected(r, v) for v in ("12.9.0", "13.5.8", "13.5.9", "14.0.0", "15.2.2", "15.2.3")], [False, True, False, False, True, False])
        last = hole("b", "low", [("introduced", "0"), ("last_affected", "2.1.0")])
        self.assertEqual([g.is_affected(last, v) for v in ("2.1.0", "2.1.1")], [True, False])

    def test_ayni_ana_surumde_en_yakin_temiz(self):
        records = [hole("a", "critical", [("introduced", "0"), ("fixed", "15.5.24"), ("introduced", "16.0.0"), ("fixed", "16.3.3")]),
                   hole("b", "low", [("introduced", "15.0.0"), ("fixed", "15.5.29")])]
        listed = ["15.1.0", "15.5.24", "15.5.29", "15.5.31", "15.6.0-canary.1", "16.5.0"]
        self.assertEqual(g.best_upgrade(records, "15.1.0", listed), "15.5.29")
        self.assertIsNone(g.best_upgrade(records, "15.5.29", listed))

    def test_ana_surumde_duzeltme_yoksa_en_az_acik(self):
        records = [hole("a", "critical", [("introduced", "13.0.0"), ("fixed", "14.2.25")]), hole("b", "high", [("introduced", "13.0.0"), ("fixed", "15.5.16")])]
        self.assertEqual(g.best_upgrade(records, "14.1.0", ["14.2.24", "14.2.25", "14.2.35", "15.5.16"]), "14.2.25")

    def test_yeni_surumun_kendi_acigi(self):
        records = [hole("a", "high", [("introduced", "0"), ("fixed", "15.2.0")]), hole("b", "critical", [("introduced", "15.2.0"), ("fixed", "15.2.2")])]
        self.assertEqual(g.best_upgrade(records, "15.1.0", ["15.2.0", "15.2.1", "15.2.2"]), "15.2.2")

    def test_onem(self):
        self.assertEqual(g.severity({"id": "UBUNTU-CVE-1", "severity": [{"type": "CVSS_V3", "score": "x"}, {"type": "Ubuntu", "score": "negligible"}]}), "low")
        self.assertEqual(g.severity({"id": "GHSA-1", "database_specific": {"severity": "MODERATE"}}), "medium")
        self.assertEqual(g.severity({"id": "MAL-1"}), "critical")


COMPOSE = """# image: postgres:16.3
services:
  db:
    image: postgres:16.3 # veritabanı
    environment:
      image: postgres:16.3
  yedek:
    image: "postgres:16.3"
x-ortak:
  db:
    image: postgres:16.3
"""


class Compose(unittest.TestCase):
    def test_yalniz_istenen_servis(self):
        got = g.image_line(COMPOSE, "db", "postgres:16.3", "postgres:16.16")
        self.assertEqual(got, COMPOSE.replace("    image: postgres:16.3 # veri", "    image: postgres:16.16 # veri"))
        got = g.image_line(COMPOSE, "yedek", "postgres:16.3", "postgres:16.16")
        self.assertIn('image: "postgres:16.16"', got)
        self.assertEqual(got.count("16.16"), 1)

    def test_emin_degilse_dokunmaz(self):
        for text in ("services:\n  db:\n    image: ${PG}\n", "services:\n  db: {image: 'postgres:16.3'}\n", "services:\n  db:\n    extends: x\n"):
            self.assertIsNone(g.image_line(text, "db", "postgres:16.3", "postgres:16.16"))

    def test_windows_satir_sonu(self):
        self.assertEqual(g.image_line("services:\r\n  db:\r\n    image: a:1\r\n", "db", "a:1", "a:2"), "services:\r\n  db:\r\n    image: a:2\r\n")


class Kapsayici(unittest.TestCase):
    def body(self, **host):
        ins = {
            "Id": "a" * 64, "Name": "/db", "Image": "sha256:1",
            "Config": {"Hostname": "a" * 12, "Env": ["PG_VERSION=16.3", "POSTGRES_PASSWORD=x"], "Cmd": ["postgres"], "Entrypoint": ["e"], "Labels": {"a": "1", "b": "2"}, "Volumes": {"/v": {}}},
            "HostConfig": {"Binds": ["ad:/baska"], "NetworkMode": "ag", "PortBindings": {"5432/tcp": [{"HostIp": "", "HostPort": ""}]}, **host},
            "Mounts": [{"Type": "volume", "Name": "f" * 64, "Destination": "/v", "RW": True}, {"Type": "volume", "Name": "ad", "Destination": "/baska", "RW": True}],
            "NetworkSettings": {"Ports": {"5432/tcp": [{"HostPort": "49153"}]}, "Networks": {"ag": {"Aliases": ["db", "a" * 12]}, "oteki": {"Aliases": ["db"]}}},
        }
        base = {"Config": {"Env": ["PG_VERSION=16.3"], "Cmd": ["postgres"], "Entrypoint": ["e"], "Labels": {"a": "1"}, "Volumes": {"/v": {}}}}
        return g.replacement(ins, base, "postgres:16.16")

    def test_imajdan_gelenler_tasinmaz(self):
        body, rest = self.body()
        self.assertEqual(body["Env"], ["POSTGRES_PASSWORD=x"])
        self.assertEqual(body["Labels"], {"b": "2"})
        for k in ("Cmd", "Entrypoint", "Hostname", "Volumes"):
            self.assertNotIn(k, body)
        self.assertEqual(body["NetworkingConfig"]["EndpointsConfig"]["ag"]["Aliases"], ["db"])
        self.assertEqual(list(rest), ["oteki"])

    def test_adsiz_birim_ve_rastgele_kapi_korunur(self):
        body, _ = self.body()
        self.assertEqual(body["HostConfig"]["Binds"], ["ad:/baska", "f" * 64 + ":/v"])
        self.assertEqual(body["HostConfig"]["PortBindings"]["5432/tcp"][0]["HostPort"], "49153")

    def test_paylasilan_ag_reddedilir(self):
        ins = {"Id": "x", "Name": "/db", "HostConfig": {}}
        with self.assertRaises(g.Refused):
            g.replaceable(ins, [{"HostConfig": {"NetworkMode": "container:x"}}])
        with self.assertRaises(g.Refused):
            g.replaceable({**ins, "HostConfig": {"AutoRemove": True}}, [])


class Dosyalar(unittest.TestCase):
    def test_package_json(self):
        self.assertEqual(g.raised('{"dependencies": {"next": "^15.1.0", "next-auth": "4"}}', "15.5.29"), '{"dependencies": {"next": "^15.5.29", "next-auth": "4"}}')
        self.assertIsNone(g.raised('{"a": {"next": "1"}, "b": {"next": "1"}}', "2"))

    def test_baglanti_uzerinden_yazmaz(self):
        with tempfile.TemporaryDirectory() as d:
            open(d + "/asil", "w").close()
            os.symlink(d + "/asil", d + "/bag")
            with self.assertRaises(OSError):
                g.write_text(d + "/bag", "x", os.getuid(), os.getgid())

    def test_paket_yollari(self):
        yes = ["app/node_modules/next/package.json", "node_modules/@next/env/package.json", "a/node_modules/b/node_modules/c/package.json"]
        no = ["app/node_modules/next/dist/compiled/x/package.json", "app/package.json", "node_modules/@next/package.json"]
        self.assertTrue(all(g.PACKAGE.search(p) for p in yes))
        self.assertFalse(any(g.PACKAGE.search(p) for p in no))

    def test_docker_zamani(self):
        self.assertEqual(g.when("1970-01-02T00:00:00.123456789Z"), 86400)
        self.assertEqual(g.when("1970-01-02T03:00:00+03:00"), 86400)


class Oturma(unittest.TestCase):
    """settled(): yeni kapsayıcı gerçekten ayakta mı?"""
    def kos(self, *states):
        left = list(states)
        def inspect(_):
            running, count, health = left.pop(0) if len(left) > 1 else left[0]
            self.bakis += 1
            return {"State": {"Running": running, "Restarting": not running, "Health": {"Status": health} if health else None}, "RestartCount": count,
                    "HostConfig": {"RestartPolicy": {"Name": "always"}}, "NetworkSettings": {}}
        self.bakis, old = 0, (g.inspect, g.time.sleep)
        g.inspect, g.time.sleep = inspect, lambda _: None
        try:
            return g.settled("a", {}, 1)
        finally:
            g.inspect, g.time.sleep = old

    def test_ayakta(self):
        self.assertTrue(self.kos((True, 0, None)))
        self.assertTrue(self.kos((True, 0, "starting"), (True, 0, "healthy")))
        self.assertTrue(self.kos((False, 1, None), (True, 1, None)))  # açılışta bir kez düşüp toparlandı

    def test_cokuyor(self):
        self.assertFalse(self.kos((True, 0, None), (False, 1, None), (True, 1, None), (False, 2, None), (True, 2, None), (False, 3, None)))
        self.assertLess(self.bakis, 10)  # sürenin dolması beklenmez
        self.assertFalse(self.kos((True, 0, "unhealthy")))


class Kaynak(unittest.TestCase):
    def test_site_yanit_vermezse(self):
        class Db:
            path = os.path.join(tempfile.mkdtemp(), "osv.json")
        old, calls = g.fetch, []
        def fetch(url, **k):
            calls.append(url)
            if len(calls) > 1:
                raise OSError("yok")
            return [{"major": "16"}]
        g.fetch = fetch
        try:
            for _ in range(3):  # ilk çalışma: kapsayıcı sayısı kadar değil, bir kez istenir
                self.assertEqual(g.postgres_lines(Db), [{"major": "16"}])
            self.assertEqual(len(calls), 1)
            g.PUBLISHED.clear()
            self.assertEqual(g.postgres_lines(Db), [{"major": "16"}])  # ertesi gece site kapalı
            g.PUBLISHED.clear()
            Db.path = None
            self.assertIsNone(g.postgres_lines(Db))
        finally:
            g.fetch = old
            g.PUBLISHED.clear()


class Postgres(unittest.TestCase):
    def test_linux_tabani(self):
        got = [g.Postgres.suite_of(v) for v in ("16.3-1.pgdg120+1", "16.16-1.pgdg12+1", "17.2-1.pgdg130+1", "16.3", "9.6-1.pgdg90+1")]
        self.assertEqual(got, ["bookworm", "bookworm", "trixie", "alpine", "?"])

    def test_verinin_yeri(self):
        def of(data, *mounts):
            return g.Postgres({"Name": "/a", "Config": {"Image": "postgres:16", "Env": ["PG_VERSION=16.3"] + data}, "Mounts": [{"Destination": m} for m in mounts]}).keeps_data()
        self.assertTrue(of([], "/var/lib/postgresql/data"))
        self.assertTrue(of(["PGDATA=/var/lib/postgresql/18/docker"], "/var/lib/postgresql"))
        self.assertFalse(of(["PGDATA=/veri"], "/var/lib/postgresql/data"))
        self.assertFalse(of(["PGDATA=/veri2"], "/veri"))
        self.assertFalse(of([]))

    def test_resmi_imaj_mi(self):
        def of(ref):
            p = g.Postgres({"Name": "/a", "Config": {"Image": ref, "Env": ["PG_VERSION=16.3-1.pgdg120+1"]}})
            return p.official, p.tag
        self.assertEqual([of(r) for r in ("postgres:16", "docker.io/library/postgres:16.3-alpine", "postgres", "postgis/postgis:16", "ornek.com/postgres:16")],
                         [(True, "16"), (True, "16.3-alpine"), (True, "latest"), (False, ""), (False, "")])


class Metinler(unittest.TestCase):
    def test_iki_dil_ayni(self):
        self.assertEqual(set(g.TEXT["tr"]), set(g.TEXT["en"]))
        for k, v in g.TEXT["tr"].items():
            self.assertEqual(v.count("{"), g.TEXT["en"][k].count("{"), k)


if __name__ == "__main__":
    sys.exit(unittest.main())
