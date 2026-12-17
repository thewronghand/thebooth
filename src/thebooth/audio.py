"""오디오 읽기·쓰기·키 변경. 전부 pedalboard (Rubber Band·디코더 내장이라 ffmpeg 불필요).

배열 모양은 demucs·pedalboard 관례대로 (채널, 샘플) float32.
"""

import os
from pathlib import Path

import numpy as np
import numpy.typing as npt
from pedalboard import PitchShift
from pedalboard.io import AudioFile

SAMPLE_RATE = 44100
CHANNELS = 2
MP3_QUALITY = "320"  # CBR 320kbps
MAX_SEMITONES = 12
PEAK_CEILING_DB = -1.0  # MP3 인코딩이 만드는 샘플 간 오버슈트를 위한 여유

Audio = npt.NDArray[np.float32]


def load_audio(path: Path) -> Audio:
    """44.1kHz 스테레오로 읽는다 (모노는 복제, 3채널 이상은 앞 2채널).

    MP3·WAV·FLAC·OGG는 모든 플랫폼에서, M4A/AAC는 OS 디코더가 있을 때만 읽힌다.
    """
    with AudioFile(str(path)).resampled_to(SAMPLE_RATE) as f:
        data = f.read(f.frames)
    audio = np.asarray(data, dtype=np.float32)
    if audio.shape[0] == 1:
        audio = np.repeat(audio, CHANNELS, axis=0)
    elif audio.shape[0] > CHANNELS:
        audio = audio[:CHANNELS]
    return np.ascontiguousarray(audio)


def peak_gain(audio: Audio, ceiling_db: float = PEAK_CEILING_DB) -> float:
    """내보내기 피크 제한에 쓰는, 1 이하의 선형 배율."""
    peak = float(np.abs(audio).max(initial=0.0))
    ceiling = 10 ** (ceiling_db / 20)
    return 1.0 if peak <= ceiling else ceiling / peak


def fit_peak(audio: Audio, ceiling_db: float = PEAK_CEILING_DB) -> Audio:
    """피크가 `ceiling_db`를 넘으면 곡 전체 음량을 같은 비율로 낮춘다. 넘지 않으면 그대로.

    음압을 한계까지 올린 마스터는 디코딩하면 ±1을 넘는다(폭탄마 실측 +4dBFS). 잘라내면(clip)
    큰 구간이 지글거리므로, 음량만 낮춰 소리 모양을 보존한다. 키우지는 않는다.
    pedalboard `Limiter`는 메이크업 게인으로 작은 소리를 키워 다이내믹을 눌러서 쓰지 않는다.
    """
    gain = peak_gain(audio, ceiling_db)
    if gain == 1.0:
        return audio
    return (audio * gain).astype(np.float32)


def write_mp3(
    path: Path, audio: Audio, sample_rate: int = SAMPLE_RATE, quality: str = MP3_QUALITY
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # 피크를 여유(-1dBFS) 안으로 맞춘 뒤, 인코딩 직전 안전망으로만 ±1 클립
    clipped = np.clip(fit_peak(audio), -1.0, 1.0)
    # 임시 파일에 쓴 뒤 rename — 중간에 실패해도 깨진 MP3가 최종 경로에 남지 않게
    tmp = path.with_name(f".{path.stem}.tmp.mp3")
    try:
        with AudioFile(str(tmp), "w", sample_rate, clipped.shape[0], quality=quality) as f:
            f.write(clipped)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def shift_key(audio: Audio, semitones: int, sample_rate: int = SAMPLE_RATE) -> Audio:
    """템포를 유지한 채 반음 단위로 키를 바꾼다. 0이면 그대로 돌려준다."""
    if not -MAX_SEMITONES <= semitones <= MAX_SEMITONES:
        raise ValueError(f"키 변경은 ±{MAX_SEMITONES}반음까지: {semitones}")
    if semitones == 0:
        return audio
    shifted = PitchShift(semitones=float(semitones))(audio, sample_rate)
    return np.asarray(shifted, dtype=np.float32)
