"""개인 내용 없이 정렬 실행 기록을 남긴다."""

from __future__ import annotations

import re
import stat
import time
from contextlib import suppress
from datetime import datetime
from pathlib import Path

from thebooth import paths
from thebooth.alignment_report import AlignmentReport

MAX_AGE = 30 * 86400
MAX_FILES = 50


def write(
    report: AlignmentReport,
    *,
    source: str,
    language: str,
    model: str,
    device: str,
    original_seconds: float,
    trimmed_seconds: float,
) -> Path | None:
    try:
        folder = paths.align_log_dir()
        folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().astimezone()
        safe_source = source if re.fullmatch(r"(?:cli|[0-9]{8}-[0-9a-f]{6})", source) else "cli"
        safe_language = language if re.fullmatch(r"[a-z]{2,3}", language) else "unknown"
        safe_device = device if device in {"cpu", "cuda", "fake"} else "other"
        safe_model = model if re.fullmatch(r"[a-z0-9-]+", model) else "unknown"
        base = f"align-{stamp:%Y%m%d-%H%M%S}-{safe_source}"
        suffix = 1
        while True:
            path = folder / f"{base}{f'-{suffix}' if suffix > 1 else ''}.log"
            try:
                stream = path.open("x", encoding="utf-8")
                break
            except FileExistsError:
                suffix += 1
        with stream:
            stream.write(f"시각: {stamp.isoformat()}\n출처: {safe_source}\n언어: {safe_language}\n")
            stream.write(f"모델: {safe_model}\n기기: {safe_device}\n")
            stream.write(f"보컬 길이: {original_seconds:.3f}초 / 자른 뒤 {trimmed_seconds:.3f}초\n")
            stream.write(f"블록: {report.block_count} / 정렬 줄: {report.line_count}\n")
            outcome = {"success": "성공", "partial": "부분 성공", "failure": "실패"}.get(
                report.result, "알 수 없음"
            )
            stream.write(f"경고 건수: {report.warning_counts}\n결과: {outcome}\n")
            stream.write(report.message + "\n")
            for suggestion in report.suggestions:
                stream.write(suggestion + "\n")
            for restart in report.restarts:
                after = restart["after"]
                outcome = (
                    "정렬하지 못함"
                    if after is None
                    else f"뭉개진 줄 {restart['before']}개 → {after}개, "
                    + ("반영" if restart["accepted"] else "버림")
                )
                stream.write(
                    f"다시 정렬: {restart['line'] + 1}번째 줄({restart['start']:.3f}초)부터, "
                    f"{outcome}\n"
                )
            for group in report.groups:
                stream.write(f"실패 블록: {group['blocks']}, 기준 시각: {group['after']:.3f}초\n")
            for suspect in report.suspects:
                if suspect.get("reason") == "unstable":
                    stream.write(f"확인 권장: {suspect['block']}번, 길이 0 단어가 절반 이상\n")
                elif suspect.get("reason") == "stretched":
                    stream.write(
                        f"확인 권장: {suspect['block']}번, 늘어진 음절 끝을 "
                        f"{suspect['trimmed']:.3f}초 줄임\n"
                    )
                elif suspect.get("reason") == "quiet":
                    stream.write(
                        f"확인 권장: {suspect['block']}번, 보컬이 있는 구간 "
                        f"{suspect['voiced'] * 100:.0f}%\n"
                    )
                else:
                    stream.write(
                        f"확인 권장: {suspect['block']}번, 무음: "
                        f"{suspect['silence_start']:.3f}~{suspect['silence_end']:.3f}초\n"
                    )
            stream.write("블록 | 시작(초) | 끝(초) | 상태\n")
            for block in report.blocks:
                state = {"success": "성공", "failed": "실패", "suspect": "확인 권장"}.get(
                    block["status"], "알 수 없음"
                )
                stream.write(
                    f"{block['number']} | {block['start']:.3f} | {block['end']:.3f} | {state}\n"
                )
        with suppress(OSError):
            _prune(folder)
        return path
    except (OSError, ValueError):
        return None


def _prune(folder: Path) -> None:
    now = time.time()
    files: list[tuple[float, Path]] = []
    for path in folder.glob("align-*.log"):
        try:
            if path.is_symlink():
                continue
            info = path.stat()
            if not stat.S_ISREG(info.st_mode):
                continue
            modified = info.st_mtime
            if modified < now - MAX_AGE:
                path.unlink(missing_ok=True)
            else:
                files.append((modified, path))
        except OSError:
            continue
    for _, path in sorted(files, key=lambda item: item[0], reverse=True)[MAX_FILES:]:
        with suppress(OSError):
            path.unlink(missing_ok=True)
