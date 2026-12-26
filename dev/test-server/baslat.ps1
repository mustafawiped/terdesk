# Test sunucusunu kurup başlatır: 127.0.0.1:2299, kullanıcı "deneme", parola Dockerfile içinde.
# 3000: Projeler penceresinde denenen bir Node sitesi Windows tarayıcısında açılabilsin.
docker build -t terdesk-test $PSScriptRoot
docker rm -f terdesk-test 2>$null
docker run -d --name terdesk-test --hostname web-01 --privileged -p 127.0.0.1:2299:22 -p 127.0.0.1:3000:3000 terdesk-test
