import hashlib
import json
import sys
from importlib import resources
from pathlib import Path

import pytest

from tests.conftest import FileServer, link_directory
from thebooth import models

PAYLOAD = bytes(range(256)) * 4096  # 1MiB, 청크 경계를 넘는 크기


def _file(server: FileServer, name: str, data: bytes, sha: str | None = None) -> models.ModelFile:
    server.files[name] = data
    return models.ModelFile(
        name=name,
        url=server.url(name),
        size=len(data),
        sha256=sha or hashlib.sha256(data).hexdigest(),
    )


def test_manifest_htdemucs_pinned() -> None:
    spec = models.get_spec("htdemucs")
    rev = "cbc8a9b1a87023b7fd74e7b3412e6321c0eab003"
    assert {f.name for f in spec.files} == {"htdemucs.yaml", "955717e8.safetensors"}
    assert all(f"/resolve/{rev}/" in f.url for f in spec.files)
    weights = next(f for f in spec.files if f.name.endswith(".safetensors"))
    assert weights.size == 84025440
    assert weights.sha256 == "d9fa14133cfcc034a6758923bb3a8ca9f8dfd0b582134643bbf83f72c17576dd"
    assert spec.license


def test_manifest_rmvpe_pinned() -> None:
    spec = models.get_spec("rmvpe")
    source = "https://huggingface.co/lj1995/VoiceConversionWebUI"
    revision = "e6d0c1a17da07c33557852f9dfa2bd44cc75737d"
    assert spec.arch == "rmvpe"
    assert spec.purpose == "pitch-extraction"
    (file,) = spec.files
    assert file.name == "rmvpe.pt"
    assert file.url == f"{source}/resolve/{revision}/rmvpe.pt"
    assert file.size == 181184272
    assert file.sha256 == "6d62215f4306e3ca278246188607209f09af3dc77ed4232efdd069798c4ec193"
    assert spec.license == "MIT (RVC-Project — huggingface.co/lj1995/VoiceConversionWebUI)"
    manifest = json.loads(
        resources.files("thebooth").joinpath("manifest.json").read_text(encoding="utf-8")
    )
    raw = next(item for item in manifest["models"] if item["id"] == "rmvpe")
    assert raw["source"] == source and raw["revision"] == revision


@pytest.mark.parametrize(
    ("model_id", "revision", "ckpt", "size", "sha", "stems"),
    [
        (
            "melband-roformer",
            "ac9b0614ab3cd7f77219e18ba494dfd93956c348",
            "MelBandRoformer.ckpt",
            913106900,
            "87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e",
            ["vocals"],
        ),
        (
            "melband-roformer-karaoke",
            "93a5634182cd8a291e0c4177505d5761c7e6dfe6",
            "mel_band_roformer_karaoke_becruily.ckpt",
            1719139254,
            "d3aa262ac01df870b9fc033e9c7b6cad33fe04fc9c148b6c40841326a515a0e0",
            ["vocals", "instrumental"],
        ),
    ],
)
def test_manifest_roformer_pinned(
    model_id: str, revision: str, ckpt: str, size: int, sha: str, stems: list[str]
) -> None:
    spec = models.get_spec(model_id)
    assert spec.arch == "mel-band-roformer"
    (file,) = spec.files
    assert (file.name, file.size, file.sha256) == (ckpt, size, sha)
    assert f"/resolve/{revision}/" in file.url
    assert spec.config is not None
    assert spec.config["stems"] == stems
    assert spec.config["model"]["num_stems"] == len(stems)
    assert spec.config["num_overlap"] >= 2  # 1이면 구간이 겹치지 않아 경계마다 불연속이 생긴다
    # 모델 출력은 hop 배수 길이 — 나누어떨어져야 구간 길이와 같다
    assert spec.config["chunk_size"] % spec.config["model"]["stft_hop_length"] == 0
    assert spec.license


def test_get_spec_unknown() -> None:
    with pytest.raises(KeyError):
        models.get_spec("nope")


def test_download_full(file_server: FileServer, tmp_path: Path) -> None:
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    seen: list[tuple[int, int]] = []
    models.download_file(file, dest, on_progress=lambda d, t: seen.append((d, t)))
    assert dest.read_bytes() == PAYLOAD
    assert not (tmp_path / "w.bin.part").exists()
    assert seen[-1] == (len(PAYLOAD), len(PAYLOAD))
    assert file_server.range_headers == [None]


def test_download_hash_mismatch_leaves_nothing(file_server: FileServer, tmp_path: Path) -> None:
    file = _file(file_server, "w.bin", PAYLOAD, sha="0" * 64)
    dest = tmp_path / "w.bin"
    with pytest.raises(models.DownloadError, match="sha256"):
        models.download_file(file, dest)
    assert not dest.exists()
    assert not (tmp_path / "w.bin.part").exists()


def test_download_resumes_with_range(file_server: FileServer, tmp_path: Path) -> None:
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    offset = 300_000
    (tmp_path / "w.bin.part").write_bytes(PAYLOAD[:offset])
    seen: list[int] = []
    models.download_file(file, dest, on_progress=lambda d, t: seen.append(d))
    assert file_server.range_headers == [f"bytes={offset}-"]
    assert seen[0] == offset  # 이어받기는 진행률이 0이 아니라 받은 곳부터 시작
    assert dest.read_bytes() == PAYLOAD


def test_download_restarts_when_server_ignores_range(
    file_server: FileServer, tmp_path: Path
) -> None:
    file_server.honor_range = False
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    (tmp_path / "w.bin.part").write_bytes(PAYLOAD[:300_000])
    models.download_file(file, dest)
    assert dest.read_bytes() == PAYLOAD  # 앞부분이 두 번 붙지 않아야 한다


def test_download_discards_oversized_part(file_server: FileServer, tmp_path: Path) -> None:
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    (tmp_path / "w.bin.part").write_bytes(PAYLOAD + b"junk")
    models.download_file(file, dest)
    assert file_server.range_headers == [None]
    assert dest.read_bytes() == PAYLOAD


def test_download_truncated_keeps_part_and_resumes(file_server: FileServer, tmp_path: Path) -> None:
    file_server.truncate_at = 300_000
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    with pytest.raises(models.DownloadError, match="이어받"):
        models.download_file(file, dest)
    assert not dest.exists()
    assert (tmp_path / "w.bin.part").stat().st_size == 300_000  # 받은 만큼 남아 있어야 한다
    models.download_file(file, dest)
    assert file_server.range_headers == [None, "bytes=300000-"]
    assert dest.read_bytes() == PAYLOAD


def test_download_wrong_content_range_restarts(file_server: FileServer, tmp_path: Path) -> None:
    file_server.wrong_range_start = True
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    (tmp_path / "w.bin.part").write_bytes(PAYLOAD[:300_000])
    models.download_file(file, dest)
    assert file_server.range_headers == ["bytes=300000-", None]
    assert dest.read_bytes() == PAYLOAD


def test_download_corrupt_part_fails_then_recovers(file_server: FileServer, tmp_path: Path) -> None:
    file = _file(file_server, "w.bin", PAYLOAD)
    dest = tmp_path / "w.bin"
    (tmp_path / "w.bin.part").write_bytes(b"\xff" * 1000)  # 내용이 틀린 조각
    with pytest.raises(models.DownloadError):
        models.download_file(file, dest)
    models.download_file(file, dest)  # 조각이 지워졌으니 재시도는 처음부터 받아 성공
    assert dest.read_bytes() == PAYLOAD


def test_pull_skips_installed_and_reports(file_server: FileServer, tmp_path: Path) -> None:
    a = _file(file_server, "a.yaml", b"models: ['x']\n")
    b = _file(file_server, "x.safetensors", PAYLOAD)
    spec = models.ModelSpec(
        id="m", arch="htdemucs", purpose="p", description="d", license="MIT", files=(a, b)
    )
    assert not models.is_installed(spec, tmp_path)
    folder = models.pull(spec, tmp_path)
    assert models.is_installed(spec, tmp_path)
    assert (folder / "x.safetensors").read_bytes() == PAYLOAD

    pulled: list[str] = []
    models.pull(spec, tmp_path, on_file=lambda f: pulled.append(f.name))
    assert pulled == []
    assert len(file_server.range_headers) == 2


def _local_spec(model_id: str = "m", *, extract: str | None = None) -> models.ModelSpec:
    files = (
        models.ModelFile("w.bin", "http://127.0.0.1/w.bin", 3, "0" * 64),
        models.ModelFile(
            "tool.zip",
            "http://127.0.0.1/tool.zip",
            3,
            "0" * 64,
            extract=models.ExtractedFile(extract, "0" * 64) if extract else None,
        ),
    )
    return models.ModelSpec(model_id, "test", "tool", "d", "MIT", files)


def test_manifest_license_short_name_and_https_page() -> None:
    for spec in models.load_manifest():
        if spec.license_url is not None:
            assert spec.license_url.startswith("https://")
            assert spec.license_name
    karaoke = models.get_spec("melband-roformer-karaoke")
    assert karaoke.license_name is None and karaoke.license_url is None
    assert models.get_spec("htdemucs").license_name == "MIT"


def test_delete_model_removes_only_manifest_files(tmp_path: Path) -> None:
    root = tmp_path / "models"
    folder = root / "m"
    folder.mkdir(parents=True)
    for name in ("w.bin", "tool.zip.part", "tool"):
        (folder / name).write_bytes(b"abc")
    (folder / "mine.txt").write_text("사용자 파일", encoding="utf-8")
    (root / "other").mkdir()
    (root / "other" / "w.bin").write_bytes(b"abc")

    deleted = models.delete_model(_local_spec(extract="tool"), root)

    assert sorted(path.name for path in deleted) == ["tool", "tool.zip.part", "w.bin"]
    assert sorted(path.name for path in folder.iterdir()) == ["mine.txt"]
    assert (root / "other" / "w.bin").exists()
    (folder / "mine.txt").unlink()
    (folder / "w.bin").write_bytes(b"abc")
    models.delete_model(_local_spec(), root)
    assert not folder.exists()  # 비워진 모델 폴더는 함께 지운다
    assert models.delete_model(_local_spec(), root) == []  # 설치되지 않은 모델


def test_delete_model_never_leaves_models_root(tmp_path: Path) -> None:
    root = tmp_path / "models"
    root.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "w.bin").write_bytes(b"keep")
    # 모델 폴더가 루트 밖을 가리키는 링크면 아무것도 지우지 않는다
    link_directory(root / "m", outside)
    with pytest.raises(ValueError):
        models.delete_model(_local_spec(), root)
    assert (outside / "w.bin").read_bytes() == b"keep"
    (root / "m").unlink()
    # 경로처럼 생긴 id·파일 이름은 하나도 지우지 않고 거부한다
    (root / "w.bin").write_bytes(b"keep")
    for bad in ("..", "../outside", "a/b", "a\\b"):
        with pytest.raises(ValueError):
            models.delete_model(_local_spec(bad), root)
    with pytest.raises(ValueError):
        models.delete_model(_local_spec(extract="../w.bin"), root)
    assert (root / "w.bin").read_bytes() == b"keep"
    assert (outside / "w.bin").read_bytes() == b"keep"


def test_delete_model_removes_file_link_but_keeps_target(tmp_path: Path) -> None:
    root = tmp_path / "models"
    (root / "m").mkdir(parents=True)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "w.bin").write_bytes(b"keep")
    try:
        (root / "m" / "w.bin").symlink_to(outside / "w.bin")
    except OSError as error:
        # Windows는 개발자 모드나 관리자 권한이 없으면 심볼릭 링크를 거부한다(WinError 1314).
        if sys.platform != "win32" or getattr(error, "winerror", None) != 1314:
            raise
        pytest.skip("이 환경에서 파일 심볼릭 링크를 만들 수 없습니다.")
    # 파일 자리의 링크는 링크만 지우고 대상은 남긴다
    models.delete_model(_local_spec(), root)
    assert (outside / "w.bin").read_bytes() == b"keep"
    assert not (root / "m").exists()
