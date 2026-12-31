"""thebooth CLI."""

import sys
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import Annotated, Literal, cast

import typer

from thebooth import cli_options as options
from thebooth import gpu_failure, keys, make_options, models, paths, pipeline, tools
from thebooth.make_check import PathConflictError
from thebooth.make_options import MakeOptions, SoundOptions, VideoOptions
from thebooth.progress import ConsoleProgress
from thebooth.stems import MrMethod
from thebooth.subtitle_look import SubtitleExtras
from thebooth.video_options import (
    DEFAULT_RESOLUTION,
    VIDEO_FFMPEG_MISSING,
    VIDEO_UNREADABLE,
    Backdrop,
    Background,
    Resolution,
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


def _check_make_options(
    ctx: typer.Context, chosen: MakeOptions, title: str | None, artist: str | None
) -> None:
    """함께 쓸 수 없는 옵션은 막고, 적용되지 않는 옵션은 알려 준다."""
    video, extras, sound = chosen.video, chosen.video.extras, chosen.sound
    if (
        video.output is not None
        and video.background is not None
        and video.video_background in ("source", "solid")
    ):
        typer.echo("배경 이미지와 원본 영상 또는 단색 배경은 함께 지정할 수 없습니다.", err=True)
        raise typer.Exit(2)
    if video.output is not None and video.video_background == "image" and video.background is None:
        typer.echo("--video-background image에는 --background가 필요합니다.", err=True)
        raise typer.Exit(2)
    if video.output is None and (video.lyrics is not None or video.lyrics_extra is not None):
        typer.echo("참고: --video가 없어 --lyrics·--lyrics-extra는 적용되지 않습니다.", err=True)
    if video.output is None and any(
        getattr(ctx.get_parameter_source(name), "name", None) == "COMMANDLINE"
        for name in ("background", "box", "box_opacity", "resolution")
    ):
        typer.echo(
            "참고: --video가 없어 "
            "--background·--box·--box-opacity·--resolution은 적용되지 않습니다.",
            err=True,
        )
    if video.output is None and video.video_background is not None:
        typer.echo("참고: --video가 없어 --video-background는 적용되지 않습니다.", err=True)
    if video.output is None and (extras != SubtitleExtras() or artist or title):
        typer.echo("참고: --video가 없어 자막 추가 옵션은 적용되지 않습니다.", err=True)
    if (
        video.output is not None
        and extras.title_card is None
        and (artist is not None or title is not None)
    ):
        typer.echo("참고: --title-card가 없어 --artist·--title은 적용되지 않습니다.", err=True)
    if artist is not None and len(artist.strip()) > 200:
        typer.echo("가수 이름은 200자 이하여야 합니다.", err=True)
        raise typer.Exit(2)
    if not sound.guide and (
        sound.pitch_extractor != "fcpe"
        or sound.guide_level_db != make_options.GUIDE_LEVEL_DEFAULT_DB
    ):
        typer.echo("참고: --guide가 없어 --pitch·--guide-level은 적용되지 않습니다.", err=True)


def _run_make(
    input_path: Path,
    output: Path,
    key: int,
    gender: keys.GenderSwitch | None,
    chosen: MakeOptions,
) -> pipeline.MakeResult:
    root = paths.models_dir()
    try:
        dimensions(chosen.video.resolution)
        semitones = keys.total_semitones(gender, key)
        prepared = pipeline.validate_make(input_path, output, semitones, chosen, models_root=root)
    except KeyError as e:
        typer.echo(str(e.args[0]), err=True)
        raise typer.Exit(2) from e
    except ValueError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    except (models.ModelNotInstalledError, OSError) as e:
        typer.echo(f"실패: {e}", err=True)
        raise typer.Exit(1) from e
    try:
        return pipeline.make(
            input_path,
            output,
            semitones,
            chosen,
            models_root=root,
            cache_root=paths.cache_dir(),
            progress=ConsoleProgress(),
            prepared=prepared,
        )
    except PathConflictError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    except (models.ModelNotInstalledError, ValueError, OSError) as e:
        # 디코딩 불가 입력·모델 형식 오류·쓰기 실패 — traceback 대신 한 줄로
        message = tools.ffmpeg_install_message() if str(e) == VIDEO_FFMPEG_MISSING else str(e)
        typer.echo(f"실패: {message}", err=True)
        from thebooth.alignment_report import AlignmentFailed

        if isinstance(e, AlignmentFailed) and e.report.log_path:
            typer.echo(f"정렬 기록: {e.report.log_path}", err=True)
        raise typer.Exit(1) from e
    except Exception as e:
        if not gpu_failure.is_gpu_error(e):
            raise
        typer.echo(gpu_failure.MESSAGE, err=True)
        raise typer.Exit(1) from None


def _report_make(result: pipeline.MakeResult, sound: SoundOptions, key: str) -> None:
    source = (
        "캐시 재사용"
        if result.cache_hit
        else f"분리 완료 (모델: {sound.model_id}, 장치: {result.device})"
    )
    typer.echo(f"{source} → MR 저장: {result.output} ({key})")
    if result.guide:
        note_source = "캐시 재사용" if result.note_cache_hit else "추출 완료"
        typer.echo(
            f"멜로디 가이드: {sound.pitch_extractor}, 음표 {result.note_count}개 ({note_source})"
        )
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


@app.command()
def make(
    ctx: typer.Context,
    input_path: options.SongInput,
    output: options.MrOutput,
    key: options.Key = 0,
    vocals: options.VocalsOutput = None,
    mr_method: options.MrMethodName = "stems",
    model: options.ModelId = make_options.DEFAULT_MODEL_ID,
    guide: options.Guide = False,
    guide_level: options.GuideLevel = make_options.GUIDE_LEVEL_DEFAULT_DB,
    pitch: options.PitchName = "fcpe",
    gender: options.Gender = None,
    lyrics: options.LyricsFile = None,
    lyrics_extra: options.LyricsExtraFile = None,
    lyrics_lang: options.LyricsLanguage = "ja",
    video: options.VideoOutput = None,
    background: options.BackgroundImage = None,
    video_background: options.VideoBackground = None,
    box: options.Box = None,
    box_opacity: options.BoxOpacity = 60,
    resolution: options.ResolutionName = DEFAULT_RESOLUTION,
    title: options.Title = None,
    artist: options.Artist = None,
    ruby: options.Ruby = False,
    title_card: options.TitleCard = None,
    countdown: options.Countdown = None,
) -> None:
    """보컬을 빼고 키를 바꿔 MP3(320kbps)로 저장한다."""
    extras = SubtitleExtras()
    if ruby or title_card is not None or countdown is not None:
        extras = SubtitleExtras(
            ruby=ruby,
            title=title.strip() if title and title.strip() else input_path.stem,
            artist=artist.strip() if artist and artist.strip() else None,
            title_card=title_card,
            countdown=countdown,
        )
    chosen = MakeOptions(
        vocals_output=vocals,
        sound=SoundOptions(
            mr_method=cast(MrMethod, mr_method),
            model_id=model,
            guide=guide,
            guide_level_db=guide_level,
            pitch_extractor=cast(Literal["fcpe", "rmvpe"], pitch),
        ),
        video=VideoOptions(
            output=video,
            lyrics=lyrics,
            lyrics_extra=lyrics_extra,
            lyrics_lang=lyrics_lang,
            background=background,
            video_background=cast(Background | None, video_background),
            resolution=cast(Resolution, resolution),
            box=box,
            box_opacity=box_opacity,
            extras=extras,
        ),
    )
    _check_make_options(ctx, chosen, title, artist)
    if video is None:
        # 영상을 만들지 않으면 적용되지 않는 값은 검사하지 않는다
        ignored = replace(chosen.video, resolution=DEFAULT_RESOLUTION, video_background=None)
        chosen = replace(chosen, video=ignored)
    gender_switch = cast(keys.GenderSwitch | None, gender)
    result = _run_make(input_path, output, key, gender_switch, chosen)
    _report_make(result, chosen.sound, keys.describe(gender_switch, key))


def _check_backdrop(output: Path, backdrop: Backdrop) -> None:
    dimensions(backdrop.resolution)
    background, source_video = backdrop.image, backdrop.source_video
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


def _edited_subtitles(
    content: str, backdrop: Backdrop, box: bool | None, box_opacity: int | None
) -> str:
    """편집한 ASS에 해상도와 박스 설정을 맞춘다."""
    from thebooth import subtitles

    has_background = backdrop.image is not None or backdrop.source_video is not None
    has_box = subtitles.has_box_events(content)
    has_box_style = any(
        line.startswith("Style: ") and line[7:].split(",", 1)[0].strip() == "BOX"
        for line in content.splitlines()
    )
    if box_opacity is not None and (
        box is False or (box is None and not has_box and (not has_background or has_box_style))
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

    return subtitles.configure_edited_ass(
        content,
        backdrop.resolution,
        box,
        box_opacity,
        has_background=has_background,
        on_skipped=warn_skipped,
        on_overlapping=warn_overlapping,
    )


@app.command("video")
def render_video(
    ass: options.AssInput,
    audio: options.AudioInput,
    output: options.RenderOutput,
    background: options.BackgroundImage = None,
    source_video: options.SourceVideo = None,
    box: options.Box = None,
    box_opacity: options.EditedBoxOpacity = None,
    resolution: options.ResolutionName = DEFAULT_RESOLUTION,
) -> None:
    """편집한 ASS와 MR 오디오로 영상만 다시 렌더한다."""
    if output.suffix.lower() != ".mp4":
        typer.echo("영상 출력은 .mp4만 지원합니다.", err=True)
        raise typer.Exit(2)
    if output.resolve() in (ass.resolve(), audio.resolve()):
        typer.echo("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.", err=True)
        raise typer.Exit(2)
    from thebooth import video

    backdrop = Backdrop(cast(Resolution, resolution), background, source_video)
    try:
        _check_backdrop(output, backdrop)
        content = ass.read_text(encoding="utf-8-sig")
        configured = _edited_subtitles(content, backdrop, box, box_opacity)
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
                backdrop,
                progress=ConsoleProgress(),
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
