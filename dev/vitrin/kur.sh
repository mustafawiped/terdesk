# Örnek sunucunun içinde yönetici olarak çalışır. Dükkânın API'si, ayar dosyasındaki fazladan virgül yüzünden gerçekten açılmaz.
set -e
systemctl start docker
until docker info >/dev/null 2>&1; do sleep 1; done
docker rm -f shop-web shop-cache shop-db old-worker >/dev/null 2>&1 || true

mkdir -p /srv/shop-web /srv/shop-api
echo '<h1>Shop</h1>' > /srv/shop-web/index.html
cat > /srv/shop-api/server.js <<'X'
const http = require("http");
const fs = require("fs");
const config = JSON.parse(fs.readFileSync("/srv/shop-api/config.json", "utf8"));
http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, currency: config.currency }));
}).listen(config.port, "127.0.0.1", () => console.log(`shop-api listening on ${config.port}`));
X
cat > /srv/shop-api/config.json <<'X'
{
  "port": 4000,
  "currency": "EUR",
  "pageSize": 24,
}
X
cat > /etc/systemd/system/shop-api.service <<'X'
[Unit]
Description=Shop API
[Service]
ExecStart=/usr/local/bin/node /srv/shop-api/server.js
Restart=no
User=www-data
[Install]
WantedBy=multi-user.target
X
systemctl daemon-reload
systemctl enable -q shop-api
systemctl restart shop-api || true

docker run -d --name shop-web --restart unless-stopped -p 8080:80 -v /srv/shop-web:/usr/share/nginx/html:ro nginx:alpine >/dev/null
docker run -d --name shop-cache --restart unless-stopped redis:alpine >/dev/null
docker run -d --name shop-db --restart unless-stopped -e POSTGRES_PASSWORD=ornek -v shop-db:/var/lib/postgresql/data postgres:16.3 >/dev/null
docker create --name old-worker alpine true >/dev/null
docker info --format '{{.Swarm.LocalNodeState}}' | grep -q '^active' || docker swarm init >/dev/null
docker service inspect analytics_web >/dev/null 2>&1 || docker service create -q --detach --name analytics_web --label com.docker.stack.namespace=analytics --replicas 3 -p 8090:80 nginx:alpine >/dev/null

cat > /etc/nginx/sites-enabled/shop <<'X'
server {
    listen 80;
    server_name shop.example.com;
    location / {
        proxy_pass http://127.0.0.1:8080;
    }
    location /api/ {
        proxy_pass http://127.0.0.1:4000;
    }
}
server {
    listen 80;
    server_name stats.example.com;
    location / {
        proxy_pass http://127.0.0.1:8090;
    }
}
X
nginx -t 2>/dev/null
systemctl restart nginx

su demo -c 'cd ~ && mkdir -p website/assets website/public backups documents'
su demo -c 'cat > ~/website/README.md' <<'X'
# Shop website

Static pages of the shop. Run `./deploy.sh` to publish.
X
su demo -c 'cat > ~/website/deploy.sh && chmod +x ~/website/deploy.sh' <<'X'
#!/bin/sh
set -e
cp -r public/. /srv/shop-web/
echo "Published."
X
su demo -c 'cat > ~/compose.yaml' <<'X'
services:
  web:
    image: nginx:alpine
    ports: ["8080:80"]
  cache:
    image: redis:alpine
  db:
    image: postgres:16.3
    volumes: ["shop-db:/var/lib/postgresql/data"]
volumes:
  shop-db:
X
