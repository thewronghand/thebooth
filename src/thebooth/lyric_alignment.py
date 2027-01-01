"""가사 강제 정렬: 정렬기 실행, 어긋난 곳부터 다시 정렬, 판정과 기록."""

from __future__ import annotations

import hashlib
import json
import warnings
from collections.abc import Callable
from dataclasses import dataclass, replace
from pathlib import Path
from typing import TYPE_CHECKING

from thebooth import audio, gpu_failure, models
from thebooth.make_options import AlignerFactory
from thebooth.model_memory import release_after
from thebooth.progress import Progress

if TYPE_CHECKING:
    from thebooth.align import Aligner, Alignment, Mono16
    from thebooth.alignment_report import AlignmentReport, Restart
    from thebooth.lyrics import LyricUnit

MAX_RESTARTS = 3
RESTART_LEAD = 0.5  # 다시 정렬할 때 줄 시작보다 앞에 남기는 소리(초)


@dataclass(frozen=True)
class LyricLines:
    """정렬할 가사. `units`는 `lines`를 화면에 보이는 블록으로 묶은 것이다."""

    lines: list[str]
    units: list[LyricUnit]
    language: str


def alignment_key(
    input_sha: str, model_key: str, lines: list[str], language: str
) -> dict[str, str | int]:
    from thebooth import align

    return {
        "input_sha": input_sha,
        "model_key": model_key,
        "lyrics_sha": hashlib.sha256(
            json.dumps(lines, ensure_ascii=False).encode("utf-8")
        ).hexdigest(),
        "language": language,
        "alignment_model_sha": models.get_spec(align.MODEL_ID).files[0].sha256,
        "version": align.ALIGNMENT_CACHE_VERSION,
    }


def _run_aligner(
    aligner: Aligner,
    mono: Mono16,
    lines: list[str],
    language: str,
    counts: dict[str, int],
    reporter: Progress,
) -> Alignment:
    """정렬기의 경고는 가사를 포함할 수 있어 콘솔에 내보내지 않고 종류별 건수만 센다."""
    from thebooth import align

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        # whisper가 그래픽카드에서 더 느린 계산으로 바꾼다는 알림이다. 결과는 같고 창마다 나온다.
        warnings.filterwarnings("ignore", message="Failed to launch Triton kernels")
        finished = True
        try:
            return aligner(mono, lines, language)
        except align.AlignmentResultInvalid:
            raise
        except Exception:
            finished = False
            raise
        finally:
            found = align.warning_counts([str(w.message) for w in caught])
            for key in counts:
                counts[key] += found[key]
            if caught and finished:
                failed = found["last"] + found["segments"] + found["empty"]
                reporter.message(
                    f"가사 정렬 경고 {len(caught)}건 "
                    f"(중단 {found['aborted']}, 실패 {failed}, 기타 {found['other']})"
                )


def _judge_alignment(
    raw: Alignment, units: list[LyricUnit], mono: Mono16, *, cli: bool
) -> tuple[Alignment, AlignmentReport]:
    from thebooth import alignment_report, alignment_tidy

    aligned, trims = alignment_tidy.tidy(raw, mono)
    report = alignment_report.analyze(aligned, units, mono, cli=cli)
    alignment_report.review_blocks(report, aligned, units, mono, trims)
    return aligned, report


def alignment_grade(report: AlignmentReport) -> tuple[int, int]:
    """클수록 나은 정렬. 판정이 같으면 실패한 줄이 적은 쪽이 낫다."""
    grades = ("failure", "rough", "partial", "success")
    result = "rough" if badly_aligned(report) and report.result == "partial" else report.result
    return grades.index(result), -len(report.failed_blocks)


def badly_aligned(report: AlignmentReport) -> bool:
    """정렬하지 못했거나 줄이 크게 어긋난 결과인지."""
    return report.result == "failure" or (
        report.result == "partial" and report.kind in {"many", "short"}
    )


def _restart_collapsed(
    raw: Alignment,
    aligned: Alignment,
    report: AlignmentReport,
    run: Callable[[Mono16, list[str]], Alignment],
    judge: Callable[[Alignment], tuple[Alignment, AlignmentReport]],
    mono: Mono16,
    lines: list[str],
    reporter: Progress,
) -> tuple[Alignment, AlignmentReport]:
    """줄이 뭉개지기 시작한 곳의 바로 앞 줄부터 끝까지 다시 정렬한다.

    stable-ts는 앞에서부터 차례로 맞추므로 한 번 밀리면 뒤 줄도 믿을 수 없다. 같은 소리와 가사도
    시작 위치를 옮기면 맞는 일이 많다. 판정이 나아졌거나, 판정이 같고 실패한 줄이나 뭉개진
    줄이 줄었을 때만 받아들인다. 아니면 더 뒤의 뭉개진 곳에서 다시 시도한다.
    """
    from thebooth import alignment_report

    restarts: list[Restart] = []
    while report.result != "success" and len(restarts) < MAX_RESTARTS:
        collapsed = alignment_report.collapsed_lines(aligned)
        broken = set(collapsed)
        tried = restarts[-1]["line"] if restarts else -1
        line = next((i - 1 for i in collapsed if i - 1 > tried and i - 1 not in broken), None)
        if line is None:
            break
        before = max((word.end for row in aligned[:line] for word in row), default=0.0)
        start = max(aligned[line][0].start - RESTART_LEAD, before)
        restart: Restart = {
            "line": line,
            "start": start,
            "before": len(collapsed),
            "after": None,
        }
        restarts.append(restart)
        reporter.check_cancelled()
        reporter.message(f"어긋난 가사 다시 정렬 중 ({line + 1}번째 줄부터)...")
        try:
            rest = run(mono[int(start * 16000) :], lines[line:])
        except Exception as exc:
            gpu = gpu_failure.is_gpu_error(exc)
            # 쓸 수 있는 결과가 없으면 정렬 실패가 아니라 그래픽카드 오류로 알린다.
            if (gpu and report.result == "failure") or not (gpu or isinstance(exc, ValueError)):
                raise
            break
        if len(rest) != len(lines) - line:
            break
        candidate = raw[:line] + [
            [replace(word, start=word.start + start, end=word.end + start) for word in row]
            for row in rest
        ]
        new_aligned, new_report = judge(candidate)
        remaining = len(alignment_report.collapsed_lines(new_aligned))
        gain = alignment_grade(new_report)[0] - alignment_grade(report)[0]
        restart["after"] = remaining
        fewer = (len(new_report.failed_lines), remaining) < (
            len(report.failed_lines),
            len(collapsed),
        )
        accepted = gain > 0 or (gain == 0 and fewer)
        restart["accepted"] = accepted
        if accepted:
            raw, aligned, report = candidate, new_aligned, new_report
    report.restarts = restarts
    return aligned, report


class _MemoryFallback:
    """그래픽카드 메모리가 부족하면 CPU로 바꿔 다시 하고, 그 뒤로도 CPU를 쓰는 정렬기."""

    def __init__(self, load: Callable[[str | None], tuple[Aligner, str]], reporter: Progress):
        self._load = load
        self._reporter = reporter
        try:
            self._aligner, self.device = load(None)
            return
        except Exception as exc:
            if not gpu_failure.may_be_out_of_memory(exc):
                raise
        self._use_cpu()

    def __call__(self, mono: Mono16, lines: list[str], language: str) -> Alignment:
        try:
            return self._aligner(mono, lines, language)
        except Exception as exc:
            if self.device == "cpu" or not gpu_failure.may_be_out_of_memory(exc):
                raise
        # 예외의 traceback이 GPU 모델을 붙잡으므로 예외가 사라진 뒤에 놓는다.
        del self._aligner
        self._use_cpu()
        return self._aligner(mono, lines, language)

    def _use_cpu(self) -> None:
        from thebooth.devices import release_memory

        release_memory()
        self._reporter.stage("align")
        self._reporter.message("그래픽카드 메모리가 부족해 CPU로 가사 정렬 중...")
        self._aligner, self.device = self._load("cpu")


@release_after
def align_lyrics(
    vocals: audio.Audio,
    lyric: LyricLines,
    models_root: Path,
    reporter: Progress,
    factory: AlignerFactory | None = None,
    checkpoint: Path | None = None,
    *,
    source: str = "cli",
) -> tuple[Alignment, AlignmentReport]:
    from thebooth import align, align_log, alignment_report

    lines, units, language = lyric.lines, lyric.units, lyric.language
    mono = align._mono16(vocals)

    def load(device: str | None) -> tuple[Aligner, str]:
        if factory is not None:
            return factory()
        return align.aligner_for(
            models_root, progress=reporter, checkpoint=checkpoint, device=device
        )

    aligner = _MemoryFallback(load, reporter)
    counts = align.warning_counts([])
    actual_count = 0
    aligned: Alignment | None = None
    try:
        aligned = _run_aligner(aligner, mono, lines, language, counts, reporter)
    except align.AlignmentResultInvalid as exc:
        actual_count = exc.actual
    if aligned is not None:
        actual_count = len(aligned)
    if aligned is None or actual_count != len(lines):
        report = alignment_report.AlignmentReport(
            len(units), actual_count, result="failure", kind="invalid"
        )
        report.blocks = [
            {"number": index + 1, "start": 0.0, "end": 0.0, "status": "unknown"}
            for index in range(len(units))
        ]
        report.message = "가사 정렬 결과를 읽지 못했습니다. 가사 순서와 누락을 확인하세요."
        alignment_report.describe(report, cli=source == "cli")
        aligned = []
    else:

        def judge(raw: Alignment) -> tuple[Alignment, AlignmentReport]:
            return _judge_alignment(raw, units, mono, cli=source == "cli")

        raw = aligned
        aligned, report = judge(raw)
        aligned, report = _restart_collapsed(
            raw,
            aligned,
            report,
            lambda sound, rest: _run_aligner(aligner, sound, rest, language, counts, reporter),
            judge,
            mono,
            lines,
            reporter,
        )
    report.warning_counts = counts
    if report.result == "partial":
        aligned = alignment_report.place_failed(aligned, units, report, len(mono) / 16000)
    log_path = align_log.write(
        report,
        source=source,
        language=language,
        model=align.MODEL_ID,
        device=aligner.device,
        original_seconds=vocals.shape[1] / audio.SAMPLE_RATE,
        trimmed_seconds=len(mono) / 16000,
    )
    report.log_path = str(log_path) if log_path is not None else None
    if report.result == "failure":
        raise alignment_report.AlignmentFailed(report)
    return aligned, report
