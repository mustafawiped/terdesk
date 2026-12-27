# README görüntülerinin çekildiği örnek sunucu. Önce dev/test-server/baslat.ps1 ile terdesk-test imajı kurulmuş olmalı.
FROM terdesk-test
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      docker.io docker-buildx docker-compose-v2 curl python3 logrotate tmux unattended-upgrades \
 && useradd -m -s /bin/bash -G sudo demo && usermod -aG docker demo && echo 'demo:terdesk-deneme' | chpasswd && userdel -r deneme \
 && rm -f /etc/nginx/sites-enabled/default
# Ubuntu'nun nodejs paketi npm'siz gelir.
COPY --from=node:22-bookworm-slim /usr/local/ /usr/local/
