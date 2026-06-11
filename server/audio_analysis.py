"""audio_analysis.py — 哼唱音频分析，提取音高序列转 MIDI 音符。"""

from __future__ import annotations

import json
import os
import tempfile
import subprocess
import sys
from pathlib import Path
from typing import Any


def hum_to_midi_notes(audio_data: bytes, bpm: int = 120) -> list[dict[str, Any]]:
    """分析哼唱音频，返回音符序列 [{startBeat, length, pitch}]。

    优先使用 librosa 做音高检测；若未安装则回退到简单算法。
    自动检测音频格式（WebM/MP4/OGG/WAV）。
    """
    # ── 自动检测音频格式 ──
    suffix_map = [
        (".webm", b"\x1a\x45\xdf\xa3"),       # WebM / Matroska
        (".ogg",  b"OggS"),                     # OGG
        (".mp4",  b"\x00\x00\x00"),             # MP4 (ftyp box at offset 4)
        (".wav",  b"RIFF"),                     # WAV
    ]
    ext = ".webm"  # default
    for candidate_ext, magic in suffix_map:
        if audio_data[:len(magic)] == magic:
            ext = candidate_ext
            break
    # MP4 特殊检测：ftyp 在偏移 4 处
    if ext == ".webm" and len(audio_data) > 8 and audio_data[4:8] == b"ftyp":
        ext = ".mp4"

    input_path = None
    wav_path = None

    try:
        # 写入临时文件（使用正确后缀）
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as f:
            f.write(audio_data)
            input_path = f.name

        # 转 WAV（ffmpeg 自动检测格式）
        wav_path = input_path.rsplit(".", 1)[0] + ".wav"
        ffmpeg_result = subprocess.run(
            ["ffmpeg", "-y", "-i", input_path, "-ar", "44100", "-ac", "1", wav_path],
            capture_output=True,
            timeout=30,
        )
        if ffmpeg_result.returncode != 0:
            stderr_msg = ffmpeg_result.stderr.decode("utf-8", errors="replace")[-300:]
            raise RuntimeError(f"ffmpeg 转换失败: {stderr_msg}")

        # 尝试 librosa
        try:
            import librosa
            import numpy as np

            y, sr = librosa.load(wav_path, sr=44100, mono=True)
            notes = _librosa_pitch_to_notes(y, sr, bpm)
            if notes:
                return notes
        except ImportError:
            pass

        # 回退：ffmpeg 静音检测分割
        return _simple_pitch_segments(wav_path, bpm)

    except Exception as e:
        return []
    finally:
        for p in [input_path, wav_path]:
            if p and os.path.exists(p):
                try:
                    os.unlink(p)
                except OSError:
                    pass


def _librosa_pitch_to_notes(y, sr: int, bpm: int) -> list[dict[str, Any]]:
    """用 librosa 做基频检测，转为量化音符。"""
    import numpy as np

    # 基频检测
    f0, voiced_flag, voiced_probs = librosa.pyin(
        y,
        fmin=librosa.note_to_hz("C3"),
        fmax=librosa.note_to_hz("C6"),
        sr=sr,
    )

    if f0 is None:
        return []

    # 插值填充无声段
    f0_filled = np.copy(f0)
    for i in range(1, len(f0_filled)):
        if np.isnan(f0_filled[i]):
            f0_filled[i] = f0_filled[i - 1] if not np.isnan(f0_filled[i - 1]) else 0

    # 音符序列

    hop_length = 512
    frame_duration = hop_length / sr  # seconds per frame
    beat_duration = 60.0 / bpm  # seconds per beat

    notes = []
    prev_midi = -1
    note_start_frame = 0

    for i, f in enumerate(f0_filled):
        if np.isnan(f) or f < 20:
            continue
        midi = round(librosa.hz_to_midi(f))
        midi = max(48, min(84, midi))

        if midi != prev_midi:
            if prev_midi > 0:
                length_frames = i - note_start_frame
                start_beat = note_start_frame * frame_duration / beat_duration
                length_beats = length_frames * frame_duration / beat_duration
                if length_beats >= 0.05:  # 最小长度过滤
                    notes.append({
                        "startBeat": round(start_beat, 3),
                        "length": round(max(0.125, length_beats), 3),
                        "pitch": prev_midi,
                    })
            note_start_frame = i
            prev_midi = midi

    # 最后一个音符
    if prev_midi > 0:
        start_beat = note_start_frame * frame_duration / beat_duration
        length_beats = (len(f0_filled) - note_start_frame) * frame_duration / beat_duration

        if length_beats >= 0.05:
            notes.append({
                "startBeat": round(start_beat, 3),
                "length": round(max(0.125, length_beats), 3),
                "pitch": prev_midi,
            })

    return notes


def _simple_pitch_segments(wav_path: str, bpm: int) -> list[dict[str, Any]]:
    """简易回退：基于音量分段（注：无精确音高，仅分段时间）。"""
    import wave

    with wave.open(wav_path, "rb") as wf:
        frames = wf.readframes(wf.getnframes())
        import struct

        n = wf.getnframes()
        framerate = wf.getframerate()
        samples = struct.unpack(f"{n}h", frames)

    # 简单音量检测分段
    window = int(framerate * 0.05)  # 50ms
    beat_duration = 60.0 / bpm
    notes = []
    in_note = False
    note_start = 0
    max_amp = 0
    note_count = 0

    for i in range(0, len(samples) - window, window):
        chunk = samples[i : i + window]
        amp = sum(abs(s) for s in chunk) / len(chunk)

        if amp > 500 and not in_note:
            in_note = True
            note_start = i
            max_amp = amp
        elif in_note:
            if amp < 200:
                in_note = False
                length = (i - note_start) / framerate
                start_beat = note_start / framerate / beat_duration
                # 音高用峰值近似
                pitch = 60 + note_count % 7  # 简单映射 C4-B4
                notes.append({
                    "startBeat": round(start_beat, 3),
                    "length": round(max(0.125, length / beat_duration), 3),
                    "pitch": pitch,
                })
                note_count += 1

    return notes


if __name__ == "__main__":
    # 测试
    import sys

    if len(sys.argv) > 1:
        with open(sys.argv[1], "rb") as f:
            data = f.read()
        notes = hum_to_midi_notes(data)
        print(json.dumps(notes, indent=2))
