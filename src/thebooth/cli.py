"""thebooth CLI."""

from pathlib import Path
from typing import Annotated, Literal

import typer

from thebooth import keys, models, paths, pipeline
from thebooth.audio import MAX_SEMITONES
from thebooth.stems import MrMethod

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

    last_pct = -1

    def on_file(file: models.ModelFile) -> None:
        nonlocal last_pct
        last_pct = -1
        typer.echo(f"받는 중: {file.name} ({_mb(file.size)})")

    def on_progress(done: int, total: int) -> None:
        nonlocal last_pct
        pct = done * 100 // total if total else 100
        if pct != last_pct:
            last_pct = pct
            typer.echo(f"\r  {pct:3d}% {_mb(done)}/{_mb(total)}", nl=pct == 100)

    try:
        folder = models.pull(spec, root, on_file=on_file, on_progress=on_progress)
    except (models.DownloadError, OSError) as e:
        typer.echo(f"\n다운로드 실패: {e}", err=True)
        raise typer.Exit(1) from e
    typer.echo(f"{spec.id}: 설치 완료 ({folder})")


@app.command()
def make(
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
) -> None:
    """보컬을 빼고 키를 바꿔 MP3(320kbps)로 저장한다."""
    if output.suffix.lower() != ".mp3" or (vocals is not None and vocals.suffix.lower() != ".mp3"):
        typer.echo("출력은 .mp3만 지원합니다.", err=True)
        raise typer.Exit(2)
    if video is not None and video.suffix.lower() != ".mp4":
        typer.echo("영상 출력은 .mp4만 지원합니다.", err=True)
        raise typer.Exit(2)
    if video is not None and lyrics is None:
        typer.echo("--video에는 --lyrics 가사 파일이 필요합니다.", err=True)
        raise typer.Exit(2)
    if not lyrics_lang.strip():
        typer.echo("--lyrics-lang은 비워 둘 수 없습니다.", err=True)
        raise typer.Exit(2)
    if video is not None or lyrics_lang != "ja":
        try:
            lyrics_lang = pipeline.validate_lyrics_language(lyrics_lang)
        except ValueError as e:
            typer.echo(str(e), err=True)
            raise typer.Exit(2) from e
    if video is None and (lyrics is not None or lyrics_extra is not None):
        typer.echo("참고: --video가 없어 --lyrics·--lyrics-extra는 적용되지 않습니다.", err=True)
    if mr_method not in ("subtract", "stems"):
        typer.echo(f"--mr-method는 subtract 또는 stems: {mr_method}", err=True)
        raise typer.Exit(2)
    method: MrMethod = "subtract" if mr_method == "subtract" else "stems"
    if pitch not in ("fcpe", "rmvpe"):
        typer.echo(f"--pitch는 fcpe 또는 rmvpe: {pitch}", err=True)
        raise typer.Exit(2)
    pitch_name: Literal["fcpe", "rmvpe"] = "fcpe" if pitch == "fcpe" else "rmvpe"
    if gender not in (None, "m2f", "f2m"):
        typer.echo(f"--gender는 m2f 또는 f2m: {gender}", err=True)
        raise typer.Exit(2)
    gender_switch: keys.GenderSwitch | None = (
        None if gender is None else ("m2f" if gender == "m2f" else "f2m")
    )
    try:
        # 몇 분짜리 분리를 돌린 뒤가 아니라 지금 범위를 확인한다
        semitones = keys.total_semitones(gender_switch, key)
    except ValueError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    if not guide and (pitch != "fcpe" or guide_level != pipeline.GUIDE_LEVEL_DEFAULT_DB):
        typer.echo("참고: --guide가 없어 --pitch·--guide-level은 적용되지 않습니다.", err=True)
    try:
        spec = models.get_spec(model)
    except KeyError as e:
        typer.echo(str(e.args[0]), err=True)
        raise typer.Exit(2) from e
    if spec.purpose != "vocal-separation":
        typer.echo(f"--model은 보컬 분리 모델이어야 합니다: {model} ({spec.purpose})", err=True)
        raise typer.Exit(2)

    try:
        result = pipeline.make(
            input_path,
            output,
            semitones,
            models_root=paths.models_dir(),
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
        )
    except pipeline.PathConflictError as e:
        typer.echo(str(e), err=True)
        raise typer.Exit(2) from e
    except (pipeline.ModelNotInstalledError, ValueError, OSError) as e:
        # 디코딩 불가 입력·모델 형식 오류·쓰기 실패 — traceback 대신 한 줄로
        typer.echo(f"실패: {e}", err=True)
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
) -> None:
    """편집한 ASS와 MR 오디오로 영상만 다시 렌더한다."""
    if output.suffix.lower() != ".mp4":
        typer.echo("영상 출력은 .mp4만 지원합니다.", err=True)
        raise typer.Exit(2)
    if output.resolve() in (ass.resolve(), audio.resolve()):
        typer.echo("영상 출력 경로가 ASS 또는 오디오 입력과 같습니다.", err=True)
        raise typer.Exit(2)
    from thebooth import video

    try:
        video.render_with_installed_tool(ass, audio, output, paths.models_dir())
    except (models.ModelNotInstalledError, ValueError, OSError) as e:
        typer.echo(f"실패: {e}", err=True)
        raise typer.Exit(1) from e
    typer.echo(f"영상 저장: {output}")
