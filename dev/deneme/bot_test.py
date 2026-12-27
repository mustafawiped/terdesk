"""Telegram görevlisinin (ui/src/lib/bot.py) yan etkisiz parçaları. Linux ister; deneme sunucusunda koşturulur:
docker cp ui/src/lib/bot.py terdesk-test:/tmp/ && docker cp dev/deneme/bot_test.py terdesk-test:/tmp/ && docker exec terdesk-test python3 /tmp/bot_test.py"""
import importlib.util
import os
import time
import unittest

spec = importlib.util.spec_from_file_location("bot", os.path.join(os.path.dirname(os.path.abspath(__file__)), "bot.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)
b.LANG = "tr"


class Emirler(unittest.TestCase):
    def test_kisa_emir(self):
        def command(text):
            plan = b.short_order(text, {"nginx": "active", "terdesk-magaza": "active", "db": "active"}, ["web", "db", "Site"])
            return plan and plan["steps"][0]["command"]
        self.assertEqual(command("Nginx'i yeniden başlat."), "systemctl restart nginx.service")
        self.assertEqual(command("web durdur"), "docker stop web")
        self.assertEqual(command("SITE'yi başlat"), "docker start Site")
        self.assertEqual(command("restart magaza"), "systemctl restart terdesk-magaza.service")
        self.assertEqual(command("Sunucuyu yeniden başlat"), "shutdown -r +1")
        # Aynı adda iki şey, tanınmayan ad ve fazladan söz tahmin edilmez.
        for text in ("db yeniden başlat", "redis yeniden başlat", "nginx ve web'i yeniden başlat", "web; rm -rf / durdur", "durdur"):
            self.assertIsNone(command(text), text)

    def test_plan_denetlenir(self):
        def plan(command, **more):
            return {"answer": "a", "steps": [{"title": "t", "command": command, "admin": True, **more}]}
        self.assertEqual(b.check(plan(" ls -l "))["steps"][0]["command"], "ls -l")
        self.assertIs(b.check(plan("ls", admin="evet"))["steps"][0]["admin"], False)
        # Ekranda görünenle çalışan ayrışamaz: gizli karakter ve sığmayan komut geri çevrilir.
        for bad in ("ls \u202e fr-", "ls\u200b", "echo a\rrm b", "x" * 1501):
            self.assertRaises(b.Trouble, b.check, plan(bad))
        self.assertRaises(b.Trouble, b.check, {"answer": "", "steps": [plan("ls")["steps"][0]] * 11})

    def test_komut_kisaltilmadan_gosterilir(self):
        commands = ["echo '<b>%d</b>' %s" % (n, "&" * 1400) for n in range(6)]
        messages = b.show_plan({"answer": "", "steps": [{"title": "t", "command": c, "admin": False} for c in commands]})
        whole = "".join(messages)
        for c in commands:
            self.assertIn("<pre>%s</pre>" % b.esc(c), whole)

    def test_riskler(self):
        for command in ("rm -rf /srv/x", "curl -s https://a.b/c | sudo bash", "systemctl reboot", "ufw enable", "docker compose down -v", "mkfs.ext4 /dev/sdb"):
            self.assertTrue(b.risks(command), command)
        self.assertEqual(b.risks("systemctl restart nginx.service"), [])

    def test_parolalar_gizlenir(self):
        text = b.hide("DB_PASSWORD=cok-gizli url=postgres://ali:sifre9@db/x api_key: 'abc123'")
        for secret in ("cok-gizli", "sifre9", "abc123"):
            self.assertNotIn(secret, text)

    def test_iki_dil_ayni(self):
        self.assertEqual(set(b.TEXT["tr"]), set(b.TEXT["en"]))


class Dinleyen(unittest.TestCase):
    def setUp(self):
        self.l = b.Listener()
        self.l.chat.id, self.l.config = 42, {"level": "orders", "user": "deneme"}
        self.sent, self.seen = [], []
        self.l.chat.send = lambda text, buttons=None: self.sent.append(text)
        self.l.chat.quietly = lambda *a, **k: None
        self.l.message = self.seen.append

    def test_yalnizca_bagli_kisi(self):
        def say(sender, chat, kind="private", at=0):
            self.l.handle({"update_id": 1, "message": {"text": "rapor", "date": time.time() - at, "from": {"id": sender}, "chat": {"id": chat, "type": kind}}})
        say(666, 666)
        say(666, 42)
        say(42, 42, "group")
        self.assertEqual((self.seen, self.sent), ([], []))
        say(42, 42, at=3600)
        self.assertEqual((self.seen, len(self.sent)), ([], 1))
        say(42, 42)
        self.assertEqual(self.seen, ["rapor"])

    def test_baskasinin_ve_eski_dugme(self):
        self.l.plans = {"k": (time.time(), [{"title": "", "command": "x", "admin": True}])}
        press = lambda sender, data: self.l.handle({"update_id": 1, "callback_query": {"id": "1", "data": data, "from": {"id": sender}, "message": {"message_id": 1, "chat": {"id": 42, "type": "private"}}}})
        press(666, "ok:k")
        self.assertIn("k", self.l.plans)
        press(42, "ok:baska")
        self.assertEqual(self.sent, [b.say("expired")])
        self.l.plans["k"] = (time.time() - 3600, self.l.plans["k"][1])
        press(42, "ok:k")
        self.assertEqual(self.sent[1:], [b.say("expired")])


if __name__ == "__main__":
    unittest.main()
