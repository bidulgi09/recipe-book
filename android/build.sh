#!/usr/bin/env bash
# 그레이들 없이 APK를 만든다. ANDROID_HOME(platforms;android-34, build-tools;35.0.0)이 필요하다.
# 서명 키는 저장소에 없다. KEYSTORE와 KEYPASS를 주면 그 키로, 없으면 시험용 키로 서명한다.
set -euo pipefail
cd "$(dirname "$0")"; T="$ANDROID_HOME/build-tools/35.0.0"; J="$ANDROID_HOME/platforms/android-34/android.jar"; O="${OUT:-build}"
rm -rf "$O/classes"; mkdir -p "$O/classes"
"$T/aapt2" compile --dir res -o "$O/res.zip"
"$T/aapt2" link ${DEBUG:+--debug-mode} -I "$J" --manifest AndroidManifest.xml -o "$O/a.apk" "$O/res.zip"
javac -nowarn -source 8 -target 8 -encoding UTF-8 -bootclasspath "$J" -cp "$T/core-lambda-stubs.jar" -d "$O/classes" $(find src -name '*.java')
"$T/d8" --release --min-api 26 --lib "$J" --output "$O" $(find "$O/classes" -name '*.class')
(cd "$O" && zip -q a.apk classes.dex)
"$T/zipalign" -f 4 "$O/a.apk" "$O/b.apk"
if [ -z "${KEYSTORE:-}" ]; then KEYSTORE="$O/test.p12" KEYPASS=testtest; [ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -storepass "$KEYPASS" -alias app -keyalg RSA -keysize 2048 -validity 10000 -dname CN=test; fi
export KEYPASS; "$T/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYPASS --out "$O/recipe-book.apk" "$O/b.apk"
"$T/apksigner" verify --print-certs "$O/recipe-book.apk" | head -2; ls -l "$O/recipe-book.apk"
