# Çekilen kareleri ve görüntüleri docs/ için küçültür; ffmpeg olan bir yerde, çekim klasörünün içinde çalışır.
set -e
for d in "" .tr; do
  ffmpeg -v error -y -f concat -safe 0 -i film$d/liste.txt -vf "fps=12,scale=1280:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" demo$d.gif &
done
mkdir -p kucuk
for f in *.png; do ffmpeg -v error -y -i "$f" -vf "split[a][b];[a]palettegen=max_colors=256[p];[b][p]paletteuse=dither=none" "kucuk/$f"; done
wait
