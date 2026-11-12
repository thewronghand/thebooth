"""thebooth CLI."""

from pathlib import Path
from typing import Annotated

import typer

from thebooth import models, paths, pipeline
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
        mark = "설치됨" if models.is_installed(spec, root) else "미설치"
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
) -> None:
    """보컬을 빼고 키를 바꿔 MP3(320kbps)로 저장한다."""
    if output.suffix.lower() != ".mp3" or (vocals is not None and vocals.suffix.lower() != ".mp3"):
        typer.echo("출력은 .mp3만 지원합니다.", err=True)
        raise typer.Exit(2)
    if mr_method not in ("subtract", "stems"):
        typer.echo(f"--mr-method는 subtract 또는 stems: {mr_method}", err=True)
        raise typer.Exit(2)
    method: MrMethod = "subtract" if mr_method == "subtract" else "stems"
    try:
        models.get_spec(model)
    except KeyError as e:
        typer.echo(str(e.args[0]), err=True)
        raise typer.Exit(2) from e

    try:
        result = pipeline.make(
            input_path,
            output,
            key,
            models_root=paths.models_dir(),
            cache_root=paths.cache_dir(),
            vocals_output=vocals,
            mr_method=method,
            model_id=model,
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
    typer.echo(f"{source} → MR 저장: {result.output} (키 {key:+d})")
    if result.vocals_output:
        typer.echo(f"보컬 저장: {result.vocals_output}")
