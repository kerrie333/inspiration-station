"""Suno 音乐生成服务 — 适配 open.suno.cn 官方 API。"""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any

import requests

# ── 常量 ──────────────────────────────────────────────────────────────────────

SUNO_BASE_URL = os.getenv("SUNO_BASE_URL", "https://open.suno.cn")

# 模型版本映射（前端显示名 → API mv 参数）
# open.suno.cn 实际接受的 mv 值：chirp-v4 / chirp-v3 / chirp-v4.5 等
MV_MAP = {
    "V5.5": "chirp-v4.5",
    "V5":   "chirp-v4",
    "V4":   "chirp-v4",
    "V3.5": "chirp-v3.5",
    "V3":   "chirp-v3",
}
DEFAULT_MV = "chirp-v4"

# ── 工具函数 ──────────────────────────────────────────────────────────────────

def _deep_get(data: dict | None, path: list[str]) -> Any:
    """深层安全取值。"""
    if not isinstance(data, dict):
        return None
    cur: Any = data
    for key in path:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(key)
    return cur


def _parse_style_text(text: str) -> dict[str, Any]:
    """从风格描述文本中提取 genre / bpm / key / mood 等字段。"""
    lowered = text.lower()
    bpm_match = re.search(r"(\d{2,3})\s*bpm", lowered)
    key_match = re.search(
        r"\b([A-G](#|b)?(?:\s*(?:major|minor|maj|min|大调|小调))?)\b",
        text, re.IGNORECASE,
    )
    genre_candidates = [
        "R&B", "Hip Hop", "Pop", "K-pop", "Rap", "Lo-fi",
        "Electronic", "Rock", "Jazz", "Soul", "Funk",
        "古风", "电子", "说唱", "国风", "爵士",
    ]
    genre = next((g for g in genre_candidates if g.lower() in lowered or g in text), "")
    mood_candidates = ["chill", "dark", "happy", "sad", "romantic", "energetic",
                       "温柔", "治愈", "氛围", "动感"]
    mood = next((m for m in mood_candidates if m.lower() in lowered or m in text), "")
    instrumentation: list[str] = []
    for word in ["piano", "guitar", "808", "drums", "bass", "synth",
                "钢琴", "吉他", "鼓", "贝斯", "合成器"]:
        if word.lower() in lowered:
            instrumentation.append(word)
    chord_match = re.search(
        r"(?:chord progression|和弦进行)[:：]?\s*([IViv\-0-9\s]+)",
        text, re.IGNORECASE,
    )
    tags = [p.strip() for p in re.split(r"[,，;；|/]", text) if p.strip()][:8]
    return {
        "summary":         text.strip(),
        "genre":           genre,
        "bpm":             bpm_match.group(1) if bpm_match else "",
        "key":             key_match.group(1) if key_match else "",
        "mood":            mood,
        "instrumentation": instrumentation,
        "chord_progression": chord_match.group(1).strip() if chord_match else "",
        "tags":             tags,
    }


# ── 主服务类 ──────────────────────────────────────────────────────────────────

class SunoService:
    """封装 open.suno.cn 官方 API（生成 + 查询 + 续写/翻唱）。"""

    def __init__(self, api_key: str | None = None,
                 session: requests.Session | None = None) -> None:
        self.api_key = api_key or os.getenv("SUNO_API_KEY", "")
        self.session = session or requests.Session()
        self.session.trust_env = False
        if not self.api_key:
            raise ValueError("缺少 Suno API Key，请在环境变量 SUNO_API_KEY 中提供")

    # ── 认证头 ───────────────────────────────────────────────────────────────

    @property
    def headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    # ── 底层 HTTP ────────────────────────────────────────────────────────────

    def _post(self, path: str, body: dict) -> dict[str, Any]:
        """POST + 统一错误处理，返回解析后的 data 字典。"""
        url = f"{SUNO_BASE_URL}{path}"
        # 保存请求体到 debug 文件
        import json as _json
        from pathlib import Path
        debug_dir = Path(__file__).resolve().parent.parent / "data" / "debug"
        debug_dir.mkdir(parents=True, exist_ok=True)
        req_debug_file = debug_dir / f"suno_request_{int(time.time())}.json"
        with open(req_debug_file, "w", encoding="utf-8") as _f:
            _json.dump({"url": url, "body": body}, _f, ensure_ascii=False, indent=2)
        print(f"[DEBUG] 请求体已保存到 {req_debug_file}", flush=True)

        resp = self.session.post(url, headers=self.headers, json=body, timeout=60)
        payload = resp.json()
        code = payload.get("code", 0)
        if code != 200:
            # 保存错误响应到 debug 文件
            err_file = debug_dir / f"suno_error_{int(time.time())}.json"
            with open(err_file, "w", encoding="utf-8") as _f:
                _json.dump(payload, _f, ensure_ascii=False, indent=2)
            print(f"[ERROR] Suno API 错误响应已保存到 {err_file}", flush=True)
            msg = payload.get("message") or payload.get("msg") or resp.text[:500]
            raise RuntimeError(f"Suno API 错误 {code}: {msg}")
        return payload["data"]          # ← 直接返回 data 部分

    def _get(self, path: str, params: dict | None = None) -> dict[str, Any]:
        """GET + 统一错误处理，返回解析后的 data 字典。"""
        url = f"{SUNO_BASE_URL}{path}"
        resp = self.session.get(url, headers=self.headers, params=params, timeout=30)
        payload = resp.json()
        code = payload.get("code", 0)
        if code != 200:
            msg = payload.get("message") or payload.get("msg") or resp.text[:200]
            raise RuntimeError(f"Suno API 错误 {code}: {msg}")
        return payload["data"]

    # ── 提交生成任务（不轮询）───────────────────────────────────────────────

    def submit_generate(self, prompt: str, *, style: str = "", title: str = "",
                       instrumental: bool = False,
                       model: str = DEFAULT_MV) -> list[str]:
        """提交生成任务，立即返回 task_ids（2 首）。不等待完成。

        参数
        ----
        prompt : 灵感模式描述（如"轻松的流行音乐"）
        style  : 自定义歌词模式的歌词内容（传 prompt 则用灵感模式）
        title  : 歌曲标题
        instrumental : 是否纯音乐
        model  : 模型版本，默认 chirp-v4

        返回
        ----
        task_ids : [str, str]  — 两个任务的 ID，用于后续 poll_task
        """
        mv = MV_MAP.get(model, model)   # 允许传 "V4" 或 "chirp-v4"
        if style:   # 自定义歌词模式
            body = {
                "lyrics":             style,        # 歌词用 lyrics 字段
                "prompt":             prompt,       # 风格描述
                "title":              title or prompt[:40],
                "make_instrumental":  instrumental,  # 布尔值，不要字符串
                "mv":                 mv,
            }
        else:       # 灵感模式
            body = {
                "prompt":              prompt,
                "make_instrumental":   instrumental,  # 布尔值，不要字符串
                "mv":                  mv,
                "title":               title or prompt[:40],
            }

        data = self._post("/api/v1/music/generate", body)
        task_ids = data.get("task_ids", [])
        if not task_ids:
            raise RuntimeError(f"Suno 生成响应中没有 task_ids: {data}")
        return [str(tid) for tid in task_ids]

    # ── 查询任务状态 ─────────────────────────────────────────────────────────

    def check_task(self, task_id: str) -> dict[str, Any]:
        """单次查询任务状态（非阻塞），返回 data 字典。

        返回的 status: pending / processing / completed / failed
        当 status == 'completed' 时，data['result'] 包含音乐信息。
        """
        return self._get("/api/v1/music/task", params={"id": task_id})

    def poll_task(self, task_id: str, *,
                  attempts: int = 60, interval: float = 3.0) -> dict[str, Any]:
        """轮询单个任务，直到 completed 或 failed。返回完整的 data 字典。"""
        for i in range(attempts):
            data = self.check_task(task_id)
            status = data.get("status", "")
            if status == "completed":
                return data
            if status == "failed":
                err = data.get("error") or data.get("message") or "未知错误"
                # 保存失败响应到 debug 文件
                import json as _json
                from pathlib import Path
                debug_dir = Path(__file__).resolve().parent.parent / "data" / "debug"
                debug_dir.mkdir(parents=True, exist_ok=True)
                err_file = debug_dir / f"suno_task_failed_{task_id}.json"
                with open(err_file, "w", encoding="utf-8") as _f:
                    _json.dump(data, _f, ensure_ascii=False, indent=2)
                print(f"[ERROR] Suno 任务失败详情已保存到 {err_file}", flush=True)
                raise RuntimeError(f"Suno 任务失败: {err}")
            # processing / pending → 继续等
            time.sleep(interval)
        raise RuntimeError(f"Suno 任务 {task_id} 轮询超时（{attempts} 次）")

    def poll_tasks(self, task_ids: list[str], *,
                  attempts: int = 60, interval: float = 3.0) -> list[dict[str, Any]]:
        """批量轮询多个任务，全部完成后返回 data 列表。"""
        results: list[dict] = []
        for tid in task_ids:
            results.append(self.poll_task(tid, attempts=attempts, interval=interval))
        return results

    # ── 续写（Extend）────────────────────────────────────────────────────────

    def submit_extend(self, custom_id: str, *,
                      prompt: str = "", title: str = "",
                      model: str = DEFAULT_MV) -> list[str]:
        """续写/延长已有音乐。返回新任务的 task_ids。"""
        mv = MV_MAP.get(model, model)
        body = {
            "task":              "extend",
            "continue_clip_id":  custom_id,
            "mv":                mv,
            "title":             title,
            "gpt_description_prompt": prompt,
        }
        data = self._post("/api/v1/music/generate", body)
        return [str(tid) for tid in data.get("task_ids", [])]

    # ── 翻唱（Cover）─────────────────────────────────────────────────────────

    def submit_cover(self, custom_id: str, *,
                     tags: str = "", title: str = "",
                     model: str = DEFAULT_MV) -> list[str]:
        """翻唱已有音乐。返回新任务的 task_ids。"""
        mv = MV_MAP.get(model, model)
        body = {
            "task":           "cover",
            "cover_clip_id":  custom_id,
            "prompt":          tags,   # open.suno.cn 翻唱用 prompt 传风格描述
            "mv":             mv,
            "title":          title,
        }
        data = self._post("/api/v1/music/generate", body)
        return [str(tid) for tid in data.get("task_ids", [])]

    # ── 一键生成（提交 + 轮询，阻塞直到完成）───────────────────────────────

    def generate_music(self, prompt: str, *, style: str = "", title: str = "",
                      instrumental: bool = False,
                      model: str = DEFAULT_MV,
                      total_bars: int = 0,
                      humming_duration_secs: float = 0,
                      ) -> dict[str, Any]:
        """提交生成任务并阻塞轮询，直到完成。返回第一首歌的 result。

        当 total_bars > 64 或 humming_duration_secs > 120 时，
        自动启用两步生成（基础生成 → 翻唱）。
        否则为单步生成。
        """
        # 两步生成（DAW 驱动）
        if total_bars > 64 or humming_duration_secs > 120:
            return self._generate_two_step(
                prompt, style=style, title=title,
                model=model, mode="cover",
            )

        # 单步生成
        task_ids = self.submit_generate(
            prompt, style=style, title=title,
            instrumental=instrumental, model=model,
        )
        # 取第一首的结果
        data = self.poll_task(task_ids[0])
        return self._format_result(data, mode="single")

    def _generate_two_step(self, prompt: str, *, style: str = "",
                           title: str = "", model: str = DEFAULT_MV,
                           mode: str = "cover") -> dict[str, Any]:
        """两步生成：先基础生成，再续写/翻唱。"""
        # Step 1: 基础生成
        base_task_ids = self.submit_generate(
            prompt, style=style, title=title, model=model,
        )
        base_data = self.poll_task(base_task_ids[0])
        custom_id = _deep_get(base_data, ["result", "custom_id"])
        if not custom_id:
            # 无法提取 custom_id，返回基础结果
            result = self._format_result(base_data, mode="base_only")
            result["_note"] = "无法提取 custom_id，仅返回基础生成结果"
            return result

        # Step 2: 续写或翻唱
        try:
            if mode == "extend":
                new_task_ids = self.submit_extend(
                    custom_id, prompt=prompt,
                    title=(title or prompt[:30]) + "（续）", model=model,
                )
            else:
                new_task_ids = self.submit_cover(
                    custom_id, tags=style or prompt[:200],
                    title=(title or prompt[:30]) + "（翻唱版）", model=model,
                )
            second_data = self.poll_task(new_task_ids[0])
            result = self._format_result(second_data, mode=mode)
            result["_base_custom_id"] = custom_id
            return result
        except Exception as exc:
            result = self._format_result(base_data, mode=mode)
            result["_step2_error"] = str(exc)
            result["_note"] = f"第二步失败，返回基础结果: {exc}"
            return result

    # ── 结果格式化 ──────────────────────────────────────────────────────────

    @staticmethod
    def _format_result(data: dict[str, Any], *, mode: str) -> dict[str, Any]:
        """将 Suno task data 转换为前端友好的格式。"""
        import json as _json
        import requests as _requests
        from pathlib import Path
        from urllib.parse import urlparse

        # 将原始响应写入文件，方便调试
        debug_dir = Path(__file__).resolve().parent.parent / "data" / "debug"
        debug_dir.mkdir(parents=True, exist_ok=True)
        task_id = data.get("task_id", "unknown")
        debug_file = debug_dir / f"suno_raw_{task_id}.json"
        with open(debug_file, "w", encoding="utf-8") as _f:
            _json.dump(data, _f, ensure_ascii=False, indent=2)
        print(f"[DEBUG] 原始响应已保存到 {debug_file}", flush=True)

        result = data.get("result") or {}
        file_info = result.get("fileInfo") or {}
        clip = result.get("clip") or result   # 不同 API 版本字段名不同

        # 尝试从 clips 数组提取（open.suno.cn 实际返回格式）
        clips = result.get("clips") or []
        if clips and isinstance(clips, list):
            clip = clips[0]  # 取第一首
            print(f"[DEBUG] 从 clips[0] 提取，clip.keys(): {list(clip.keys()) if isinstance(clip, dict) else type(clip)}", flush=True)

        mp3_url = (file_info.get("mp3Url") or
                    clip.get("audio_url") or
                    clip.get("mp3_url") or
                    result.get("mp3Url") or
                    result.get("audio_url") or "")
        print(f"[DEBUG] 提取到 mp3_url: {mp3_url[:200] if mp3_url else '(空)'}", flush=True)

        cover_url = (clip.get("image_url") or
                     clip.get("cover_url") or
                     result.get("image_large_url") or "")
        custom_id = result.get("custom_id") or clip.get("id") or ""
        print(f"[DEBUG] custom_id: {custom_id}", flush=True)

        # 下载音频到本地（Suno CDN URL 需要认证，不能直接给前端）
        local_url = ""
        if mp3_url and custom_id:
            audio_dir = Path(__file__).resolve().parent.parent / "data" / "audio"
            audio_dir.mkdir(parents=True, exist_ok=True)
            local_path = audio_dir / f"suno_{custom_id}.mp3"
            try:
                print(f"[DEBUG] 下载音频到本地: {local_path}", flush=True)
                resp = _requests.get(mp3_url, timeout=120, stream=True)
                resp.raise_for_status()
                with open(local_path, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=8192):
                        if chunk:
                            f.write(chunk)
                local_url = f"/api/audio/suno_{custom_id}.mp3"
                print(f"[DEBUG] 音频已保存到本地: {local_url}", flush=True)
            except Exception as e:
                print(f"[WARN] 下载音频失败: {e}", flush=True)
                # 如果下载失败，仍返回原始 URL（可能 CDN 还能访问）
                local_url = mp3_url

        # 从 result / clip 中提取风格信息
        tags = clip.get("tags") or result.get("tags") or ""
        if isinstance(tags, list):
            tags = ", ".join(tags)
        parsed = _parse_style_text(tags or "")

        return {
            "success":       True,
            "mode":          mode,
            "task_id":       data.get("task_id", ""),
            "custom_id":     custom_id,
            "title":         clip.get("title") or result.get("title") or "",
            "mp3_url":       local_url or mp3_url,
            "audio_url":     local_url or mp3_url,
            "cover_url":     cover_url,
            "duration_secs": clip.get("duration") or result.get("duration") or 0,
            "genre":         parsed["genre"],
            "bpm":           parsed["bpm"],
            "key":           parsed["key"],
            "mood":          parsed["mood"],
            "tags":          tags,
            "raw":           data,    # 保留原始数据供调试
        }

    # ── 积分查询 ────────────────────────────────────────────────────────────

    def get_balance(self) -> int:
        """查询剩余积分。"""
        data = self._get("/api/v1/points/balance")
        return data.get("remaining_points", 0)

    # ── 音频分析（兼容旧接口）────────────────────────────────────────────────

    def analyze_audio_file(
        self, file_path: str, title: str = "",
        public_base_url: str | None = None,
    ) -> dict[str, Any]:
        """上传参考音频并让 Suno 返回风格分析。"""
        import base64
        filename = os.path.basename(file_path)
        with open(file_path, "rb") as f:
            b64 = base64.b64encode(f.read()).decode()
        data_url = f"data:audio/mpeg;base64,{b64}"
        try:
            data = self._post("/api/v1/music/upload", {"audio_url": data_url, "title": title})
            tags = data.get("tags", "")
            parsed = _parse_style_text(str(tags))
            return {
                "provider": "suno", "source": "upload",
                "title": data.get("title", title),
                "genre": parsed["genre"], "bpm": parsed["bpm"],
                "key": parsed["key"], "mood": parsed["mood"],
                "audio_url": data.get("audio_url", ""),
                "raw": data,
            }
        except Exception:
            return self._fallback_analysis(title=title, author="",
                description="", duration_seconds=0,
                note="Suno 上传分析失败，已回退到元数据推断")

    def analyze_with_metadata(
        self, *, title: str, author: str = "",
        description: str = "", duration_seconds: int = 0,
        audio_file: str | None = None,
        public_base_url: str | None = None,
    ) -> dict[str, Any]:
        """综合元数据分析 + Suno 上传分析。"""
        if audio_file and os.path.exists(audio_file):
            try:
                return self.analyze_audio_file(audio_file, title=title, public_base_url=public_base_url)
            except Exception as e:
                return self._fallback_analysis(
                    title=title, author=author, description=description,
                    duration_seconds=duration_seconds, note=f"Suno 上传失败: {e}")
        return self._fallback_analysis(
            title=title, author=author, description=description,
            duration_seconds=duration_seconds, note="未找到本地音频文件")

    def analyze_missing_fields(
        self, *, title: str, author: str = "",
        description: str = "", audio_file: str | None = None,
        public_base_url: str | None = None,
        missing_fields: list[str] | None = None,
    ) -> dict[str, Any]:
        """补充分析缺失的字段（genre / bpm / key / mood）。"""
        result: dict = {"filled": {}, "source": "", "note": ""}
        missing = set(missing_fields or [])
        if not missing:
            result["source"] = "none"; result["note"] = "无缺失字段"
            return result

        # 尝试 Suno 上传分析
        if audio_file and os.path.exists(audio_file):
            try:
                analysis = self.analyze_audio_file(audio_file, title=title, public_base_url=public_base_url)
                result["source"] = "suno_upload"
                field_map = {"genre": analysis.get("genre"), "bpm": analysis.get("bpm"),
                           "key": analysis.get("key"), "mood": analysis.get("mood")}
                for f in list(missing):
                    val = field_map.get(f, "")
                    if val and str(val).strip():
                        result["filled"][f] = str(val).strip()
                        missing.discard(f)
            except Exception as e:
                result["note"] += f"Suno 上传失败: {e}; "

        # 文本推断回退
        if missing:
            merged = " ".join(p for p in [title, author, description] if p)
            parsed = _parse_style_text(merged)
            field_map = {"genre": parsed["genre"], "bpm": parsed["bpm"],
                       "key": parsed["key"], "mood": parsed["mood"]}
            for f in list(missing):
                val = field_map.get(f, "")
                if val and str(val).strip():
                    result["filled"][f] = str(val).strip()
            if not result["source"]:
                result["source"] = "text_inference"
        return result

    def extend_audio(self, audio_url: str, *, prompt: str = "",
                     style: str = "", duration: int = 60) -> dict[str, Any]:
        """续写/扩展已有音频（兼容旧接口：先上传→获取 custom_id→延长）。"""
        try:
            data = self._post("/api/v1/music/upload", {"audio_url": audio_url})
            custom_id = data.get("custom_id") or (data.get("clip") or {}).get("id")
            if not custom_id:
                raise RuntimeError("上传后未获取到 custom_id")
            tid = self.submit_extend(custom_id, prompt=prompt, title=prompt[:40])[0]
            task_data = self.poll_task(tid)
            return self._format_result(task_data, mode="extend")
        except Exception as exc:
            raise RuntimeError(f"Suno 续写失败: {exc}")

    @staticmethod
    def _fallback_analysis(*, title: str, author: str, description: str,
                           duration_seconds: int, note: str) -> dict[str, Any]:
        merged = " ".join(p for p in [title, author, description] if p)
        parsed = _parse_style_text(merged)
        return {
            "provider": "metadata_fallback",
            "source": "title_description",
            "title": title,
            "duration_seconds": duration_seconds or None,
            "style_summary": description or f"基于标题推断：{title}",
            "genre": parsed["genre"],
            "bpm": parsed["bpm"],
            "key": parsed["key"],
            "mood": parsed["mood"],
            "instrumentation": parsed["instrumentation"],
            "chord_progression": parsed["chord_progression"],
            "tags": parsed["tags"],
            "note": note,
        }
