#!/bin/bash
# Teste de fumaça no emulador: abre o app sem e com a permissão da câmera e guarda o log de falhas e um print.
set -x
APK=yugioh-ar-teste.apk
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n com.ks.yugiohar/.MainActivity
sleep 10
adb shell pidof com.ks.yugiohar && echo "VIVO sem permissão" || echo "MORREU sem permissão"
adb exec-out screencap -p > tela1.png
adb shell am force-stop com.ks.yugiohar
adb shell pm grant com.ks.yugiohar android.permission.CAMERA
adb shell am start -W -n com.ks.yugiohar/.MainActivity
sleep 20
adb shell pidof com.ks.yugiohar && echo "VIVO com permissão" || echo "MORREU com permissão"
adb exec-out screencap -p > tela2.png
adb logcat -d > logcat-full.txt
grep -E "FATAL EXCEPTION|AndroidRuntime|yugiohar|CameraX|Camera2" logcat-full.txt | head -400 > logcat.txt || true
