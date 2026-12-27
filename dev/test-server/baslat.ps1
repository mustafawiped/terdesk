# Test sunucusunu kurup başlatır: 127.0.0.1:2299, kullanıcı "deneme", parola Dockerfile içinde.
# 3000, 3001 ve 8080: Projeler penceresinde denenen siteler Windows'tan açılabilsin.
# -v: içeride çalışan Docker, kapsayıcının kendi katmanlı diskinde imaj derleyip çalıştıramaz.
docker build -t terdesk-test $PSScriptRoot
docker rm -f -v terdesk-test 2>$null
docker run -d --name terdesk-test --hostname web-01 --privileged -p 127.0.0.1:2299:22 -p 127.0.0.1:3000-3001:3000-3001 -p 127.0.0.1:8080:8080 -v /var/lib/docker -v /var/lib/containerd terdesk-test
