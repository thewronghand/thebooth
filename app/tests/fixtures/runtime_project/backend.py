"""테스트 전용: 의존성 없이 최소 wheel을 만든다."""

import base64
import csv
import hashlib
import io
import os
import time
import zipfile
from pathlib import Path


def build_wheel(wheel_directory, config_settings=None, metadata_directory=None):
    if Path("slow.flag").exists():
        Path("build.started").write_text(str(os.getpid()), encoding="utf-8")
        time.sleep(30)
    folder = "thebooth-0.1.0.dist-info"
    files = {
        "fake_thebooth.py": Path("fake_thebooth.py").read_bytes(),
        f"{folder}/METADATA": b"Metadata-Version: 2.1\nName: thebooth\nVersion: 0.1.0\n\n",
        f"{folder}/WHEEL": (
            b"Wheel-Version: 1.0\nGenerator: test\nRoot-Is-Purelib: true\nTag: py3-none-any\n\n"
        ),
        f"{folder}/entry_points.txt": b"[console_scripts]\nthebooth = fake_thebooth:main\n",
    }
    record = io.StringIO(newline="")
    writer = csv.writer(record, lineterminator="\n")
    for name, content in files.items():
        digest = base64.urlsafe_b64encode(hashlib.sha256(content).digest()).rstrip(b"=").decode()
        writer.writerow((name, f"sha256={digest}", len(content)))
    writer.writerow((f"{folder}/RECORD", "", ""))
    files[f"{folder}/RECORD"] = record.getvalue().encode()
    filename = "thebooth-0.1.0-py3-none-any.whl"
    with zipfile.ZipFile(Path(wheel_directory) / filename, "w") as wheel:
        for name, content in files.items():
            wheel.writestr(name, content)
    return filename
