cd ~
mkdir -p projeler/site "Belgeler ve notlar" yedekler .config
printf '# Site\n\nDeneme sitesi. Türkçe karakter: ğüşiöç İI\n' > projeler/site/README.md
printf '#!/bin/sh\nset -e\necho "yayına alınıyor"\n' > projeler/site/yayinla.sh
chmod +x projeler/site/yayinla.sh
printf 'server {\n    listen 8080;\n    root /home/deneme/projeler/site;\n}\n' > projeler/site/nginx.conf
printf 'satır bir\r\nsatır iki\r\n' > "Belgeler ve notlar/windows satırları.txt"
printf 'tuhaf' > "tek'tırnak \$HOME \`id\`.txt"
printf 'iki\nsatır' > "$(printf 'yeni\nsatir.txt')"
printf '\377\376latin\351' > latin1.dat
ln -s projeler/site site-kisayol
ln -s /yok/boyle kirik-link
head -c 300000 /dev/urandom > yedekler/veri.bin
