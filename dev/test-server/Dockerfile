# TerDesk'i denemek için atılabilir bir Ubuntu: systemd, sshd ve sudo isteyen bir kullanıcı.
# Yalnızca bu bilgisayarda (127.0.0.1) dinlenir. Gerçek sunucuda kullanma.
FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      systemd systemd-sysv dbus openssh-server sudo cron nginx-light procps iproute2 less nano locales ca-certificates \
 && useradd -m -s /bin/bash -G sudo deneme \
 && echo 'deneme:terdesk-deneme' | chpasswd \
 && mkdir -p /run/sshd && systemctl enable ssh nginx cron
COPY seed.sh /tmp/seed.sh
RUN tr -d '\r' < /tmp/seed.sh | su deneme -c 'sh -s' && rm /tmp/seed.sh
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
