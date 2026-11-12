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


def write_mp3(path: Path, audio: Audio, sample_rate: int = SAMPLE_RATE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # MP3는 정수 PCM으로 인코딩되므로 ±1을 넘는 값은 잘린다 — 명시적으로 잘라 둔다
    clipped = np.clip(audio, -1.0, 1.0)
    # 임시 파일에 쓴 뒤 rename — 중간에 실패해도 깨진 MP3가 최종 경로에 남지 않게
    tmp = path.with_name(f".{path.stem}.tmp.mp3")
    try:
        with AudioFile(str(tmp), "w", sample_rate, clipped.shape[0], quality=MP3_QUALITY) as f:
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
