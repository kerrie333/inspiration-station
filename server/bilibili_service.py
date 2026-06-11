"""Bilibili 伴奏搜索与音频解析 — 使用 bilibili-api-python 库。"""

from __future__ import annotations

import asyncio
import os
import re
from pathlib import Path
from typing import Any

from bilibili_api import search, video, Credential

# 如无登录凭证，部分接口可能受限；可留空使用匿名访问
_CRED = None  # 如有 SESSDATA / bili_jct，可在此构造 Credential

DEFAULT_KEYWORDS = [
    # 主流风格
    "type beat 伴奏",
    "free beat 伴奏",
    "hip hop beat 伴奏",
    "R&B beat 伴奏",
    "pop beat 伴奏",
    "trap beat 伴奏",
    "drill beat 伴奏",
    "lofi beat 伴奏",
    "jazz beat 伴奏",
    "soul beat 伴奏",
    # 中文风格
    "说唱 伴奏",
    "古风 伴奏",
    "电子 伴奏",
    "house beat 伴奏",
    "techno beat 伴奏",
    "afrobeat 伴奏",
    "reggaeton 伴奏",
    "phonk beat 伴奏",
    "boombap 伴奏",
    "funk beat 伴奏",
    "disco beat 伴奏",
    # 情绪/用途
    "sad beat 伴奏",
    "chill beat 伴奏",
    "happy beat 伴奏",
    "dark beat 伴奏",
    "romantic beat 伴奏",
    "workout beat 伴奏",
    "study beat 伴奏",
    "gaming beat 伴奏",
]


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", "", text)


def _format_duration(seconds: int) -> str:
    m, s = divmod(max(0, seconds), 60)
    return f"{m:02d}:{s:02d}"


class BilibiliService:
    """封装 B 站搜索 + 视频信息 + 音频流下载。"""

    def __init__(self, credential: Credential | None = None) -> None:
        self._cred = credential or _CRED

    # ── 搜索视频 ──────────────────────────────────────────────
    def search_videos(
        self,
        keyword: str,
        page: int = 1,
        page_size: int = 20,
    ) -> list[dict[str, Any]]:
        """调用 B 站搜索接口，返回归一化的视频元数据。"""
        try:
            loop = asyncio.get_event_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        # bilibili-api-python 的 search.search_by_type 是异步的
        from bilibili_api.search import search_by_type, SearchObjectType

        coro = search_by_type(
            keyword=keyword,
            search_type=SearchObjectType.VIDEO,
            order_type=SearchObjectType.VIDEO,
            page=page,
        )
        if loop.is_running():
            import concurrent.futures

            with concurrent.futures.ThreadPoolExecutor() as executor:
                future = executor.submit(asyncio.run, coro)
                result = future.result(timeout=30)
        else:
            result = loop.run_until_complete(coro)

        items: list[dict[str, Any]] = []
        for entry in result.get("result") or []:
            bvid = entry.get("bvid") or ""
            if not bvid:
                continue
            duration_raw = entry.get("duration") or "0"
            # duration 可能是 "2:55" 格式字符串，也可能是整数秒
            if isinstance(duration_raw, (int, float)):
                duration_sec = int(duration_raw)
            else:
                parts = str(duration_raw).split(":")
                if len(parts) == 2:
                    duration_sec = int(parts[0]) * 60 + int(parts[1])
                elif len(parts) == 3:
                    duration_sec = int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
                else:
                    duration_sec = 0
            items.append(
                {
                    "bvid": bvid,
                    "aid": entry.get("aid"),
                    "title": _strip_html(entry.get("title") or ""),
                    "author": entry.get("author") or "",
                    "description": _strip_html(entry.get("description") or ""),
                    "cover": (entry.get("pic") or "").replace("http://", "https://"),
                    "duration": _format_duration(duration_sec),
                    "duration_seconds": duration_sec,
                    "play": int(entry.get("play") or 0),
                    "keyword": keyword,
                    "source_url": f"https://www.bilibili.com/video/{bvid}",
                }
            )
        return items

    # ── 批量爬取 ─────────────────────────────────────────────
    def crawl_default_beats(self, pages: int = 3) -> list[dict[str, Any]]:
        seen: set[str] = set()
        beats: list[dict[str, Any]] = []
        per_page = 20
        for keyword in DEFAULT_KEYWORDS:
            for p in range(1, pages + 1):
                for item in self.search_videos(keyword, page=p, page_size=per_page):
                    if item["bvid"] in seen:
                        continue
                    seen.add(item["bvid"])
                    beats.append(item)
        return beats

    def crawl_keyword(self, keyword: str, pages: int = 3) -> list[dict[str, Any]]:
        seen: set[str] = set()
        beats: list[dict[str, Any]] = []
        per_page = 20
        for p in range(1, pages + 1):
            for item in self.search_videos(keyword, page=p, page_size=per_page):
                if item["bvid"] in seen:
                    continue
                seen.add(item["bvid"])
                beats.append(item)
        return beats

    # ── 视频详情 ──────────────────────────────────────────────
    def get_video_info(self, bvid: str) -> dict[str, Any]:
        try:
            loop = asyncio.get_event_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        v = video.Video(bvid=bvid, credential=self._cred)

        if loop.is_running():
            import concurrent.futures

            with concurrent.futures.ThreadPoolExecutor() as executor:
                future = executor.submit(asyncio.run, v.get_info())
                info = future.result(timeout=30)
        else:
            info = loop.run_until_complete(v.get_info())

        return {
            "bvid": bvid,
            "aid": info.get("aid"),
            "cid": (info.get("pages") or [{}])[0].get("cid"),
            "title": info.get("title", ""),
            "author": info.get("owner", {}).get("name", ""),
            "description": info.get("desc", ""),
            "cover": (info.get("pic") or "").replace("http://", "https://"),
            "duration_seconds": (info.get("pages") or [{}])[0].get("duration", 0),
            "source_url": f"https://www.bilibili.com/video/{bvid}",
        }

    # ── 音频流 ────────────────────────────────────────────────
    def get_audio_stream(self, bvid: str) -> dict[str, Any]:
        info = self.get_video_info(bvid)
        try:
            loop = asyncio.get_event_loop()
        except RuntimeError:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        v = video.Video(bvid=bvid, credential=self._cred)

        if loop.is_running():
            import concurrent.futures

            with concurrent.futures.ThreadPoolExecutor() as executor:
                future = executor.submit(asyncio.run, v.get_download_url(0))
                dl_info = future.result(timeout=30)
        else:
            dl_info = loop.run_until_complete(v.get_download_url(0))

        audio_url = None
        if isinstance(dl_info, dict):
            audio_url = dl_info.get("audio", {}).get("url")
        if not audio_url and isinstance(dl_info, list):
            for entry in dl_info:
                if isinstance(entry, dict) and entry.get("audio"):
                    audio_url = entry["audio"].get("url")
                    break

        if not audio_url:
            raise RuntimeError("无法获取音频下载地址")

        return {
            **info,
            "audio_url": audio_url,
            "mime_type": "audio/mp4",
        }

    def download_audio(self, bvid: str, target_path: str) -> str:
        """尝试通过登录凭证下载音频。失败则抛出异常。"""
        import requests

        stream = self.get_audio_stream(bvid)
        audio_url = stream["audio_url"]
        if not audio_url:
            raise RuntimeError("音频地址为空")

        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/120.0.0.0 Safari/537.36"
            ),
            "Referer": "https://www.bilibili.com",
        }
        with requests.get(audio_url, headers=headers, stream=True, timeout=60) as resp:
            resp.raise_for_status()
            with open(target_path, "wb") as fp:
                for chunk in resp.iter_content(chunk_size=1024 * 256):
                    if chunk:
                        fp.write(chunk)
        return target_path

    def download_audio_anonymous(self, bvid: str, target_path: str) -> str:
        """使用 yt-dlp 免登录下载 B 站音频（公开视频可用）。"""
        import subprocess

        url = f"https://www.bilibili.com/video/{bvid}"
        # yt-dlp 提取音频为 m4a，无需登录
        cmd = [
            "yt-dlp",
            "-f", "bestaudio[ext=m4a]/bestaudio",
            "--extract-audio",
            "--audio-format", "m4a",
            "-o", target_path,
            "--no-playlist",
            "--no-check-certificate",
            "--socket-timeout", "30",
            url,
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if result.returncode != 0 or not os.path.exists(target_path):
            # 部分视频可能输出不同扩展名
            alt_path = target_path.replace(".m4a", ".mp3")
            if os.path.exists(alt_path):
                import shutil
                shutil.move(alt_path, target_path)
            else:
                stderr = result.stderr[-300:] if result.stderr else "unknown error"
                raise RuntimeError(f"yt-dlp 下载失败: {stderr}")
        return target_path

    def try_download_audio(self, bvid: str, target_path: str) -> str | None:
        """尝试多种方式下载音频，返回路径或 None。"""
        # 方式 1: yt-dlp（免登录，适用于多数公开视频）
        try:
            return self.download_audio_anonymous(bvid, target_path)
        except Exception as e1:
            pass

        # 方式 2: B 站 API（需登录凭证）
        if self._cred:
            try:
                return self.download_audio(bvid, target_path)
            except Exception as e2:
                pass

        # 方式 3: 尝试 B 站匿名 playurl API
        try:
            info = self.get_video_info(bvid)
            cid = info.get("cid")
            if cid:
                import requests
                playurl_api = (
                    f"https://api.bilibili.com/x/player/playurl"
                    f"?bvid={bvid}&cid={cid}&fnval=16&qn=0&fourk=1"
                )
                resp = requests.get(playurl_api, headers={
                    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                    "Referer": "https://www.bilibili.com",
                }, timeout=15)
                data = resp.json()
                dash = data.get("data", {}).get("dash", {})
                audios = dash.get("audio", [])
                if audios:
                    audio_url = audios[0].get("baseUrl") or audios[0].get("base_url")
                    if audio_url:
                        with requests.get(audio_url, headers={
                            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
                            "Referer": "https://www.bilibili.com",
                        }, stream=True, timeout=60) as ar:
                            ar.raise_for_status()
                            with open(target_path, "wb") as fp:
                                for chunk in ar.iter_content(chunk_size=256 * 1024):
                                    if chunk:
                                        fp.write(chunk)
                        if os.path.getsize(target_path) > 1000:
                            return target_path
        except Exception:
            pass

        return None
