"""Sahte Telegram: gönderilen mesajları /root/mesajlar.txt'ye yazar. /root/start dosyası varsa içindeki metni, önüne yanlış
kodlu bir yabancı koyarak, bota gelmiş mesaj gibi verir. /root/gelen.jsonl'deki güncellemeler de sırayla verilir;
gönderilen düğmeler /root/dugmeler.txt'ye yazılır. Yalnızca 123456: ile başlayan anahtarı kabul eder."""
import http.server, json, os, time
onay = 0
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        global onay
        b = json.loads(s.rfile.read(int(s.headers.get("Content-Length") or 0)) or b"{}")
        m = s.path.rsplit("/", 1)[1]
        if "bot123456:" not in s.path: s.send_response(401); s.end_headers(); s.wfile.write(b'{"ok":false}'); return
        r = True
        if m == "getMe": r = {"username": "deneme_bot"}
        if m == "getUpdates":
            r = []
            if os.path.exists("/root/start") and b.get("offset", 0) < 8:
                r = [{"update_id": 6, "message": {"text": "/start yanlis", "chat": {"id": 666}}}, {"update_id": 7, "message": {"text": open("/root/start").read().strip(), "chat": {"id": 42}}}]
            onay = max(onay, b.get("offset", 0))  # Gerçeği gibi: bir kez geçilen güncelleme bir daha gelmez.
            if os.path.exists("/root/gelen.jsonl"): r += [u for u in map(json.loads, open("/root/gelen.jsonl")) if u["update_id"] >= onay]
            if not r: time.sleep(0.3)
        if m == "sendMessage" and b.get("reply_markup"): open("/root/dugmeler.txt", "a").write(json.dumps(b["reply_markup"]["inline_keyboard"][0]) + "\n")
        if m == "sendMessage": open("/root/mesajlar.txt", "a").write("[%s]\n%s\n---\n" % (b["chat_id"], b["text"]))
        s.send_response(200); s.end_headers(); s.wfile.write(json.dumps({"ok": True, "result": r}).encode())
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", 8089), H).serve_forever()
