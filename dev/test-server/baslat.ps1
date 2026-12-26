# Test sunucusunu kurup başlatır: 127.0.0.1:2299, kullanıcı "deneme", parola Dockerfile içinde.
docker build -t terdesk-test $PSScriptRoot
docker rm -f terdesk-test 2>$null
docker run -d --name terdesk-test --hostname web-01 --privileged -p 127.0.0.1:2299:22 terdesk-test
