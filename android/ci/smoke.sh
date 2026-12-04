#!/bin/bash
# Teste de fumaça no emulador: (1) sem permissão da câmera (aparece o pedido); (2) reinstalado já com a permissão.
set -x
APK=yugioh-ar-teste.apk
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n com.ks.yugiohar/.MainActivity
sleep 10
adb shell pidof com.ks.yugiohar && echo "VIVO sem permissão" || echo "MORREU sem permissão"
adb exec-out screencap -p > tela1.png
adb uninstall com.ks.yugiohar
adb install -g "$APK"
adb shell am start -W -n com.ks.yugiohar/.MainActivity
sleep 25
adb shell pidof com.ks.yugiohar && echo "VIVO com permissão" || echo "MORREU com permissão"
adb exec-out screencap -p > tela2.png
adb shell input keyevent KEYCODE_BACK
adb logcat -d > logcat-full.txt
grep -E "FATAL EXCEPTION|AndroidRuntime|yugiohar|CameraX|Camera2" logcat-full.txt | head -400 > logcat.txt || true
