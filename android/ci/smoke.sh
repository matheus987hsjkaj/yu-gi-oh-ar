#!/bin/bash
# Teste no emulador: abre o app (tela AR), confere a página e o pedido de câmera; abre a tela "Câmeras" e toca em
# CADA botão (pelo texto, via uiautomator), conferindo que o app continua vivo depois de cada toque.
set -x
APK=yugioh-ar-teste.apk
PKG=com.ks.yugiohar
alive() { adb shell pidof $PKG >/dev/null && echo "OK vivo: $1" || echo "FALHA morreu: $1"; }
tap() {  # toca no 1º elemento cujo texto contém $1
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml ui.xml >/dev/null
  xy=$(python3 - "$1" <<'P'
import re,sys
s=open("ui.xml",encoding="utf-8").read()
for m in re.finditer(r'text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', s):
    if sys.argv[1] in m.group(1):
        x1,y1,x2,y2=map(int,m.groups()[1:]); print((x1+x2)//2,(y1+y2)//2); break
P
)
  if [ -z "$xy" ]; then echo "FALHA botão não achado: $1"; return; fi
  adb shell input tap $xy; sleep 3; alive "botão $1"
}
adb install -g "$APK"
adb logcat -c
# AR nativo com monstros (tela inicial): congela e invoca 2 monstros sozinho (autotest)
adb shell am start -W -n $PKG/.MonsterArActivity --ez autotest true
sleep 60; alive "AR nativo com monstros"
adb exec-out screencap -p > tela_monstros.png
if adb logcat -d -s YGO3D | grep -q "animações"; then echo "OK modelo 3D carregado"; else echo "FALHA nenhum modelo 3D carregado"; fi
adb logcat -d -s YGOAr YGO3D YGOModelos | tail -30
tap "Gravar 20 s"
sleep 28; alive "AR com monstros depois de gravar"
tap "Atacar"
tap "Atualizar modelos"
sleep 15; alive "atualização de modelos"
adb logcat -d -s YGOModelos YGOAr | tail -8
adb shell am force-stop $PKG
adb shell am start -W -n $PKG/.WebArActivity
sleep 25
alive "tela AR"
adb exec-out screencap -p > tela_ar.png
tap "Câmeras"
sleep 5
adb exec-out screencap -p > tela_cam.png
for b in "Câmera 0" "Câmera 1" "Zoom mínimo" "Zoom 1x" "AR: lente 1" "Copiar dados"; do tap "$b"; done
adb exec-out screencap -p > tela_cam2.png
tap "Voltar ao AR"
sleep 20; alive "voltou ao AR (lente trocada: página recarrega)"
tap "Abrir a câmera"
sleep 15; alive "abriu a câmera do app"
adb exec-out screencap -p > tela_ar2.png
# vídeo desenhado pelo app (página 1.49+): tem de haver "direto N quadros/s" no log
if adb logcat -d -s YGOCam | grep -q "direto"; then echo "OK vídeo direto"; adb logcat -d -s YGOCam | grep "direto" | tail -3; else echo "FALHA sem vídeo direto"; fi
# protótipo nativo: congela sozinho (autotest), rastreia a câmera emulada e grava 20 s
adb shell am start -W -n $PKG/.NativeArActivity --ez autotest true
sleep 20; alive "AR nativo"
tap "Gravar 20 s"
sleep 28; alive "AR nativo depois de gravar"
adb exec-out screencap -p > tela_nativo.png
adb shell ls -l /sdcard/Download/
adb logcat -d -s YGOCam | grep "canal com" | tail -1
adb logcat -d -s YGONative YGOPose | tail -25
adb logcat -d > logcat-full.txt
grep -E "YGOAr|YGO3D|YGOModelos|filament|Filament|YGOCam|YGOPose|YGONative|FATAL EXCEPTION|AndroidRuntime|chromium.*Uncaught|Console" logcat-full.txt | head -300 > logcat.txt || true
