## 설치

| 파일 | 대상 |
|------|------|
| `thebooth-<버전>-mac-arm64.dmg` | macOS, Apple Silicon(M1 이후) |
| `thebooth-<버전>-win-x64.exe` | Windows 10/11 x64 |
| `thebooth-<버전>-android.apk` | 안드로이드 폰 앱(연습·녹음). PC 앱 시작 화면의 **폰 앱 받기**로 QR을 찍어 받을 수도 있다 |

설치한 앱을 처음 열면 실행 환경(Python과 패키지, 수 GB)을 자동으로 구성하고, **준비** 화면에서 필요한 모델을 받는다. 디스크 여유 20GB 이상을 권장한다.

### macOS: "손상되어 열 수 없습니다" 경고가 나올 때

서명·공증하지 않은 빌드라 내려받은 앱에 격리 속성이 붙어 차단된다. DMG에서 `thebooth.app`을 응용 프로그램 폴더로 옮긴 뒤 터미널에서 실행한다.

```bash
xattr -cr /Applications/thebooth.app
```

### Windows: "Windows의 PC 보호" 창이 뜰 때

서명하지 않은 설치 파일이라 SmartScreen이 막는다. **추가 정보** → **실행**을 누른다.

## 주의

음원·가사는 사용자가 직접 준비하고, 모든 처리는 이 컴퓨터 안에서만 한다. 만든 MR·영상은 개인 연습 용도로만 쓰고 배포하거나 공개 업로드하지 않는다.
