import hashlib
import io
import os
import subprocess
import zipfile
from pathlib import Path

import pytest
from typer.testing import CliRunner

from tests.conftest import FileServer
from thebooth import cli, models, paths, tools


def _zip(entries: dict[str, bytes]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def _spec(server: FileServer, body: bytes, extracted_sha: str) -> models.ModelSpec:
    server.files["ffmpeg.zip"] = body
    file = models.ModelFile(
        "ffmpeg.zip",
        server.url("ffmpeg.zip"),
        len(body),
        hashlib.sha256(body).hexdigest(),
        models.ExtractedFile("ffmpeg", extracted_sha),
    )
    return models.ModelSpec("ffmpeg-test", "ffmpeg", "tool", "test", "GPL", (file,))


def test_manifest_pinned() -> None:
    whisper = models.get_spec("whisper-large-v3")
    assert whisper.arch == "whisper" and whisper.purpose == "lyrics-alignment"
    assert whisper.files[0].size == 3087371615
    assert (
        whisper.files[0].sha256
        == "e5b1a55b89c1367dacf97e3e19bfd829a01529dbfdeefa8caeb59b3f1b81dadb"
    )
    ffmpeg = models.get_spec("ffmpeg-macos-arm64")
    assert ffmpeg.platform == "darwin-arm64"
    assert ffmpeg.files[0].size == 28395699
    assert (
        ffmpeg.files[0].sha256 == "c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924"
    )
    assert ffmpeg.files[0].extract == models.ExtractedFile(
        "ffmpeg", "2e11c6f90993cdb79fff84d3f90044d28316b310e75b3e030cfc9a54f2c9d384"
    )
    windows = models.get_spec("ffmpeg-windows-x64")
    assert windows.platform == "win32-x86_64"
    assert windows.files[0].size == 114768076
    assert (
        windows.files[0].sha256
        == "60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba"
    )
    assert windows.files[0].extract == models.ExtractedFile(
        "ffmpeg.exe", "3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec"
    )


def test_zip_download_extract_and_install(file_server: FileServer, tmp_path: Path) -> None:
    data = b"executable content"
    spec = _spec(file_server, _zip({"ffmpeg": data}), hashlib.sha256(data).hexdigest())
    folder = models.pull(spec, tmp_path)
    assert (folder / "ffmpeg").read_bytes() == data
    assert os.access(folder / "ffmpeg", os.X_OK)
    assert models.is_installed(spec, tmp_path)
    (folder / "ffmpeg").unlink()
    assert not models.is_installed(spec, tmp_path)
    models.pull(spec, tmp_path)
    assert models.is_installed(spec, tmp_path)
    assert len(file_server.range_headers) == 1
    assert not list(folder.glob("*.tmp"))


def test_windows_ffmpeg_nested_zip_extract(file_server: FileServer, tmp_path: Path) -> None:
    data = b"windows executable"
    body = _zip({"ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe": data})
    file_server.files["ffmpeg.zip"] = body
    file = models.ModelFile(
        "ffmpeg.zip",
        file_server.url("ffmpeg.zip"),
        len(body),
        hashlib.sha256(body).hexdigest(),
        models.ExtractedFile("ffmpeg.exe", hashlib.sha256(data).hexdigest()),
    )
    spec = models.ModelSpec("ffmpeg-windows-x64", "ffmpeg", "tool", "test", "GPL", (file,))
    folder = models.pull(spec, tmp_path)
    assert (folder / "ffmpeg.exe").read_bytes() == data
    assert models.is_installed(spec, tmp_path)


@pytest.mark.parametrize(
    "bad_path", ["../escape", "/absolute", "../ffmpeg", "C:\\escape", "..\\escape"]
)
def test_zip_rejects_unsafe_paths(file_server: FileServer, tmp_path: Path, bad_path: str) -> None:
    data = b"binary"
    spec = _spec(
        file_server, _zip({"ffmpeg": data, bad_path: b"bad"}), hashlib.sha256(data).hexdigest()
    )
    with pytest.raises(models.DownloadError, match="안전하지 않은 경로"):
        models.pull(spec, tmp_path)
    assert not (tmp_path / spec.id / "ffmpeg").exists()
    assert not (tmp_path / "escape").exists()


def test_zip_rejects_extracted_sha_mismatch(file_server: FileServer, tmp_path: Path) -> None:
    spec = _spec(file_server, _zip({"ffmpeg": b"bad binary"}), "0" * 64)
    with pytest.raises(models.DownloadError, match="sha256"):
        models.pull(spec, tmp_path)
    assert not models.is_installed(spec, tmp_path)
    assert not list((tmp_path / spec.id).glob("*.tmp"))


def test_zip_rechecks_existing_archive_before_extraction(
    file_server: FileServer, tmp_path: Path
) -> None:
    body = _zip({"ffmpeg": b"binary"})
    spec = _spec(file_server, body, hashlib.sha256(b"binary").hexdigest())
    folder = tmp_path / spec.id
    folder.mkdir()
    (folder / "ffmpeg.zip").write_bytes(b"x" * len(body))
    with pytest.raises(models.DownloadError, match="zip sha256"):
        models.pull(spec, tmp_path)
    assert not (folder / "ffmpeg").exists()


def test_ffmpeg_env_priority(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    path = tmp_path / "explicit ffmpeg"
    path.write_bytes(b"stub")
    monkeypatch.setenv("THEBOOTH_FFMPEG", str(path))
    monkeypatch.setattr(models, "load_manifest", lambda: [])
    assert tools.ffmpeg_path(tmp_path) == path.resolve()


def test_ffmpeg_missing_instructions(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.delenv("THEBOOTH_FFMPEG", raising=False)
    monkeypatch.setattr(models, "current_platform", lambda: "darwin-arm64")
    with pytest.raises(models.ModelNotInstalledError, match="models pull ffmpeg-macos-arm64"):
        tools.ffmpeg_path(tmp_path)
    monkeypatch.setattr(models, "current_platform", lambda: "win32-x86_64")
    with pytest.raises(models.ModelNotInstalledError, match="models pull ffmpeg-windows-x64"):
        tools.ffmpeg_path(tmp_path)
    monkeypatch.setattr(models, "current_platform", lambda: "fake-unknown")
    with pytest.raises(models.ModelNotInstalledError, match="THEBOOTH_FFMPEG"):
        tools.ffmpeg_path(tmp_path)


def test_platform_display_and_pull_rejection(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(models, "current_platform", lambda: "win32-x86_64")
    monkeypatch.setattr(paths, "models_dir", lambda: tmp_path)
    output = CliRunner().invoke(cli.app, ["models", "list"]).output
    row = next(line for line in output.splitlines() if "ffmpeg-macos-arm64" in line)
    assert "이 플랫폼 미지원" in row
    result = CliRunner().invoke(cli.app, ["models", "pull", "ffmpeg-macos-arm64"])
    assert result.exit_code == 1 and "이 플랫폼 미지원" in result.output


def test_ass_filter_check(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    def run(args: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        assert kwargs["encoding"] == "utf-8" and kwargs["errors"] == "replace"
        return subprocess.CompletedProcess(args, 0, " ... ass V->V Render ASS\n", "")

    monkeypatch.setattr(subprocess, "run", run)
    tools.check_ass(tmp_path / "ffmpeg")

    def no_ass(args: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(args, 0, " ... scale V->V Scale\n", "")

    monkeypatch.setattr(subprocess, "run", no_ass)
    with pytest.raises(ValueError, match="ass 필터.*libass"):
        tools.check_ass(tmp_path / "ffmpeg")


@pytest.mark.parametrize("quote", ["'", '"'])
def test_ffmpeg_env_strips_quotes_and_spaces(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, quote: str
) -> None:
    path = tmp_path / "space directory" / "ffmpeg"
    path.parent.mkdir()
    path.write_bytes(b"stub")
    monkeypatch.setenv("THEBOOTH_FFMPEG", f"  {quote}{path}{quote}  ")
    assert tools.ffmpeg_path(tmp_path) == path.resolve()


def test_ffmpeg_filter_timeout(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    def run(args: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        assert kwargs["timeout"] == 30
        raise subprocess.TimeoutExpired(args, 30)

    monkeypatch.setattr(subprocess, "run", run)
    with pytest.raises(ValueError, match="30초"):
        tools.check_ass(tmp_path / "ffmpeg")
