"""thebooth CLI."""

import sys
import tempfile
from pathlib import Path
from typing import Annotated, Literal, cast

import typer

from thebooth import keys, models, paths, pipeline, tools
from thebooth.audio import MAX_SEMITONES
from thebooth.progress import ConsoleProgress
from thebooth.stems import MrMethod
from thebooth.video_options import (
    DEFAULT_RESOLUTION,
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    Background,
    Resolution,
    SubtitleExtras,
    dimensions,
    validate_background,
    validate_video,
)

app = typer.Typer(no_args_is_help=True, add_completion=False, help="노래방 연습용 MR 만들기")
models_app = typer.Typer(no_args_is_help=True, help="모델 관리")
app.add_typer(models_app, name="models")


ID_WIDTH = 26


def _mb(size: int) -> str:
    return f"{size / 1_000_000:.1f}MB"


@models_app.command("list")
def models_list() -> None:
    """manifest의 모델과 설치 여부를 보여준다."""
    root = paths.models_dir()
    typer.echo(f"모델 폴더: {root}")
    for spec in models.load_manifest():
        mark = (
            "이 플랫폼 미지원"
            if not models.supports_platform(spec)
            else ("설치됨" if models.is_installed(spec, root) else "미설치")
        )
        typer.echo(f"  {spec.id:<{ID_WIDTH}} [{mark}] {spec.purpose}  {_mb(spec.total_size)}")
        typer.echo(f"  {'':<{ID_WIDTH}} {spec.description}")
        if spec.details:
            speed = f" 속도: {spec.details.speed}." if spec.details.speed else ""
            typer.echo(f"  {'':<{ID_WIDTH}} {spec.details.keeps} {spec.details.fits}{speed}")
        typer.echo(f"  {'':<{ID_WIDTH}} 라이선스: {spec.license}")


@models_app.command("pull")
def models_pull(model_id: Annotated[str, typer.Argument(help="모델 id (예: htdemucs)")]) -> None:
    """모델을 받는다. 중단됐으면 이어받고, sha256이 맞아야 설치된다."""
    try:
        spec = models.get_spec(model_id)
    except KeyError as e:
        typer.echo(str(e.args[0]), err=True)
        raise typer.Exit(1) from e
    if not models.supports_platform(spec):
        typer.echo(f"{spec.id}: 이 플랫폼 미지원 ({spec.platform})", err=True)
        raise typer.Exit(1)
    root = paths.models_dir()
    if models.is_installed(spec, root):
        typer.echo(f"{spec.id}: 이미 설치됨 ({models.model_path(spec, root)})")
        return

    try:
        folder = models.pull(spec, root, progress=ConsoleProgress(stream=sys.stdout))
    except (models.DownloadError, OSError) as e:
        typer.echo(f"\n다운로드 실패: {e}", err=True)
        raise typer.Exit(1) from e
    typer.echo(f"{spec.id}: 설치 완료 ({folder})")


@app.command()
def make(
    ctx: typer.Context,
    input_path: Annotated[
        Path, typer.Argument(exists=True, dir_okay=False, readable=True, help="원곡 파일")
    ],
    output: Annotated[Path, typer.Option("-o", "--output", help="MR 출력 경로 (.mp3)")],
    key: Annotated[
        int,
        typer.Option(
            "--key", "-k", min=-MAX_SEMITONES, max=MAX_SEMITONES, help="키 변경 (반음, 예: -2)"
        ),
    ] = 0,
    vocals: Annotated[
        Path | None, typer.Option("--vocals", help="분리한 보컬도 같은 키로 저장할 경로 (.mp3)")
    ] = None,
    mr_method: Annotated[
        str, typer.Option("--mr-method", help="stems(모델이 낸 반주, 기본) | subtract(원곡−보컬)")
    ] = "stems",
    model: Annotated[
        str,
        typer.Option(
            "--model",
            "-m",
            help="분리 모델 id (`models list` 참고). melband-roformer-karaoke는 코러스를 남긴다",
        ),
    ] = pipeline.DEFAULT_MODEL_ID,
    guide: Annotated[
        bool,
        typer.Option(
            "--guide/--no-guide",
            help="멜로디 가이드. 가이드는 -m melband-roformer-karaoke와 함께 쓰는 것을 권장",
        ),
    ] = False,
    guide_level: Annotated[
        float,
        typer.Option(
            "--guide-level",
            min=pipeline.GUIDE_LEVEL_MIN_DB,
            max=pipeline.GUIDE_LEVEL_MAX_DB,
            help="원래 보컬 대비 가이드 음량 (dB)",
        ),
    ] = pipeline.GUIDE_LEVEL_DEFAULT_DB,
    pitch: Annotated[
        str, typer.Option("--pitch", help="가이드 음높이 추출기: fcpe(기본) | rmvpe")
    ] = "fcpe",
    gender: Annotated[
        str | None,
        typer.Option(
            "--gender",
            help=f"남/여 키 전환: m2f(남→여 +{keys.GENDER_SHIFT_SEMITONES}) | "
            f"f2m(여→남 -{keys.GENDER_SHIFT_SEMITONES}). --key와 더해진다",
        ),
    ] = None,
    lyrics: Annotated[Path | None, typer.Option("--lyrics", help="가사 UTF-8 텍스트 파일")] = None,
    lyrics_extra: Annotated[
        Path | None, typer.Option("--lyrics-extra", help="발음·번역이 담긴 보조 파일")
    ] = None,
    lyrics_lang: Annotated[
        str, typer.Option("--lyrics-lang", help="Whisper 가사 언어 코드")
    ] = "ja",
    video: Annotated[Path | None, typer.Option("--video", help="가사 영상 출력 (.mp4)")] = None,
    background: Annotated[Path | None, typer.Option("--background", help="배경 이미지")] = None,
    video_background: Annotated[
        str | None, typer.Option("--video-background", help="영상 배경: source | image | solid")
    ] = None,
    box: Annotated[
        bool | None, typer.Option("--box/--no-box", help="자막 뒤 박스 켜기/끄기")
    ] = None,
    box_opacity: Annotated[
        int, typer.Option("--box-opacity", min=10, max=100, help="박스 불투명도 (%)")
    ] = 60,
    resolution: Annotated[
        str, typer.Option("--resolution", help="영상 해상도: 1280x720 | 1920x1080")
    ] = DEFAULT_RESOLUTION,
    title: Annotated[
        str | None, typer.Option("--title", help="곡 정보 카드 제목 (기본: 원곡 파일 이름)")
    ] = None,
    artist: Annotated[str | None, typer.Option("--artist", help="곡 정보 카드 가수")] = None,
    ruby: Annotated[bool, typer.Option("--ruby/--no-ruby", help="가사 루비 표시")] = False,
    title_card: Annotated[
        float | None, typer.Option("--title-card", min=2, max=15, help="곡 정보 카드 길이(초)")
    ] = None,
    countdown: Annotated[
        float | None, typer.Option("--countdown", min=3, max=60, help="카운트다운 앞 공백(초)")
    ] = None,
) -> None:
    """보컬을 빼고 키를 바꿔 MP3(320kbps)로 저장한다."""
    if video is not None and background is not None and video_background in ("source", "solid"):
        typer.echo("배경 이미지와 원본 영상 또는 단색 배경은 함께 지정할 수 없습니다.", err=True)
        raise typer.Exit(2)
    if video is not None and video_background == "image" and background is None:
        typer.echo("--video-background image에는 --background가 필요합니다.", err=True)
        raise typer.Exit(2)
    if video is None and (lyrics is not None or lyrics_extra is not None):
        typer.echo("참고: --video가 없어 --lyrics·--lyrics-extra는 적용되지 않습니다.", err=True)
    if video is None and any(
        getattr(ctx.get_parameter_source(name), "name", None) == "COMMANDLINE"
        for name in ("background", "box", "box_opacity", "resolution")
    ):
        typer.echo(
            "참고: --video가 없어 "
            "--background·--box·--box-opacity·--resolution은 적용되지 않습니다.",
            err=True,
        )
    if video is None and video_background is not None:
        typer.echo("참고: --video가 없어 --video-background는 적용되지 않습니다.", err=True)
    if video is None and (
        ruby or title_card is not None or countdown is not None or artist or title
    ):
        typer.echo("참고: --video가 없어 자막 추가 옵션은 적용되지 않습니다.", err=True)
    if video is not None and title_card is None and (artist is not None or title is not None):
        typer.echo("참고: --title-card가 없어 --artist·--title은 적용되지 않습니다.", err=True)
    if artist is not None and len(artist.strip()) > 200:
        typer.echo("가수 이름은 200자 이하여야 합니다.", err=True)
        raise typer.Exit(2)
    if not guide and (pitch != "fcpe" or guide_level != pipeline.GUIDE_LEVEL_DEFAULT_DB):
        typer.echo("참고: --guide가 없어 --pitch·--guide-level은 적용되지 않습니다.", err=True)
    gender_switch = cast(keys.GenderSwitch | None, gender)
    method = cast(MrMethod, mr_method)
    pitch_name = cast(Literal["fcpe", "rmvpe"], pitch)
    root = paths.models_dir()
    try:
        chosen_resolution = (
            cast(Resolution, resolution) if video is not None else DEFAULT_RESOLUTION
        )
        dimensions(chosen_resolution)
        semitones = keys.total_semitones(gender_switch, key)
        prepared = pipeline.validate_make(
            input_path,
            output,
            semitones,
            models_root=root,
            vocals_output=vocals,
            mr_method=method,
            model_id=model,
            guide=guide,
            guide_level_db=guide_level,
            pitch_extractor=pitch_name,
            lyrics=lyrics,
            lyrics_extra=lyrics_extra,
            lyrics_lang=lyrics_lang,
            video_output=video,
            background=background,
            video_background=cast(Background | None, video_background)
            if video is not None
            else None,
            resolution=chosen_resolution,
            box=box,
            box_opacity=box_opacity,
        )
    except KeyError as e:
        typer.echo(str(e.args[0]), err=True)
        raise typer.Exit(2) from e
    except ValueError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    except (pipeline.ModelNotInstalledError, OSError) as e:
        typer.echo(f"실패: {e}", err=True)
        raise typer.Exit(1) from e
    lyrics_lang = prepared.lyrics_lang

    extras: SubtitleExtras = {}
    if ruby or title_card is not None or countdown is not None:
        extras = {
            "ruby": ruby,
            "title": title.strip() if title and title.strip() else input_path.stem,
            "artist": artist.strip() if artist and artist.strip() else None,
            "title_card": title_card,
            "countdown": countdown,
        }
    try:
        result = pipeline.make(
            input_path,
            output,
            semitones,
            models_root=root,
            cache_root=paths.cache_dir(),
            vocals_output=vocals,
            mr_method=method,
            model_id=model,
            guide=guide,
            guide_level_db=guide_level,
            pitch_extractor=pitch_name,
            lyrics=lyrics,
            lyrics_extra=lyrics_extra,
            lyrics_lang=lyrics_lang,
            video_output=video,
            background=background,
            video_background=cast(Background | None, video_background)
            if video is not None
            else None,
            resolution=chosen_resolution,
            box=box,
            box_opacity=box_opacity,
            **extras,
            progress=ConsoleProgress(),
            prepared=prepared,
        )
    except pipeline.PathConflictError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    except (pipeline.ModelNotInstalledError, ValueError, OSError) as e:
        # 디코딩 불가 입력·모델 형식 오류·쓰기 실패 — traceback 대신 한 줄로
        message = tools.ffmpeg_install_message() if str(e) == VIDEO_FFMPEG_MISSING else str(e)
        typer.echo(f"실패: {message}", err=True)
        from thebooth.alignment_report import AlignmentFailed

        if isinstance(e, AlignmentFailed) and e.report.log_path:
            typer.echo(f"정렬 기록: {e.report.log_path}", err=True)
        raise typer.Exit(1) from e

    source = (
        "캐시 재사용" if result.cache_hit else f"분리 완료 (모델: {model}, 장치: {result.device})"
    )
    typer.echo(f"{source} → MR 저장: {result.output} ({keys.describe(gender_switch, key)})")
    if result.guide:
        note_source = "캐시 재사용" if result.note_cache_hit else "추출 완료"
        typer.echo(f"멜로디 가이드: {pitch_name}, 음표 {result.note_count}개 ({note_source})")
    if result.vocals_output:
        typer.echo(f"보컬 저장: {result.vocals_output}")
    if result.video_output is not None:
        typer.echo(f"영상 저장: {result.video_output}")
        typer.echo(f"ASS 저장: {result.ass_output}")
        if result.ass_backup is not None:
            typer.echo(f"기존 ASS 백업: {result.ass_backup}")
        if result.subtitle_overflow_count:
            typer.echo(
                f"자막 너비 경고: {result.subtitle_overflow_count}줄이 화면을 넘을 수 있습니다.",
                err=True,
            )


@app.command("video")
def render_video(
    ass: Annotated[Path, typer.Option("--ass", exists=True, dir_okay=False, readable=True)],
    audio: Annotated[Path, typer.Option("--audio", exists=True, dir_okay=False, readable=True)],
    output: Annotated[Path, typer.Option("-o", "--output", help="영상 출력 (.mp4)")],
    background: Annotated[Path | None, typer.Option("--background", help="배경 이미지")] = None,
    source_video: Annotated[Path | None, typer.Option("--source-video", help="원본 영상")] = None,
    box: Annotated[
        bool | None, typer.Option("--box/--no-box", help="자막 뒤 박스 켜기/끄기")
    ] = None,
    box_opacity: Annotated[
        int | None, typer.Option("--box-opacity", min=10, max=100, help="박스 불투명도 (%)")
    ] = None,
    resolution: Annotated[
        str, typer.Option("--resolution", help="영상 해상도: 1280x720 | 1920x1080")
    ] = DEFAULT_RESOLUTION,
) -> None:
    """편집한 ASS와 MR 오디오로 영상만 다시 렌더한다."""
    if output.suffix.lower() != ".mp4":
        typer.echo("영상 출력은 .mp4만 지원합니다.", err=True)
        raise typer.Exit(2)
    if output.resolve() in (ass.resolve(), audio.resolve()):
        typer.echo("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.", err=True)
        raise typer.Exit(2)
    from thebooth import subtitles, tools, video

    try:
        chosen_resolution = cast(Resolution, resolution)
        dimensions(chosen_resolution)
        if background is not None and source_video is not None:
            raise ValueError("배경 이미지와 원본 영상은 함께 지정할 수 없습니다.")
        if source_video is not None:
            if not source_video.is_file() or output.resolve() == source_video.resolve():
                raise ValueError("원본 영상 파일 또는 출력 경로를 확인해 주세요.")
            try:
                ffmpeg = tools.ffmpeg_path(paths.models_dir())
            except models.ModelNotInstalledError as exc:
                raise ValueError(tools.ffmpeg_install_message()) from exc
            if not validate_video(source_video, ffmpeg):
                raise ValueError(VIDEO_UNREADABLE)
        if background is not None:
            validate_background(background)
            if output.resolve() == background.resolve():
                raise ValueError("영상 출력 경로가 배경 이미지와 같습니다.")
        content = ass.read_text(encoding="utf-8-sig")
        has_box = subtitles.has_box_events(content)
        has_box_style = any(
            line.startswith("Style: ") and line[7:].split(",", 1)[0].strip() == "BOX"
            for line in content.splitlines()
        )
        if box_opacity is not None and (
            box is False
            or (
                box is None
                and not has_box
                and ((background is None and source_video is None) or has_box_style)
            )
        ):
            typer.echo("참고: 자막 박스가 꺼져 있어 --box-opacity는 적용되지 않습니다.", err=True)

        def warn_skipped(count: int) -> None:
            typer.echo(
                f"경고: 위치나 묶음을 확인할 수 없어 자막 {count}줄의 박스를 생략했습니다.",
                err=True,
            )

        def warn_overlapping(count: int) -> None:
            typer.echo(
                f"경고: 서로 다른 자막 박스 {count}쌍이 겹쳐 해당 부분이 더 진하게 보입니다.",
                err=True,
            )

        configured = subtitles.configure_edited_ass(
            content,
            chosen_resolution,
            box,
            box_opacity,
            has_background=background is not None or source_video is not None,
            on_skipped=warn_skipped,
            on_overlapping=warn_overlapping,
        )
    except (ValueError, OSError, UnicodeError) as e:
        message = tools.ffmpeg_install_message() if str(e) == VIDEO_FFMPEG_MISSING else str(e)
        typer.echo(message, err=True)
        raise typer.Exit(2) from e
    try:
        with tempfile.TemporaryDirectory(prefix="thebooth-video-") as work:
            source = ass
            if configured != content:
                source = Path(work) / "edited.ass"
                source.write_text(configured, encoding="utf-8", newline="\n")
            video.render_with_installed_tool(
                source,
                audio,
                output,
                paths.models_dir(),
                progress=ConsoleProgress(),
                background=background,
                **({"source_video": source_video} if source_video is not None else {}),
                resolution=chosen_resolution,
            )
    except (models.ModelNotInstalledError, ValueError, OSError) as e:
        typer.echo(f"실패: {e}", err=True)
        raise typer.Exit(1) from e
    typer.echo(f"영상 저장: {output}")


@app.command("serve")
def serve_command(
    port: Annotated[
        int, typer.Option("--port", min=0, max=65535, help="로컬 포트 (0이면 자동 선택)")
    ] = 0,
) -> None:
    """앱 전용 사이드카. 사람이 직접 쓸 일은 없습니다.

    THEBOOTH_TOKEN(32자 이상) 필수. THEBOOTH_ALLOWED_ORIGINS는 쉼표로 구분합니다.
    """
    from thebooth import server

    try:
        server.serve(port)
    except (ValueError, OSError) as exc:
        typer.echo(str(exc), err=True)
        raise typer.Exit(2) from exc
