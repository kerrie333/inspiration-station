#!/usr/bin/env python3
"""Bilibili 伴奏库 + Suno 分析后端。"""

from __future__ import annotations

import json
import os
import sys
import threading
import uuid
from datetime import datetime
from pathlib import Path

import requests

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

SERVER_DIR = Path(__file__).resolve().parent
BASE_DIR = SERVER_DIR.parent
sys.path.insert(0, str(SERVER_DIR))

from bilibili_service import BilibiliService
from suno_service import SunoService
from audio_analysis import hum_to_midi_notes
from chord_analyzer import analyze_audio_file, extract_bpm_key
DATA_DIR = BASE_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
AUDIO_DIR = DATA_DIR / "audio"
WEB_DIR = BASE_DIR / "web"
HISTORY_FILE = DATA_DIR / "suno_history.json"

for folder in (CACHE_DIR, AUDIO_DIR):
    folder.mkdir(parents=True, exist_ok=True)

app = Flask(__name__, static_folder=str(WEB_DIR), static_url_path="")
CORS(app)

bilibili = BilibiliService()

# ── Suno 后台任务管理 ──

_suno_tasks: dict[str, dict] = {}
_suno_tasks_lock = threading.Lock()


# ── Suno 生成历史管理 ──

def _load_history() -> list[dict]:
    """加载 Suno 生成历史记录。"""
    if not HISTORY_FILE.exists():
        return []
    try:
        with open(HISTORY_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return []


def _save_history(history: list[dict]) -> None:
    """保存 Suno 生成历史记录。"""
    with open(HISTORY_FILE, "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=2)


def _add_to_history(record: dict) -> None:
    """添加一条生成记录到历史（去重，最新的在前）。"""
    history = _load_history()
    # 去重：如果 custom_id 已存在，先移除旧的
    custom_id = record.get("custom_id", "")
    history = [h for h in history if h.get("custom_id") != custom_id]
    # 添加时间戳
    record["created_at"] = datetime.now().isoformat()
    history.insert(0, record)
    # 最多保存 200 条
    history = history[:200]
    _save_history(history)


def _run_suno_gen_task(
    task_id: str,
    api_key: str,
    prompt: str,
    style: str,
    title: str,
    instrumental: bool,
    total_bars: int,
    humming_duration_secs: float,
    model: str = "chirp-v4",
) -> None:
    """后台线程：使用 open.suno.cn API 执行音乐生成。"""
    def _update(**kwargs):
        with _suno_tasks_lock:
            if task_id in _suno_tasks:
                _suno_tasks[task_id].update(kwargs)

    def _now():
        return datetime.now().isoformat()

    try:
        from suno_service import SunoService, MV_MAP
        import time as _time
        suno = SunoService(api_key=api_key)
        mv = MV_MAP.get(model, model)

        use_two_step = total_bars > 0 or humming_duration_secs > 0
        use_cover = (total_bars > 64) or (humming_duration_secs > 120)

        if not use_two_step:
            # ── 单步生成 ──
            _update(status="submitting", message="正在提交生成任务...", progress=5)
            task_ids = suno.submit_generate(
                prompt, style=style, title=title,
                instrumental=instrumental, model=mv,
            )
            suno_task_id = task_ids[0]
            _update(status="processing",
                    message=f"任务已提交（ID: {suno_task_id}），等待生成...",
                    suno_task_id=suno_task_id, progress=10)

            for i in range(120):
                data = suno.check_task(suno_task_id)
                st = data.get("status", "")
                if st == "completed":
                    result = SunoService._format_result(data, mode="single")
                    _update(status="complete", message="生成完成", progress=100,
                            result=result, checked_at=_now())
                    return
                if st == "failed":
                    raise RuntimeError(f"Suno 任务失败: {data.get('error') or '未知错误'}")
                pct = 10 + int((i + 1) / 120 * 85)
                _update(status="processing",
                        message=f"生成中... 已等待 {(i + 1) * 3} 秒",
                        progress=pct, checked_at=_now())
                _time.sleep(3)
            raise RuntimeError("Suno 任务轮询超时（6分钟）")

        # ── 两步生成（DAW驱动）──
        mode_name = "翻唱模式(Cover)" if use_cover else "延长模式(Extend)"
        _update(status="submitting", message=f"提交基础生成任务...（{mode_name}）", progress=5)

        # Step 1: 基础生成
        task_ids = suno.submit_generate(prompt, style=style, title=title, model=mv)
        base_task_id = task_ids[0]
        _update(status="processing", message="基础任务已提交，等待生成...", progress=10)

        for i in range(100):
            data = suno.check_task(base_task_id)
            st = data.get("status", "")
            if st == "completed":
                break
            if st == "failed":
                raise RuntimeError(f"基础任务失败: {data.get('error') or '未知错误'}")
            pct = 10 + int((i + 1) / 100 * 35)
            _update(status="processing",
                    message=f"基础任务生成中... 已等待 {(i + 1) * 3} 秒",
                    progress=pct, checked_at=_now())
            _time.sleep(3)
        else:
            raise RuntimeError("基础任务生成超时（5分钟）")

        base_result = data.get("result") or {}
        custom_id = base_result.get("custom_id") or (base_result.get("clip") or {}).get("id")
        if not custom_id:
            result = SunoService._format_result(data, mode="base_only")
            result["_note"] = "无法提取 custom_id，仅返回基础生成结果"
            _update(status="complete", message="基础生成完成（无法进行第二步）",
                    progress=100, result=result, checked_at=_now())
            return

        # Step 2: 延长/翻唱
        _update(status="submitting", message=f"提交{mode_name}任务...", progress=50)
        title_suffix = "（翻唱版）" if use_cover else "（续）"
        if use_cover:
            new_task_ids = suno.submit_cover(
                custom_id, tags=style or prompt[:200],
                title=(title or prompt[:30]) + title_suffix, model=mv)
        else:
            new_task_ids = suno.submit_extend(
                custom_id, prompt=prompt,
                title=(title or prompt[:30]) + title_suffix, model=mv)
        second_task_id = new_task_ids[0]
        _update(status="processing", message=f"{mode_name}任务已提交，等待生成...", progress=55)

        for i in range(100):
            data = suno.check_task(second_task_id)
            st = data.get("status", "")
            if st == "completed":
                result = SunoService._format_result(data,
                    mode="cover" if use_cover else "extend")
                result["_base_custom_id"] = custom_id
                _update(status="complete", message="生成完成", progress=100,
                        result=result, checked_at=_now())
                return
            if st == "failed":
                raise RuntimeError(f"{mode_name}任务失败: {data.get('error') or '未知错误'}")
            pct = 55 + int((i + 1) / 100 * 40)
            _update(status="processing",
                    message=f"{mode_name}生成中... 已等待 {(i + 1) * 3} 秒",
                    progress=min(pct, 95), checked_at=_now())
            _time.sleep(3)
        raise RuntimeError(f"{mode_name}任务生成超时（5分钟）")

    except Exception as exc:
        _update(status="failed", error=str(exc),
                message=f"失败: {exc}", progress=0, checked_at=_now())
def _cache_path(name: str) -> Path:
    return CACHE_DIR / f"{name}.json"


def _read_cache(name: str) -> dict | None:
    path = _cache_path(name)
    if not path.exists():
        return None
    with open(path, "r", encoding="utf-8") as fp:
        return json.load(fp)


def _write_cache(name: str, payload: dict) -> None:
    path = _cache_path(name)
    with open(path, "w", encoding="utf-8") as fp:
        json.dump(payload, fp, ensure_ascii=False, indent=2)


def _public_audio_base(request_obj) -> str:
    host = request_obj.host_url.rstrip("/")
    return f"{host}/api/audio"


@app.route("/")
def index():
    """返回主页。优先从 WEB_DIR 读取，失败则返回 JSON 状态。"""
    index_file = WEB_DIR / "index.html"
    if index_file.exists():
        return send_from_directory(str(WEB_DIR), "index.html")
    # 备用方案：列出文件以帮助诊断
    static_files = list(WEB_DIR.glob("*.*")) if WEB_DIR.exists() else []
    return jsonify({
        "error": "index.html 未找到",
        "web_dir": str(WEB_DIR),
        "web_dir_exists": WEB_DIR.exists(),
        "files": [f.name for f in static_files],
    }), 404


@app.route("/api/health")
def health():
    return jsonify({"status": "ok", "message": "Bilibili Beats + Suno 分析服务运行中"})


@app.route("/api/bilibili/search")
def search_bilibili():
    keyword = request.args.get("q", "type beat 伴奏")
    page = int(request.args.get("page", "1"))
    try:
        items = bilibili.search_videos(keyword, page=page)
        return jsonify({"keyword": keyword, "page": page, "items": items})
    except Exception as exc:  # noqa: BLE001
        return jsonify({"error": str(exc)}), 500


@app.route("/api/bilibili/crawl")
def crawl_bilibili():
    pages = int(request.args.get("pages", "3"))
    page_index = int(request.args.get("page_index", "0"))  # 0=all, 1..N=single page
    refresh = request.args.get("refresh") in {"1", "true", "yes"}
    keyword_filter = request.args.get("keyword", "")  # 可选：只爬某个关键词

    cache_name = f"crawl_{pages}"
    if keyword_filter:
        cache_name = f"crawl_kw_{keyword_filter}_{pages}"

    cached = None if refresh else _read_cache(cache_name)
    if cached:
        # 检查缓存是否过期（24 小时）
        updated_at = cached.get("updated_at", "")
        if updated_at and not refresh:
            try:
                cache_time = datetime.fromisoformat(updated_at)
                age_hours = (datetime.now() - cache_time).total_seconds() / 3600
                if age_hours < 24:
                    return jsonify(cached)
            except (ValueError, TypeError):
                pass

    try:
        if keyword_filter:
            items = bilibili.crawl_keyword(keyword_filter, pages=pages)
        else:
            items = bilibili.crawl_default_beats(pages=pages)

        payload = {
            "updated_at": datetime.now().isoformat(),
            "count": len(items),
            "items": items,
            "source": "bilibili",
            "pages_requested": pages,
        }
        _write_cache(cache_name, payload)
        return jsonify(payload)
    except Exception as exc:  # noqa: BLE001
        sample_path = DATA_DIR / "sample_beats.json"
        if sample_path.exists():
            with open(sample_path, "r", encoding="utf-8") as fp:
                payload = json.load(fp)
            payload["fallback"] = str(exc)
            payload["source"] = "sample"
            return jsonify(payload)
        return jsonify({"error": str(exc)}), 500


@app.route("/api/bilibili/audio/<bvid>")
def get_bilibili_audio(bvid: str):
    """获取 B站音频 — 优先免登录下载，失败则返回 B 站播放页链接供前端嵌入。"""
    try:
        local_path = AUDIO_DIR / f"{bvid}.m4a"
        if local_path.exists():
            return jsonify({
                "audio_url": f"/api/audio/{bvid}.m4a",
                "local": True, "ready": True,
                "play_method": "direct",
            })

        # 尝试免登录下载
        downloaded = bilibili.try_download_audio(bvid, str(local_path))
        if downloaded and os.path.exists(downloaded):
            return jsonify({
                "audio_url": f"/api/audio/{bvid}.m4a",
                "local": True, "ready": True,
                "play_method": "direct",
            })

        # 下载失败：返回 B 站信息供前端 iframe 嵌入播放
        try:
            info = bilibili.get_video_info(bvid)
            return jsonify({
                "audio_url": None,
                "bvid": bvid,
                "cid": info.get("cid"),
                "title": info.get("title", ""),
                "local": False,
                "ready": True,
                "play_method": "iframe",
                "embed_url": f"https://player.bilibili.com/player.html?bvid={bvid}&page=1&autoplay=0",
                "note": "已获取 B 站播放器嵌入链接，可直接在页面播放。",
            })
        except Exception:
            return jsonify({
                "audio_url": f"https://www.bilibili.com/video/{bvid}",
                "local": False,
                "ready": True,
                "play_method": "new_tab",
                "note": "请在 B 站页面播放。",
            })
    except Exception as exc:
        return jsonify({"error": str(exc), "audio_url": None}), 500


@app.route("/api/audio/<filename>")
@app.route("/api/audio/<filename>")
def serve_audio(filename: str):
    """服务本地音频文件（Suno 生成的音乐、上传的音频等）。"""
    from flask import abort

    # 安全检查：只允许常见音频文件
    if not (filename.endswith(".mp3") or filename.endswith(".wav") or filename.endswith(".m4a")):
        abort(403, "Forbidden")

    file_path = AUDIO_DIR / filename
    if not file_path.exists():
        abort(404, "File not found")

    response = send_from_directory(str(AUDIO_DIR), filename, mimetype="audio/mpeg")
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Accept-Ranges"] = "bytes"
    return response


@app.route("/api/piano/<note>")
def serve_piano_sample(note: str):
    """提供钢琴采样（当前仅支持 C4 基准采样，前端通过 playbackRate 移调）。"""
    sample_path = BASE_DIR / "web" / "piano_C4.wav"
    if not sample_path.exists():
        return jsonify({"error": "钢琴采样文件未找到，请先运行生成脚本"}), 404
    return send_from_directory(str(sample_path.parent), sample_path.name, mimetype="audio/wav")


@app.route("/api/suno/analyze", methods=["POST"])
def analyze_with_suno():
    body = request.get_json(force=True) or {}
    bvid = body.get("bvid")
    api_key = body.get("api_key") or os.getenv("SUNO_API_KEY")
    force_refresh = bool(body.get("refresh"))

    if not bvid:
        return jsonify({"error": "缺少 bvid"}), 400
    if not api_key:
        return jsonify({"error": "缺少 Suno API Key"}), 400

    cache_name = f"analysis_{bvid}"
    if not force_refresh:
        cached = _read_cache(cache_name)
        if cached:
            return jsonify(cached)

    try:
        info = bilibili.get_video_info(bvid)
        audio_path = AUDIO_DIR / f"{bvid}.m4a"
        download_error = None
        try:
            if not audio_path.exists() or force_refresh:
                downloaded = bilibili.try_download_audio(bvid, str(audio_path))
                if not downloaded:
                    raise RuntimeError("所有下载方式均失败")
        except Exception as exc:  # noqa: BLE001
            download_error = str(exc)
            if not audio_path.exists():
                audio_path = None

        suno = SunoService(api_key=api_key)
        analysis = suno.analyze_with_metadata(
            title=info["title"],
            author=info["author"],
            description=info["description"],
            duration_seconds=info.get("duration_seconds") or 0,
            audio_file=str(audio_path) if audio_path else None,
            public_base_url=_public_audio_base(request),
        )
        if download_error:
            analysis["note"] = f"{analysis.get('note', '')} B站音频下载失败: {download_error}".strip()

        payload = {
            "bvid": bvid,
            "track": info,
            "analysis": analysis,
            "local_audio_url": f"/api/audio/{audio_path.name}" if audio_path else None,
            "analyzed_at": datetime.now().isoformat(),
        }
        _write_cache(cache_name, payload)
        return jsonify(payload)
    except Exception as exc:  # noqa: BLE001
        sample_track = _find_sample_track(bvid)
        if sample_track:
            suno = SunoService(api_key=api_key)
            analysis = suno.analyze_with_metadata(
                title=sample_track["title"],
                author=sample_track.get("author", ""),
                description=sample_track.get("description", ""),
                duration_seconds=sample_track.get("duration_seconds") or 0,
                audio_file=None,
            )
            analysis["note"] = f"示例数据模式：{exc}"
            payload = {
                "bvid": bvid,
                "track": sample_track,
                "analysis": analysis,
                "local_audio_url": None,
                "analyzed_at": datetime.now().isoformat(),
            }
            _write_cache(cache_name, payload)
            return jsonify(payload)
        return jsonify({"error": str(exc)}), 500


@app.route("/api/suno/analyze-supplement", methods=["POST"])
def analyze_supplement():
    """补充分析：当主分析有缺失字段时调用。

    接受 bvid + missing_fields 列表，依次尝试：
    1. Suno 上传分析（多策略重试）
    2. 本地 librosa BPM + Key 检测
    3. 增强文本推断
    返回仅包含成功填充字段的字典。
    """
    body = request.get_json(force=True) or {}
    bvid = body.get("bvid")
    api_key = body.get("api_key") or os.getenv("SUNO_API_KEY")
    missing_fields = body.get("missing_fields", [])
    title = body.get("title", "")
    author = body.get("author", "")
    description = body.get("description", "")

    if not bvid:
        return jsonify({"error": "缺少 bvid"}), 400
    if not missing_fields:
        return jsonify({"filled": {}, "source": "none", "note": "无缺失字段"})

    # 确定音频路径
    audio_path = AUDIO_DIR / f"{bvid}.m4a"
    audio_file = str(audio_path) if audio_path.exists() else None

    # 如果音频不存在且给了 bvid，尝试下载
    if not audio_file:
        try:
            downloaded = bilibili.try_download_audio(bvid, str(audio_path))
            if downloaded and audio_path.exists():
                audio_file = str(audio_path)
        except Exception:
            pass

    result: dict[str, Any] = {"filled": {}, "source": "", "note": ""}

    # ── 策略 1：Suno 上传分析（需要 API Key） ──
    if api_key and audio_file:
        try:
            suno = SunoService(api_key=api_key)
            suno_result = suno.analyze_missing_fields(
                title=title,
                author=author,
                description=description,
                audio_file=audio_file,
                public_base_url=_public_audio_base(request),
                missing_fields=missing_fields,
            )
            if suno_result.get("filled"):
                result["filled"].update(suno_result["filled"])
                result["source"] = suno_result.get("source", "suno")
                result["note"] = suno_result.get("note", "")
                # 更新 missing_fields
                missing_fields = [f for f in missing_fields if f not in result["filled"]]
        except Exception as exc:
            result["note"] += f"Suno 补充分析失败: {exc}; "

    # ── 策略 2：本地 librosa BPM + Key 检测 ──
    if missing_fields and audio_file:
        # 只对 BPM 和 Key 尝试本地检测
        local_fields = [f for f in missing_fields if f in {"bpm", "key"}]
        if local_fields:
            try:
                local_result = extract_bpm_key(audio_file)
                for field in local_fields:
                    val = local_result.get(field, "")
                    if val and val.strip():
                        result["filled"][field] = val.strip()
                        if not result["source"]:
                            result["source"] = "librosa_local"
                missing_fields = [f for f in missing_fields if f not in result["filled"]]
            except Exception as exc:
                result["note"] += f"本地 BPM/Key 检测失败: {exc}; "

    # ── 策略 3：增强文本推断 ──
    if missing_fields and (title or author or description):
        try:
            from suno_service import _parse_style_text_aggressive
            merged = " ".join(part for part in [title, author, description] if part)
            parsed = _parse_style_text_aggressive(merged)
            for field in missing_fields:
                val = parsed.get(field, "")
                if val and val.strip():
                    result["filled"][field] = val.strip()
                    if not result["source"]:
                        result["source"] = "text_inference"
        except Exception as exc:
            result["note"] += f"文本推断失败: {exc}; "

    return jsonify(result)


@app.route("/api/audio/hum-to-midi", methods=["POST"])
def hum_to_midi():
    """接收哼唱录音，返回 MIDI 音符数组。"""
    if "audio" not in request.files:
        return jsonify({"error": "缺少音频文件"}), 400

    file = request.files["audio"]
    audio_data = file.read()

    if not audio_data:
        return jsonify({"error": "音频文件为空"}), 400

    bpm = int(request.form.get("bpm", 120))

    try:
        notes = hum_to_midi_notes(audio_data, bpm=bpm)
        return jsonify({
            "notes": notes,
            "count": len(notes),
            "bpm": bpm,
        })
    except Exception as exc:  # noqa: BLE001
        return jsonify({"error": str(exc), "notes": []}), 500


@app.route("/api/audio/chords/<bvid>")
def analyze_chords(bvid: str):
    """对 B站伴奏做真正的和弦分析（librosa chroma + 模板匹配 + 免登录下载）。"""
    cache_name = f"chords_{bvid}"
    refresh = request.args.get("refresh") in {"1", "true", "yes"}

    if not refresh:
        cached = _read_cache(cache_name)
        if cached:
            return jsonify(cached)

    try:
        # 确保音频已下载（优先免登录方式）
        local_path = AUDIO_DIR / f"{bvid}.m4a"
        if not local_path.exists():
            downloaded = bilibili.try_download_audio(bvid, str(local_path))
            if not downloaded or not local_path.exists():
                return jsonify({
                    "error": "无法下载音频（尝试了 yt-dlp / B站API / 匿名接口均失败），请确认视频公开可访问",
                    "chord_progression": "",
                    "chord_sequence": [],
                }), 500

        # 和弦分析
        chord_result = analyze_audio_file(str(local_path))

        payload = {
            "bvid": bvid,
            "audio_url": f"/api/audio/{bvid}.m4a",
            **chord_result,
            "analyzed_at": datetime.now().isoformat(),
        }
        _write_cache(cache_name, payload)
        return jsonify(payload)
    except Exception as exc:  # noqa: BLE001
        return jsonify({"error": str(exc), "chord_progression": "", "chord_sequence": []}), 500


def _find_sample_track(bvid: str) -> dict | None:
    sample_path = DATA_DIR / "sample_beats.json"
    if not sample_path.exists():
        return None
    with open(sample_path, "r", encoding="utf-8") as fp:
        payload = json.load(fp)
    for item in payload.get("items", []):
        if item.get("bvid") == bvid:
            return item
    return None


@app.route("/api/suno/generate", methods=["POST"])
def suno_generate():
    """提交 Suno 音乐生成任务（异步，返回 task_id 用于轮询进度）。

    支持两种模式：
    1. 常规模式：仅 prompt → 单步生成
    2. DAW 驱动模式：传入 total_bars / humming_duration_secs → 两步生成（基础 + 延长/翻唱）
       - 音符 ≤ 64 小节 且 哼唱 ≤ 120 秒 → 延长模式（Extend）
       - 音符 > 64 小节 或 哼唱 > 120 秒 → 翻唱模式（Cover）
    """
    body = request.get_json(force=True) or {}
    prompt = body.get("prompt", "").strip()
    style = body.get("style", "").strip()
    title = body.get("title", "").strip()
    instrumental = bool(body.get("instrumental"))
    api_key = body.get("api_key") or os.getenv("SUNO_API_KEY")

    # DAW 驱动参数
    total_bars = int(body.get("total_bars", 0) or 0)
    humming_duration_secs = float(body.get("humming_duration_secs", 0) or 0)

    if not prompt:
        return jsonify({"error": "缺少 prompt 参数"}), 400
    if not api_key:
        return jsonify({"error": "缺少 Suno API Key"}), 400

    task_id = str(uuid.uuid4())
    with _suno_tasks_lock:
        _suno_tasks[task_id] = {
            "task_id": task_id,
            "status": "pending",
            "message": "任务已创建，即将开始...",
            "progress": 0,
            "created_at": datetime.now().isoformat(),
        }

    thread = threading.Thread(
        target=_run_suno_gen_task,
        args=(task_id, api_key, prompt, style, title, instrumental, total_bars, humming_duration_secs),
        daemon=True,
    )
    thread.start()

    return jsonify({"task_id": task_id, "status": "pending"})


@app.route("/api/suno/task/<task_id>")
def suno_task_status(task_id: str):
    """查询 Suno 任务状态（优先内部后台任务 → Suno 原生查询）。"""
    # 优先检查内部后台任务
    with _suno_tasks_lock:
        task = _suno_tasks.get(task_id)
    if task:
        return jsonify(task)

    # 回退：直接查询 Suno 原生任务状态
    api_key = request.args.get("api_key") or os.getenv("SUNO_API_KEY")
    if not api_key:
        return jsonify({"error": "Task not found and no API key provided"}), 404
    try:
        suno = SunoService(api_key=api_key)
        data = suno.check_task(task_id)
        st = data.get("status", "processing")
        resp = {"status": st, "task_id": data.get("task_id", task_id)}
        if st == "completed":
            resp["result"] = data.get("result")
        return jsonify(resp)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/suno/extend", methods=["POST"])
def suno_extend():
    """续写/扩展已有音频。"""
    body = request.get_json(force=True) or {}
    audio_url = body.get("audio_url", "").strip()
    prompt = body.get("prompt", "").strip()
    style = body.get("style", "").strip()
    api_key = body.get("api_key") or os.getenv("SUNO_API_KEY")

    if not audio_url:
        return jsonify({"error": "缺少 audio_url 参数"}), 400
    if not api_key:
        return jsonify({"error": "缺少 Suno API Key"}), 400

    try:
        suno = SunoService(api_key=api_key)
        result = suno.extend_audio(audio_url, prompt=prompt, style=style)
        return jsonify(result)
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/suno/stream")
def suno_stream():
    """代理播放 Suno 生成的音乐（流式返回，用于 <audio> 元素播放，解决跨域加载问题）。

    用法：GET /api/suno/stream?url=<mp3_url>
    """
    mp3_url = request.args.get("url", "").strip()
    if not mp3_url:
        return jsonify({"error": "缺少 url 参数"}), 400

    try:
        # 直接代理流式返回
        resp = requests.get(mp3_url, timeout=120, stream=True)
        resp.raise_for_status()

        from flask import Response, stream_with_context

        # 构建响应头，必须包含 CORS
        headers = {
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600",
            "Access-Control-Allow-Origin": "*",
            "Content-Type": resp.headers.get("Content-Type", "audio/mpeg"),
        }
        content_length = resp.headers.get("Content-Length", "")
        if content_length:
            headers["Content-Length"] = content_length

        return Response(
            stream_with_context(resp.iter_content(chunk_size=8192)),
            headers=headers,
        )
    except Exception as exc:
        app.logger.error(f"suno_stream error: {exc}")
        return jsonify({"error": f"播放代理失败: {exc}"}), 500


@app.route("/api/suno/download")
def suno_download():
    """代理下载 Suno 生成的音乐（解决跨域 download 属性失效问题）。
    
    用法：GET /api/suno/download?url=<mp3_url>&title=<filename>
    """
    from urllib.parse import quote
    mp3_url = request.args.get("url", "").strip()
    title = request.args.get("title", "suno_generated").strip()
    if not mp3_url:
        return jsonify({"error": "缺少 url 参数"}), 400
    
    try:
        # 流式下载远程音频，避免内存占用过大
        resp = requests.get(mp3_url, timeout=120, stream=True)
        resp.raise_for_status()
        
        safe_title = quote(title, safe="") or "suno_generated"
        from flask import Response, stream_with_context
        
        def generate():
            for chunk in resp.iter_content(chunk_size=8192):
                if chunk:
                    yield chunk
        
        return Response(
            stream_with_context(generate()),
            content_type=resp.headers.get("Content-Type", "audio/mpeg"),
            headers={
                "Content-Disposition": f'attachment; filename="{safe_title}.mp3"',
                "Content-Length": resp.headers.get("Content-Length", ""),
                "Cache-Control": "public, max-age=3600",
                "Access-Control-Allow-Origin": "*",
            },
        )
    except Exception as exc:
        return jsonify({"error": f"下载失败: {exc}"}), 500



@app.route("/api/suno/history", methods=["GET"])
def get_suno_history():
    """获取 Suno 生成历史列表。"""
    history = _load_history()
    return jsonify({"success": True, "history": history})


@app.route("/api/suno/history", methods=["POST"])
def add_suno_history():
    """添加一条生成记录到历史。"""
    record = request.get_json(force=True) or {}
    if not record.get("custom_id"):
        return jsonify({"error": "缺少 custom_id"}), 400
    _add_to_history(record)
    return jsonify({"success": True})


@app.route("/api/suno/history/<custom_id>", methods=["DELETE"])
def delete_suno_history(custom_id: str):
    """删除一条生成记录。"""
    history = _load_history()
    history = [h for h in history if h.get("custom_id") != custom_id]
    _save_history(history)
    # 同时删除本地音频文件
    audio_file = AUDIO_DIR / f"suno_{custom_id}.mp3"
    if audio_file.exists():
        try:
            audio_file.unlink()
        except Exception:
            pass
    return jsonify({"success": True})


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8899"))
    print("🚀 Bilibili Beats 服务启动中...")
    print(f"📍 页面: http://localhost:{port}")
    print(f"📍 健康检查: http://localhost:{port}/api/health")
    app.run(host="0.0.0.0", port=port, debug=True)
