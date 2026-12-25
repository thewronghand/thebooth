"""CLI 명령의 인자와 옵션 정의."""

from pathlib import Path
from typing import Annotated

import typer

from thebooth import keys, make_options
from thebooth.audio import MAX_SEMITONES

SongInput = Annotated[
    Path, typer.Argument(exists=True, dir_okay=False, readable=True, help="원곡 파일")
]
MrOutput = Annotated[Path, typer.Option("-o", "--output", help="MR 출력 경로 (.mp3)")]
Key = Annotated[
    int,
    typer.Option(
        "--key", "-k", min=-MAX_SEMITONES, max=MAX_SEMITONES, help="키 변경 (반음, 예: -2)"
    ),
]
VocalsOutput = Annotated[
    Path | None, typer.Option("--vocals", help="분리한 보컬도 같은 키로 저장할 경로 (.mp3)")
]
MrMethodName = Annotated[
    str, typer.Option("--mr-method", help="stems(모델이 낸 반주, 기본) | subtract(원곡−보컬)")
]
ModelId = Annotated[
    str,
    typer.Option(
        "--model",
        "-m",
        help="분리 모델 id (`models list` 참고). melband-roformer-karaoke는 코러스를 남긴다",
    ),
]
Guide = Annotated[
    bool,
    typer.Option(
        "--guide/--no-guide",
        help="멜로디 가이드. 가이드는 -m melband-roformer-karaoke와 함께 쓰는 것을 권장",
    ),
]
GuideLevel = Annotated[
    float,
    typer.Option(
        "--guide-level",
        min=make_options.GUIDE_LEVEL_MIN_DB,
        max=make_options.GUIDE_LEVEL_MAX_DB,
        help="원래 보컬 대비 가이드 음량 (dB)",
    ),
]
PitchName = Annotated[str, typer.Option("--pitch", help="가이드 음높이 추출기: fcpe(기본) | rmvpe")]
Gender = Annotated[
    str | None,
    typer.Option(
        "--gender",
        help=f"남/여 키 전환: m2f(남→여 +{keys.GENDER_SHIFT_SEMITONES}) | "
        f"f2m(여→남 -{keys.GENDER_SHIFT_SEMITONES}). --key와 더해진다",
    ),
]
LyricsFile = Annotated[Path | None, typer.Option("--lyrics", help="가사 UTF-8 텍스트 파일")]
LyricsExtraFile = Annotated[
    Path | None, typer.Option("--lyrics-extra", help="발음·번역이 담긴 보조 파일")
]
LyricsLanguage = Annotated[str, typer.Option("--lyrics-lang", help="Whisper 가사 언어 코드")]
VideoOutput = Annotated[Path | None, typer.Option("--video", help="가사 영상 출력 (.mp4)")]
BackgroundImage = Annotated[Path | None, typer.Option("--background", help="배경 이미지")]
VideoBackground = Annotated[
    str | None, typer.Option("--video-background", help="영상 배경: source | image | solid")
]
Box = Annotated[bool | None, typer.Option("--box/--no-box", help="자막 뒤 박스 켜기/끄기")]
BoxOpacity = Annotated[
    int, typer.Option("--box-opacity", min=10, max=100, help="박스 불투명도 (%)")
]
ResolutionName = Annotated[
    str, typer.Option("--resolution", help="영상 해상도: 1280x720 | 1920x1080")
]
Title = Annotated[
    str | None, typer.Option("--title", help="곡 정보 카드 제목 (기본: 원곡 파일 이름)")
]
Artist = Annotated[str | None, typer.Option("--artist", help="곡 정보 카드 가수")]
Ruby = Annotated[bool, typer.Option("--ruby/--no-ruby", help="가사 루비 표시")]
TitleCard = Annotated[
    float | None, typer.Option("--title-card", min=2, max=15, help="곡 정보 카드 길이(초)")
]
Countdown = Annotated[
    float | None, typer.Option("--countdown", min=3, max=60, help="카운트다운 앞 공백(초)")
]
AssInput = Annotated[Path, typer.Option("--ass", exists=True, dir_okay=False, readable=True)]
AudioInput = Annotated[Path, typer.Option("--audio", exists=True, dir_okay=False, readable=True)]
RenderOutput = Annotated[Path, typer.Option("-o", "--output", help="영상 출력 (.mp4)")]
SourceVideo = Annotated[Path | None, typer.Option("--source-video", help="원본 영상")]
EditedBoxOpacity = Annotated[
    int | None, typer.Option("--box-opacity", min=10, max=100, help="박스 불투명도 (%)")
]
