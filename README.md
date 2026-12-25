# 영상 레시피북

유튜브 링크나 요리 영상, 사진, 글을 넣으면 재료와 만드는 법, 태그, 순서도를 정리해 주는 웹앱.

- `site/` 웹앱. 빌드 없이 그대로 GitHub Pages에 올라간다.
  - `app.js` 화면, `store.js` 저장(IndexedDB)과 Gemini 연결
  - `asr/` 영상 파일의 말을 기기 안에서 듣는 한국어 음성 인식기
- `android/` 안드로이드 앱. 웹앱을 띄우고 공유 받기, 장면 캡처, 백업 저장을 맡는다. `ANDROID_HOME=... KEYSTORE=... KEYPASS=... ./android/build.sh`로 만들어 `site/recipe-book.apk`에 둔다. 서명 키는 저장소에 없다.
- `ear/` 음성 인식기의 러스트 소스 (`rten` 0.28)

Gemini API 키는 코드에 넣지 않는다. 앱의 설정 칸에 넣으면 그 브라우저에만 저장된다.

## 음성 인식기 다시 만들기

```sh
cd ear
RUSTFLAGS="-C target-feature=+simd128,+bulk-memory" cargo build --release --target wasm32-unknown-unknown
npx -p binaryen@129 wasm-opt -O2 --all-features --strip-debug --strip-producers target/wasm32-unknown-unknown/release/ear.wasm -o ../site/asr/ear.wasm
```

파일 크기가 바뀌면 `site/app.js`의 `PARTS`에 적힌 크기도 고친다.
모델은 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models)의 `sherpa-onnx-zipformer-korean-2024-06-24` int8 판이다.
