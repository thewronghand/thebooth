# 요청: 윈도우에서 테스트 다시 돌리기·두 칸 내보내기 시간 재기 (fix/windows-tests)

`docs/windows-release-check-0.5.0.md` 1절의 윈도우 전용 실패(vitest 5건, pytest 27건)를 고친 브랜치다. 윈도우에서 다시 돌려서 결과를 남겨 주세요.

## 1. 브랜치 받기

```powershell
git fetch origin
git switch fix/windows-tests
git pull --ff-only origin fix/windows-tests
```

## 2. PYTHONUTF8 없이 실행

이번에는 `PYTHONUTF8`을 **주지 않고** 돌린다. 지난번처럼 켜 두었다면 먼저 지운다.

```powershell
Remove-Item Env:PYTHONUTF8 -ErrorAction SilentlyContinue
Remove-Item Env:PYTHONIOENCODING -ErrorAction SilentlyContinue
```

레포 루트에서 pytest 전체를 돌린다.

```powershell
uv sync
uv run pytest -q
```

`app` 폴더에서 vitest 전체를 돌린다.

```powershell
cd app
pnpm install --frozen-lockfile
pnpm test
```

## 3. 눈여겨볼 것

- **`test_video_options.py`의 `test_real_box_contains_glyphs_with_nearby_margins` (26건)**: 이번에 앱 코드를 고쳤다. 윈도우에서는 자막 박스 폭을 macOS 실측표 대신 실제 글꼴 파일(Yu Gothic Bold·Malgun Gothic·Malgun Gothic Bold)의 글자 폭으로 잰다.
  - 그래도 실패하면 아래 명령의 출력도 결과 파일에 적어 주세요. `False`가 나오면 글꼴 파일을 못 읽어서 예전 표로 돌아간 것이다.

    ```powershell
    uv run python -c "from thebooth import fonts; print([fonts.advances(key) is not None for key in ('jp', 'kr', 'kr-bold')])"
    ```

- **`editorDom.test.ts`, `uiRender.test.ts`**: 원인을 아직 모른다. 실패하면 첫 줄만이 아니라 오류 메시지 전체(특히 `화면이 준비되지 않았습니다(창 W×H)` 줄과 그 아래 Electron 출력)를 적어 주세요.
  - 화면 해상도와 배율(예: 1920×1080, 125%)도 함께 적어 주세요. 편집기 테스트는 창을 1600×1100까지 키우는데, 화면보다 큰 창을 윈도우가 줄였는지 보려는 것이다.
- **링크 관련 테스트**: 개발자 모드가 꺼져 있으면 폴더 링크 테스트는 정션으로 대신 돌고, 파일 링크 테스트 2건(pytest `test_delete_model_removes_file_link_but_keeps_target`, vitest `링크로 된 배경 파일은 읽지 않는다`)은 skip된다. skip은 실패가 아니다.
- cp949 디코드 오류(`UnicodeDecodeError: 'cp949' codec ...`)가 하나라도 나오면 그 테스트 이름을 적어 주세요.

## 4. 두 칸 내보내기 시간 다시 재기

이 브랜치에는 두 칸(네모 칸 + 아래 칸)을 켠 내보내기에서 빈 곳을 빼고 보내는 속도 개선도 들어 있다. `docs/windows-release-check-0.5.0.md` 3절과 같은 곡·설정으로, 이 브랜치로 만든 설치 파일에서 아래 다섯 개를 내보내 시간과 프레임 수를 적어 주세요.

- Radar + Pitch Bars, Graph + Heatmap, Melody Trail + Note Highway, 비주얼라이저 없음, Radar만
- 지난번 값: 104.4 / 104.9 / 103.3 / 42.4 / 49.6초, 모두 6474프레임

## 5. 결과 남기기

`requests/windows-tests-result.md`를 만들어 아래를 적는다. 모두 통과했으면 요약 줄만 적는다.

- pytest·vitest 각각의 마지막 요약 줄 (통과·실패·skip 수)
- 실패한 테스트마다 이름(예: `tests/test_jobs.py::test_event_numbers_resume_and_history_limit`)과 오류 첫 줄. 위 3절에서 더 적어 달라고 한 것은 함께 적는다.
- 4절 내보내기 다섯 개의 시간·프레임 수

같은 브랜치(`fix/windows-tests`)에 커밋하고 push한다.

```powershell
git add requests/windows-tests-result.md
git commit -m "윈도우 테스트 재실행 결과"
git push origin fix/windows-tests
```

- 커밋 메시지는 **한국어 제목 한 줄만** 쓴다. 본문, `Co-Authored-By` 같은 트레일러, 생성 도구 표기를 넣지 않는다.
- **main에 직접 push하지 않는다.** `fix/windows-tests` 브랜치에만 push한다.
