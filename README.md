# 灵感站 (Inspiration Station) — AI 驱动的旋律创作工具

一个集成 **B 站伴奏库搜索**、**Suno AI 音乐生成**、**钢琴卷帘窗 DAW**、**哼唱转 MIDI** 和 **和弦分析** 的全栈 Web 应用。面向音乐创作者，一站式完成"找 Beat → 编旋律 → AI 生成 → 分析打磨"的创作闭环。

## 功能总览

| 模块 | 能力 | 技术实现 |
|------|------|---------|
| **B 站伴奏爬取** | 多关键词批量搜索/爬取伴奏视频，支持音频下载 | `bilibili-api-python` + `yt-dlp` 免登录下载 |
| **Suno AI 生成** | 灵感模式生成、自定义歌词、延长 (Extend)、翻唱 (Cover) | `open.suno.cn` 官方 HTTP API（V3-V5.5 全模型） |
| **Suno 音频分析** | 上传参考音频获取风格/BPM/调性/情绪标签 | Suno Upload API + 本地 librosa 回退 |
| **钢琴卷帘窗 DAW** | Logic 风格 MIDI 编辑：绘制/拖拽/删除音符，BPM/量化/音色切换 | Canvas + Web Audio API |
| **哼唱录音** | 浏览器录音 → 后端 ffmpeg + librosa PYIN 基频检测 → MIDI 音符 | `MediaRecorder` + `librosa.pyin` |
| **和弦分析** | Chroma CQT 特征 + 和弦模板匹配，支持 24 种和弦类型 | `librosa.chroma_cqt` + 余弦相似度 |
| **实时进度** | Suno 异步生成 + 后端任务状态轮询，前端实时进度条 | Flask 后台线程 + 前端 2.5s 轮询 |

## 项目结构

```
bilibili-beats/
├── server/
│   ├── app.py                 # Flask 主服务（API 路由 + Suno 异步任务管理）
│   ├── bilibili_service.py    # B 站搜索、爬取、音频下载（多策略回退）
│   ├── suno_service.py        # Suno API 封装（生成/查询/续写/翻唱/分析）
│   ├── audio_analysis.py      # 哼唱音频分析 → MIDI 音符序列
│   └── chord_analyzer.py      # Chroma 和弦识别 + BPM/Key 本地检测
├── web/
│   ├── index.html             # 主页面（灵感站 + DAW 弹窗 + 视频嵌入）
│   ├── app.js                 # 主控逻辑（搜索/分析/Suno 生成/实时进度）
│   ├── daw.js                 # DAW 钢琴卷帘窗编辑器
│   ├── record.js              # 浏览器录音 + 上传哼唱分析
│   ├── styles.css             # 全局样式
│   ├── audio-test.html        # 浏览器音频输出测试页
│   └── test-tone.html         # Web Audio API 测试音调页
├── data/
│   ├── audio/                 # 下载的 B 站音频缓存
│   ├── cache/                 # 搜索/分析结果 JSON 缓存
│   └── sample_beats.json      # 示例伴奏数据（离线回退）
├── requirements.txt           # Python 依赖
├── start.sh                   # 一键启动脚本
├── .env.example               # 环境变量模板
└── README.md                  # 本文件
```

## 快速启动

### 前置依赖

- Python 3.9+
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)（用于免登录下载 B 站音频）
- [ffmpeg](https://ffmpeg.org/)（用于音频格式转换）

```bash
# macOS 安装 ffmpeg 和 yt-dlp
brew install ffmpeg yt-dlp
```

### 启动服务

```bash
cd bilibili-beats
chmod +x start.sh
./start.sh
```

浏览器打开：**http://localhost:8899**

### 配置 Suno API Key

两种方式：

1. **环境变量**：复制 `.env.example` 为 `.env`，填写 `SUNO_API_KEY`
2. **页面填写**：在左侧搜索面板的 API Key 输入框中填写（优先级更高）

获取 API Key：https://open.suno.cn

## API 接口

### B 站相关

| 接口 | 方法 | 参数 | 说明 |
|------|------|------|------|
| `/api/bilibili/search` | GET | `q` 关键词, `page` 页码 | 搜索 B 站视频 |
| `/api/bilibili/crawl` | GET | `pages` 爬取页数, `keyword` 可选过滤 | 批量爬取默认关键词 |
| `/api/bilibili/audio/<bvid>` | GET | — | 获取/下载视频音频流 |
| `/api/audio/<filename>` | GET | — | 提供本地音频文件 |

### Suno 相关

| 接口 | 方法 | 参数 | 说明 |
|------|------|------|------|
| `/api/suno/analyze` | POST | `bvid`, `api_key` | 下载音频并调用 Suno 分析风格 |
| `/api/suno/analyze-supplement` | POST | `bvid`, `missing_fields` | 补充缺失字段（Suno → librosa → 文本推断） |
| `/api/suno/generate` | POST | `prompt`, `api_key`, `style`, `title`, `instrumental`, `total_bars`, `humming_duration_secs` | 异步提交生成任务，返回 `task_id` |
| `/api/suno/task/<task_id>` | GET | `api_key` (可选) | 查询任务进度/结果 |
| `/api/suno/extend` | POST | `audio_url`, `prompt`, `api_key` | 续写/扩展已有音乐 |

### 音频分析

| 接口 | 方法 | 参数 | 说明 |
|------|------|------|------|
| `/api/audio/hum-to-midi` | POST | multipart `audio` + `bpm` | 哼唱录音 → MIDI 音符数组 |
| `/api/audio/chords/<bvid>` | GET | `refresh` | 和弦分析（chroma + 模板匹配） |
| `/api/health` | GET | — | 健康检查 |

### Suno 生成请求示例

```bash
# 单步生成
curl -X POST http://localhost:8899/api/suno/generate \
  -H "Content-Type: application/json" \
  -d '{"prompt":"轻松的流行音乐，钢琴为主","api_key":"你的Key"}'

# 响应：{"task_id": "uuid-xxx", "status": "pending"}

# 轮询进度
curl http://localhost:8899/api/suno/task/uuid-xxx
```

## Suno 生成模式

### 常规模式（仅 prompt）
直接提交灵感描述，单步生成 2 首歌曲。

### DAW 驱动模式（传入 total_bars / humming_duration_secs）
- **≤ 64 小节 & ≤ 120 秒哼唱** → 延长模式（基础生成 → Extend）
- **> 64 小节 或 > 120 秒** → 翻唱模式（基础生成 → Cover）

两步生成的优势：将 DAW 中的音符转成音频，用 Suno 在已有结构上继续创作，保持旋律连贯性。

## 和弦分析说明

`chord_analyzer.py` 使用纯 Python / librosa / numpy 实现，无需额外模型：

1. **CQT Chromagram**：`librosa.feature.chroma_cqt` 提取 12 维半音特征
2. **模板匹配**：84 种和弦模板（大三/小三/属七/小七/大七/减/增 × 12 调）
3. **余弦相似度**：每帧 chroma 向量与模板库匹配
4. **后处理**：中值滤波平滑 → 合并相邻 → 过滤 < 0.5s 短和弦
5. **BPM/Key 检测**：`librosa.beat.beat_track` + Krumhansl-Kessler 调性轮廓

精度：流行/伴奏音乐约 80-85%。

## 哼唱转 MIDI 流程

```
浏览器录音 (MediaRecorder)
  → POST /api/audio/hum-to-midi
  → 后端自动检测格式 (WebM/MP4/OGG/WAV)
  → ffmpeg 转 WAV (44100Hz, mono)
  → librosa.pyin 基频检测 (C3-C6)
  → 音符量化 (插值填充 → MIDI 映射 → beat 对齐)
  → 返回 [{startBeat, length, pitch}, ...]
```

回退方案：若 librosa 未安装，降级为基于音量的简单分段。

## 数据缓存策略

- 爬取结果缓存：`data/cache/crawl_*.json`（24 小时过期）
- 分析结果缓存：`data/cache/analysis_*.json`（`?refresh=1` 强制刷新）
- 和弦分析缓存：`data/cache/chords_*.json`
- 音频下载：`data/audio/*.m4a`（持久化，避免重复下载）

## 技术栈

| 层 | 技术 |
|----|------|
| 后端框架 | Flask 3.x + Flask-CORS |
| B 站 API | `bilibili-api-python` 17.x + yt-dlp |
| Suno API | `open.suno.cn` HTTP REST API |
| 音频分析 | librosa 0.10 + numpy + scipy |
| 音频处理 | ffmpeg (格式转换) |
| 前端 | 原生 HTML/CSS/JS + Canvas + Web Audio API |
| DAW | Canvas 钢琴卷帘窗 + Tone.js 风格合成器 |

## 开发

### 修改默认爬取关键词

编辑 `server/bilibili_service.py` 中的 `DEFAULT_KEYWORDS` 列表。

### 调整 Suno 模型版本

`server/suno_service.py` 中的 `MV_MAP` 字典，支持 V3 / V3.5 / V4 / V5 / V5.5。

### 添加新的分析字段

1. 后端：在 `suno_service.py` 的 `_parse_style_text()` 或 `_format_result()` 中扩展
2. 前端：在 `app.js` 的 `renderAnalysis()` 中添加展示逻辑

### 扩展和弦类型

`chord_analyzer.py` 中的 `_CHORD_TEMPLATES` 字典，添加新的音程序列即可。

## 与 Suno MCP 的关系

在 Cursor IDE 中通过 `user-suno` MCP 可直接调用 Suno。本项目面向 WorkBuddy / 浏览器场景，通过 `open.suno.cn` HTTP API 在后端实现同等能力。

## 注意事项

- B 站音频优先通过 `yt-dlp` 免登录下载；若失败则尝试 B 站 API（需 Cookie）/ 匿名 playurl 接口
- Suno API 需要有效的 API Key，请从 https://open.suno.cn 获取
- 和弦分析需要 librosa + scipy 已安装
- 数据目录 `data/audio` 和 `data/cache` 建议加入 `.gitignore`
- 若 Suno 上传分析失败，会自动回退到标题/简介文本推断
- 每个 Suno 生成任务消耗对应积分，请在 open.suno.cn 后台查看余额

## License

MIT
