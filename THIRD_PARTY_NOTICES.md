# 제3자 고지

thebooth는 GPL-3.0-or-later로 배포한다(`LICENSE`). 아래는 레포에 포함하거나 설치 파일에 함께 넣는 외부 코드, 실행 시 설치하는 주요 의존성, 사용자가 받는 모델·도구의 라이선스다.

## 레포에 포함한 외부 코드

| 대상 | 위치 | 출처 | 라이선스 |
|---|---|---|---|
| RMVPE 추론 신경망·멜 스펙트로그램 | `src/thebooth/rmvpe_model.py` | RVC-Project/Retrieval-based-Voice-Conversion-WebUI `infer/rmvpe.py` (수정함) | MIT — 저작권·허가문 전문은 파일 머리에 있다 |
| 앱 아이콘 | `app/build/icon.*` | Lucide `mic` 아이콘 (배경·크기를 바꿔 수정함) | ISC — 전문은 `app/licenses/lucide/LICENSE`(설치 파일의 `resources/licenses/lucide/`) |
| D2Coding (© 2015 NAVER Corporation) — TUI 테마의 가사 글꼴 | `src/thebooth/theme_fonts/D2Coding*.ttf` | `@fontsource/d2coding` 5.2.1의 woff를 TTF로 풀었다(글자는 고치지 않음) | SIL Open Font License 1.1 — 전문은 같은 폴더의 `LICENSE-d2coding` |
| Booth Dot — RPG 테마의 가사 글꼴 | `src/thebooth/theme_fonts/BoothDot.ttf` | Neo둥근모(© 2017-2021 Eunbin Jeong (Dalgona.), `@kfonts/neodgm` 0.5.0)에 DotGothic16(© 2020 The DotGothic16 Project Authors, `@fontsource/dotgothic16` 5.3.2)의 가나·한자·문장부호를 합쳐 이름을 바꿨다(`scripts/theme_fonts.py`) | SIL Open Font License 1.1 — 전문은 같은 폴더의 `LICENSE-neodgm`·`LICENSE-dotgothic16` |
| jassub 렌더러 패치 | `app/patches/jassub@2.5.34.patch` | jassub 2.5.34 배포본 `dist/worker/renderers/*-renderer.js` (`desynchronized`를 `false`로 수정) | jassub와 같음: LGPL-2.1-or-later AND (FTL OR GPL-2.0-or-later) AND MIT AND MIT-Modern-Variant AND ISC AND NTP AND Zlib AND BSL-1.0 |

## 설치 파일에 함께 넣는 것

| 대상 | 라이선스 | 고지 |
|---|---|---|
| uv (Astral Software Inc.) | MIT OR Apache-2.0 | `app/licenses/uv/` — 설치 파일의 `resources/licenses/uv/`에 들어간다 |
| signalsmith-stretch 1.3.2 (Geraint Luff / Signalsmith Audio Ltd.) — 연습 모드 실시간 키 변경 | MIT | `app/licenses/signalsmith-stretch/LICENSE` — npm 배포본에 LICENSE 파일이 없어 원 저장소(Signalsmith-Audio/signalsmith-stretch)의 전문을 넣었다. 설치 파일의 `resources/licenses/signalsmith-stretch/`에 들어간다 |
| D2Coding (© 2015 NAVER Corporation) — TUI 테마 글꼴. `@fontsource/d2coding` 5.2.1의 파일 | SIL Open Font License 1.1 | `app/licenses/d2coding/LICENSE` — 설치 파일의 `resources/licenses/d2coding/`에 들어간다 |
| Neo둥근모 (© 2017-2021 Eunbin Jeong (Dalgona.)) — RPG 테마 글꼴. `@kfonts/neodgm` 0.5.0의 파일 | SIL Open Font License 1.1 | `app/licenses/neodgm/LICENSE` — 설치 파일의 `resources/licenses/neodgm/`에 들어간다 |
| DotGothic16 (© 2020 The DotGothic16 Project Authors) — RPG 테마의 가나·한자 글꼴. `@fontsource/dotgothic16` 5.3.2의 파일 | SIL Open Font License 1.1 | `app/licenses/dotgothic16/LICENSE` — 설치 파일의 `resources/licenses/dotgothic16/`에 들어간다 |
| Pretendard (© 2021 Kil Hyung-jin) — Synth·Dither·Akira·Jelly·Riso 테마 글꼴. `pretendard` 1.3.9의 파일 | SIL Open Font License 1.1 | `app/licenses/pretendard/LICENSE` — 설치 파일의 `resources/licenses/pretendard/`에 들어간다 |
| Archivo (© 2020 The Archivo Project Authors) — Akira 테마의 영문·숫자 글꼴. `@fontsource-variable/archivo` 6.0.3의 파일 | SIL Open Font License 1.1 | `app/licenses/archivo/LICENSE` — 설치 파일의 `resources/licenses/archivo/`에 들어간다 |
| Synth Display — Synth 테마의 제목 글꼴. Black Han Sans(© 2015 The Black Han Sans Project Authors)를 고친 것으로 `@thewrong/ui` 0.23.0에 들어 있다 | SIL Open Font License 1.1 | `app/licenses/synth-display/LICENSE` — 설치 파일의 `resources/licenses/synth-display/`에 들어간다 |
| Akira Wide — Akira 테마의 제목·버튼 한글 글꼴. Pretendard(© 2021 Kil Hyung-jin)를 고친 것으로 `@thewrong/ui` 0.23.0에 들어 있다 | SIL Open Font License 1.1 | `app/licenses/akira-wide/LICENSE` — 설치 파일의 `resources/licenses/akira-wide/`에 들어간다 |
| fflate 0.8.4 (Arjun Barrett) — 폰용 연습 파일 읽기. 폰 앱에만 들어간다 | MIT | npm 배포본의 LICENSE |
| qr 0.7.2 (Paul Miller) — QR 그리기(PC)와 읽기(폰 앱) | MIT OR Apache-2.0 중 MIT를 고름 | npm 배포본의 LICENSE-MIT |
| @sentry/core 11.28.0 (Functional Software, Inc.) — 동의한 오류 정보 보내기 | MIT | npm 배포본의 LICENSE |
| 렌더러 번들(React, @thewrong/ui, jassub 등 npm 패키지) | 각 패키지 라이선스(MIT 계열, jassub는 위와 같음) | 각 패키지 배포본의 LICENSE |

## 폰 앱에 함께 넣는 것

폰 앱(APK)에는 렌더러 번들과 같은 npm 패키지, signalsmith-stretch, fflate, qr, wasm-media-encoders, D2Coding, Neo둥근모, DotGothic16, Pretendard, Archivo, Synth Display, Akira Wide, 가사용 D2Coding·Booth Dot, 아래 글꼴과 다음이 들어간다. 전문은 앱의 「오픈소스 라이선스」에서 볼 수 있다.

| 대상 | 라이선스 | 고지 |
|---|---|---|
| Capacitor 9.2.0 (Ionic / Drifty Co.) | MIT | npm 배포본의 LICENSE |
| jassub 2.5.34의 `jassub-worker*.wasm`에 든 libass(ISC)·FreeType(FTL을 고름)·FriBidi(LGPL-2.1-or-later)·HarfBuzz(MIT-Modern-Variant)·Brotli(MIT) | 왼쪽과 같음. 일부 파일은 NTP·Zlib·BSL-1.0 | `app/licenses/jassub/` — npm 배포본에는 jassub의 MIT 전문만 있어, 2.5.34를 만든 커밋(`ThaUnknown/jassub` 84c2eed)의 `build/license_fullnotice`와 그 커밋이 가리키는 각 라이브러리의 전문을 넣었다. wasm의 소스와 빌드 방법도 그 커밋에 있다 |
| wasm-media-encoders 0.7.0 (arseneyr) — 부른 것을 MP3로 만들 때 쓴다 | MIT | npm 배포본의 LICENSE |
| 그 안의 `mp3.wasm`에 든 LAME | LGPL-2.1 이상(LGPL 전문은 FriBidi와 같은 글) | `app/licenses/jassub/LICENSE-fribidi`와 같은 전문. 소스와 빌드 방법은 원 저장소(`arseneyr/wasm-media-encoders`)에 있다 |
| AndroidX 라이브러리 | Apache-2.0 | `app/licenses/uv/LICENSE-APACHE`와 같은 전문 |

Gradle 실행기(`app/android/gradlew`·`gradle-wrapper.jar`, Apache-2.0)는 레포에만 있고 APK에는 들어가지 않는다.

## 폰 앱에 넣을 글꼴

폰용 연습 파일(`.boothplay`)의 자막과 비주얼라이저는 아래 글꼴로 그린다. 글꼴 파일은 레포·PC 설치 파일·연습 파일에 넣지 않고 폰 앱에 한 벌만 넣는다. 레포에는 글자 폭 표만 있고, 받는 곳·버전·sha256은 `src/thebooth/phone_fonts.json`에 있다.

| 대상 | 라이선스 | 고지 |
|---|---|---|
| Noto Sans CJK 2.004 (JP Bold, KR Regular·Bold. © 2014-2021 Adobe) — 자막 | SIL Open Font License 1.1 | `app/licenses/noto-cjk/LICENSE` |
| DejaVu Sans Mono 2.37 (Book·Bold. © 2003 Bitstream, Inc., © 2006 Tavmjong Bah) — 비주얼라이저 | Bitstream Vera Fonts License·Arev Fonts License (DejaVu가 바꾼 부분은 퍼블릭 도메인) | `app/licenses/dejavu/LICENSE` |

## 첫 실행 때 설치하는 주요 Python 의존성

앱은 첫 실행 때 `uv`로 `pyproject.toml`·`uv.lock`의 패키지를 PyPI 등 원 배포처에서 받아 설치한다. 직접 의존성 중 카피레프트 라이선스인 것은 다음과 같다.

| 패키지 | 라이선스 | 비고 |
|---|---|---|
| pedalboard | GPL-3.0 | 키 변경·오디오 입출력 (직접 의존) |
| lameenc | LGPL-3.0-or-later | MP3 인코딩 (demucs 경유) |
| soxr | LGPL-2.1-or-later | 리샘플링 (간접 의존) |

그 밖의 직접 의존성(demucs, torch, bs-roformer, torchfcpe, stable-ts, openai-whisper, librosa, fastapi, uvicorn, typer, fonttools 등)은 MIT·BSD·ISC·Apache-2.0 계열이다.

## 사용자가 받는 모델·도구

레포와 설치 파일에는 모델 가중치와 ffmpeg가 들어 있지 않다. 사용자가 환경 설정이나 `thebooth models pull`로 원 배포처에서 직접 받는다. 각 항목의 라이선스는 `src/thebooth/manifest.json`의 `license`와 [docs/reference.md](docs/reference.md)의 모델 표에 있다.

- ffmpeg 빌드(macOS arm64·Windows x64)는 GPLv3 빌드다.
- `melband-roformer-karaoke`는 원 배포처에 라이선스가 명시되어 있지 않다.
