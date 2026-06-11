/* app.js — 主控逻辑：灵感站 + DAW Popup + 视频嵌入播放 + 和弦分析 + Suno 生成 */

const API_BASE = window.location.origin;

const state = {
  tracks: [],
  filteredTracks: [],
  displayedCount: 0,
  pageSize: 12,
  selectedBvid: null,
  analyzingBvid: null,
  searchPages: 3,
  explorePages: 3,
};

const els = {};

function cacheEls() {
  els.apiKey = document.getElementById("apiKey");
  els.saveKeyBtn = document.getElementById("saveKeyBtn");
  els.searchInput = document.getElementById("searchInput");
  els.searchBtn = document.getElementById("searchBtn");
  els.searchPages = document.getElementById("searchPages");
  els.exploreBtn = document.getElementById("exploreBtn");
  els.explorePages = document.getElementById("explorePages");
  els.statusBar = document.getElementById("statusBar");
  els.trackList = document.getElementById("trackList");
  els.loadMoreWrap = document.getElementById("loadMoreWrap");
  els.loadMoreBtn = document.getElementById("loadMoreBtn");
  els.pageInfo = document.getElementById("pageInfo");
  els.analysisEmpty = document.getElementById("analysisEmpty");
  els.analysisContent = document.getElementById("analysisContent");
  els.analysisTitle = document.getElementById("analysisTitle");
  els.analysisCoverContainer = document.getElementById("analysisCoverContainer");
  els.analysisAudio = document.getElementById("analysisAudio");
  els.analysisMeta = document.getElementById("analysisMeta");
  els.analysisSummary = document.getElementById("analysisSummary");
  els.analysisChords = document.getElementById("analysisChords");
  els.analysisTags = document.getElementById("analysisTags");
  els.analysisActions = document.getElementById("analysisActions");
  els.analysisRaw = document.getElementById("analysisRaw");
  els.closeAnalysisBtn = document.getElementById("closeAnalysisBtn");
  els.loadToDawBtn = document.getElementById("loadToDawBtn");
  els.analyzeChordsBtn = document.getElementById("analyzeChordsBtn");
  els.toggleSidebarBtn = document.getElementById("toggleSidebarBtn");

  // DAW popup
  els.openDawBtn = document.getElementById("openDawBtn");
  els.closeDawBtn = document.getElementById("closeDawBtn");
  els.dawModal = document.getElementById("dawModal");
  els.dawOverlay = document.getElementById("dawOverlay");
  els.dawModalRecordBtn = document.getElementById("dawModalRecordBtn");

  // 视频嵌入播放器
  els.videoEmbedArea = document.getElementById("videoEmbedArea");
  els.videoIframe = document.getElementById("videoIframe");
  els.embedTitle = document.getElementById("embedTitle");
  els.closeEmbedBtn = document.getElementById("closeEmbedBtn");

  // Suno 生成浮窗
  els.sunoModal = document.getElementById("sunoModal");
  els.sunoPrompt = document.getElementById("sunoPrompt");
  els.sunoStyle = document.getElementById("sunoStyle");
  els.sunoInstrumental = document.getElementById("sunoInstrumental");
  els.sunoGenerateBtn = document.getElementById("sunoGenerateBtn");
  els.sunoProgress = document.getElementById("sunoProgress");
  els.sunoProgressFill = document.getElementById("sunoProgressFill");
  els.sunoStatus = document.getElementById("sunoStatus");
  els.sunoResult = document.getElementById("sunoResult");
  els.sunoAudio = document.getElementById("sunoAudio");
  els.sunoDownload = document.getElementById("sunoDownload");
  els.sunoCloseBtn = document.getElementById("sunoCloseBtn");
  els.sunoDawHint = document.getElementById("sunoDawHint");
  els.sunoUseDawBtn = document.getElementById("sunoUseDawBtn");
  els.sunoDawNoteCount = document.getElementById("sunoDawNoteCount");

  // AI 创作结果面板
  els.sunoResultsPanel = document.getElementById("sunoResultsPanel");
  els.sunoResultsList = document.getElementById("sunoResultsList");
  els.clearSunoResultsBtn = document.getElementById("clearSunoResultsBtn");
}

// ─── DAW 弹窗控制 ───
function openDaw() {
  if (els.dawModal) els.dawModal.classList.remove("hidden");
  setTimeout(function () {
    if (window.DAW && typeof window.DAW.resize === "function") {
      window.DAW.resize();
    }
  }, 100);
}

function closeDaw() {
  if (window.DAW && typeof window.DAW.stop === "function") {
    window.DAW.stop();
  }
  if (els.dawModal) els.dawModal.classList.add("hidden");
}

function bindDawPopup() {
  if (els.openDawBtn) {
    els.openDawBtn.addEventListener("click", openDaw);
  }
  if (els.closeDawBtn) {
    els.closeDawBtn.addEventListener("click", closeDaw);
  }
  if (els.dawOverlay) {
    els.dawOverlay.addEventListener("click", closeDaw);
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && els.dawModal && !els.dawModal.classList.contains("hidden")) {
      closeDaw();
    }
  });
  if (els.dawModalRecordBtn) {
    els.dawModalRecordBtn.addEventListener("click", function () {
      if (window.REC) {
        window.REC.open();
      }
    });
  }
}

// ─── 视频嵌入播放器 ───
function playVideoEmbed(bvid, title) {
  if (els.videoIframe && els.videoEmbedArea) {
    els.videoIframe.src = "https://player.bilibili.com/player.html?bvid=" + bvid + "&page=1&high_quality=1&autoplay=1";
    els.videoEmbedArea.classList.remove("hidden");
    if (els.embedTitle) {
      els.embedTitle.textContent = "▶ 正在播放：" + (title || bvid);
    }
  }
}

function closeVideoEmbed() {
  if (els.videoIframe) {
    els.videoIframe.src = "";
  }
  if (els.videoEmbedArea) {
    els.videoEmbedArea.classList.add("hidden");
  }
}

function bindVideoEmbed() {
  if (els.closeEmbedBtn) {
    els.closeEmbedBtn.addEventListener("click", closeVideoEmbed);
  }
}

// ─── 音频代理工具 ───
function _proxyAudioUrl(rawUrl) {
  if (!rawUrl) return rawUrl;
  // 本地音频（已是我们的接口）直接返回
  if (rawUrl.startsWith("/") || rawUrl.startsWith(API_BASE)) return rawUrl;
  // 远程 URL（Suno CDN 等）走播放代理，解决跨域加载问题
  return API_BASE + "/api/suno/stream?url=" + encodeURIComponent(rawUrl);
}

// ─── Suno 音乐生成浮窗 ───
window.openSunoGenerate = function () {
  if (els.sunoModal) {
    els.sunoModal.classList.remove("hidden");
    if (els.sunoPrompt) els.sunoPrompt.focus();
  }

  // 检测 DAW 中是否有音符
  if (els.sunoDawHint) {
    var hasNotes = window.DAW && window.DAW.state && window.DAW.state.notes && window.DAW.state.notes.length > 0;
    if (hasNotes) {
      var summary = window.DAW.getNotesSummary();
      var totalBars = summary ? summary.totalBars : 0;
      var hummingSecs = window.REC && window.REC._lastHummingDuration ? window.REC._lastHummingDuration : 0;

      // 选择模式
      var useCover = (totalBars > 64) || (hummingSecs > 120);
      var modeName = useCover ? "翻唱模式 (Cover)" : "延长模式 (Extend/扩写)";
      var modeIcon = useCover ? "🔄" : "➡️";
      var modeHint = (totalBars > 0 ? "DAW " + totalBars + " 小节" : "") +
        (hummingSecs > 0 ? (totalBars > 0 ? " + " : "") + "哼唱 " + hummingSecs.toFixed(0) + " 秒" : "");

      if (els.sunoDawNoteCount) {
        els.sunoDawNoteCount.innerHTML =
          'DAW 中已有 <b>' + summary.noteCount + '</b> 个音符（' + totalBars + ' 小节）<br>' +
          '<span style="color:#a78bfa">将使用 <b>' + modeIcon + ' ' + modeName + '</b></span>' +
          (modeHint ? '<br><small>' + modeHint + '</small>' : '') +
          '<br><small>规则：≤64小节 & ≤2分钟哼唱 → 延长 | >64小节 或 >2分钟 → 翻唱</small>';
      }
      els.sunoDawHint.classList.remove("hidden");
    } else {
      els.sunoDawHint.classList.add("hidden");
    }
  }
};

function closeSunoModal() {
  if (els.sunoModal) els.sunoModal.classList.add("hidden");
  if (els.sunoProgress) els.sunoProgress.classList.add("hidden");
  if (els.sunoResult) els.sunoResult.classList.add("hidden");
  // 恢复生成按钮
  if (els.sunoGenerateBtn) {
    els.sunoGenerateBtn.disabled = false;
    els.sunoGenerateBtn.textContent = "🎵 生成音乐";
  }
}

function bindSunoModal() {
  if (els.sunoCloseBtn) {
    els.sunoCloseBtn.addEventListener("click", closeSunoModal);
  }
  if (els.sunoGenerateBtn) {
    els.sunoGenerateBtn.addEventListener("click", startSunoGenerate);
  }
  if (els.sunoUseDawBtn) {
    els.sunoUseDawBtn.addEventListener("click", function () {
      if (!window.DAW || !window.DAW.getNotesSummary) return;
      var summary = window.DAW.getNotesSummary();
      if (!summary) return;
      if (els.sunoPrompt) {
        els.sunoPrompt.value = summary.prompt;
      }
      if (els.sunoStyle && !els.sunoStyle.value) {
        var inst = summary.instrument || "piano";
        els.sunoStyle.value = inst + ", " + summary.bpm + "bpm";
      }
      if (els.sunoDawHint) els.sunoDawHint.classList.add("hidden");
      setStatus("已加载 DAW 音符描述到生成提示");
    });
  }
  if (els.clearSunoResultsBtn) {
    els.clearSunoResultsBtn.addEventListener("click", function () {
      if (els.sunoResultsList) els.sunoResultsList.innerHTML = '<p class="hint">Suno 生成的音乐将显示在这里</p>';
      if (els.sunoResultsPanel) els.sunoResultsPanel.classList.add("hidden");
    });
  }
}

async function startSunoGenerate() {
  const prompt = els.sunoPrompt ? els.sunoPrompt.value.trim() : "";
  if (!prompt) {
    setStatus("请输入音乐描述", true);
    return;
  }
  const apiKey = getApiKey();
  if (!apiKey) {
    setStatus("请先在左侧配置 Suno API Key", true);
    return;
  }

  // 检测 DAW 音符，传递小节数和哼唱时长
  var totalBars = 0;
  var hummingSecs = 0;
  if (window.DAW && window.DAW.state && window.DAW.state.notes && window.DAW.state.notes.length > 0) {
    var summary = window.DAW.getNotesSummary();
    if (summary) totalBars = summary.totalBars || 0;
  }
  if (window.REC && window.REC._lastHummingDuration) {
    hummingSecs = window.REC._lastHummingDuration;
  }

  var modeLabel = "";
  if (totalBars > 0 || hummingSecs > 0) {
    var useCover = (totalBars > 64) || (hummingSecs > 120);
    modeLabel = useCover ? " [翻唱模式]" : " [延长模式]";
  }

  // ── 初始化进度 UI ──
  if (els.sunoProgress) els.sunoProgress.classList.remove("hidden");
  if (els.sunoResult) els.sunoResult.classList.add("hidden");
  if (els.sunoStatus) els.sunoStatus.textContent = "⏳ 正在提交任务" + modeLabel + "...";
  if (els.sunoProgressFill) els.sunoProgressFill.style.width = "5%";

  // 记录开始时间
  var genStartTime = Date.now();

  // ── 禁用生成按钮 ──
  if (els.sunoGenerateBtn) {
    els.sunoGenerateBtn.disabled = true;
    els.sunoGenerateBtn.textContent = "⏳ 生成中...";
  }

  try {
    var body = {
      prompt: prompt,
      style: els.sunoStyle ? els.sunoStyle.value.trim() : "",
      title: prompt.slice(0, 40),
      instrumental: els.sunoInstrumental ? els.sunoInstrumental.checked : false,
      api_key: apiKey,
    };

    if (totalBars > 0) body.total_bars = totalBars;
    if (hummingSecs > 0) body.humming_duration_secs = Math.round(hummingSecs);

    // Step 1：提交任务（立即返回 task_id）
    var submitResp = await fetchJson(API_BASE + "/api/suno/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    var taskId = submitResp.task_id;
    if (!taskId) {
      throw new Error("未获取到任务 ID");
    }

    if (els.sunoStatus) els.sunoStatus.textContent = "任务已提交" + modeLabel + "，等待 Suno 处理...";
    if (els.sunoProgressFill) els.sunoProgressFill.style.width = "10%";

    // Step 2：轮询任务状态
    pollSunoTask(taskId, apiKey, 0, genStartTime, modeLabel);

  } catch (err) {
    // ── 恢复按钮 ──
    if (els.sunoGenerateBtn) {
      els.sunoGenerateBtn.disabled = false;
      els.sunoGenerateBtn.textContent = "🎵 生成音乐";
    }
    setStatus("生成失败：" + err.message, true);
    if (els.sunoProgress) els.sunoProgress.classList.add("hidden");
  }
}

async function pollSunoTask(taskId, apiKey, attempts, genStartTime, modeLabel) {
  attempts = attempts || 0;
  genStartTime = genStartTime || Date.now();
  modeLabel = modeLabel || "";

  // 计算实际等待时间
  var elapsed = Math.floor((Date.now() - genStartTime) / 1000);
  var min = Math.floor(elapsed / 60);
  var sec = elapsed % 60;
  var elapsedStr = min > 0 ? min + "分" + (sec < 10 ? "0" : "") + sec + "秒" : elapsed + "秒";

  if (attempts > 200) {
    // 超时，重置按钮
    if (els.sunoGenerateBtn) {
      els.sunoGenerateBtn.disabled = false;
      els.sunoGenerateBtn.textContent = "🎵 生成音乐";
    }
    setStatus("生成超时（已等待 " + elapsedStr + "），请稍后重试", true);
    if (els.sunoProgress) els.sunoProgress.classList.add("hidden");
    return;
  }

  try {
    var resp = await fetchJson(
      API_BASE + "/api/suno/task/" + encodeURIComponent(taskId) + "?api_key=" + encodeURIComponent(apiKey)
    );

    var status = resp.status || "";
    var message = resp.message || "";
    var progress = resp.progress || 0;
    var step = resp.step || "";

    // 更新进度条
    if (els.sunoProgressFill) {
      // 根据后端返回的 progress，或按次数估算
      var progressPct;
      if (progress > 0) {
        // 使用后端真实的 progress 值
        progressPct = progress;
      } else {
        // 回退：按轮询次数估算（前期快，后期慢）
        if (attempts < 20) {
          progressPct = 5 + attempts * 3;        // 5% → 65%（前 50 秒）
        } else if (attempts < 60) {
          progressPct = 65 + (attempts - 20) * 0.875; // 65% → 100%（之后 100 秒）
        } else {
          progressPct = 95 + (attempts - 60) * 0.1;    // 95% → 99%（超过 2.5 分钟）
        }
      }
      els.sunoProgressFill.style.width = Math.min(progressPct, 99) + "%";
    }

    if (status === "complete") {
      // ── 完成！ ──
      if (els.sunoProgressFill) els.sunoProgressFill.style.width = "100%";
      if (els.sunoStatus) els.sunoStatus.textContent = "✅ 生成完成！耗时 " + elapsedStr;

      // 恢复按钮
      if (els.sunoGenerateBtn) {
        els.sunoGenerateBtn.disabled = false;
        els.sunoGenerateBtn.textContent = "🎵 生成音乐";
      }

      setTimeout(function () {
        if (els.sunoProgress) els.sunoProgress.classList.add("hidden");
        showSunoResult(resp.result || resp);
      }, 500);

    } else if (status === "failed") {
      // ── 失败 ──
      throw new Error(resp.error || resp.message || "生成失败");

    } else {
      // ── 继续轮询 ──
      var displayMsg = message || "处理中";
      if (els.sunoStatus) {
        els.sunoStatus.textContent = "⏳ " + displayMsg + modeLabel + " · 已等待 " + elapsedStr + " · 第 " + (attempts + 1) + " 次检查";
      }
      setTimeout(function () {
        pollSunoTask(taskId, apiKey, attempts + 1, genStartTime, modeLabel);
      }, 2500);
    }

  } catch (err) {
    // 前 3 次失败重试
    if (attempts < 3) {
      setTimeout(function () {
        pollSunoTask(taskId, apiKey, attempts + 1, genStartTime, modeLabel);
      }, 3000);
    } else {
      if (els.sunoGenerateBtn) {
        els.sunoGenerateBtn.disabled = false;
        els.sunoGenerateBtn.textContent = "🎵 生成音乐";
      }
      setStatus("查询任务状态失败：" + err.message, true);
      if (els.sunoProgress) els.sunoProgress.classList.add("hidden");
    }
  }
}

function showSunoResult(resp) {
  const data = resp.data || resp;
  const audioUrl = data.audio_url || data.mp3_url || data.audioUrl || (data.clip && data.clip.audio_url);
  const title = data.title || (data.clip && data.clip.title) || "AI 生成音乐";
  const coverUrl = data.cover_url || data.coverUrl || (data.clip && data.clip.cover_url);

  // 解析模式信息
  var modeInfo = "";
  var modeName = resp._mode || data._mode || "";
  var customId = data.custom_id || data.customId || "";
  if (modeName === "cover") {
    modeInfo = "翻唱模式 · 基于 " + (resp._total_bars || "?") + " 小节 DAW 音符重新演绎";
  } else if (modeName === "extend") {
    modeInfo = "延长模式 · 基于 " + (resp._total_bars || "?") + " 小节 DAW 音符扩写";
  } else if (modeName === "base_only") {
    modeInfo = "基础生成 · " + (resp._note || "");
  }

  // 弹窗内显示结果
  if (els.sunoResult) els.sunoResult.classList.remove("hidden");
  if (audioUrl && els.sunoAudio) {
    // 使用代理播放（解决跨域加载问题）；本地音频直接播放
    els.sunoAudio.src = _proxyAudioUrl(audioUrl);
    els.sunoAudio.classList.remove("hidden");
    // 自动播放
    els.sunoAudio.play().catch(function (e) {
      console.log("[suno] Auto-play blocked by browser, user needs to click play");
    });
  }
  if (audioUrl && els.sunoDownload) {
    els.sunoDownload.href = API_BASE + "/api/suno/download?url=" + encodeURIComponent(audioUrl) + "&title=" + encodeURIComponent(title || "suno_generated");
    els.sunoDownload.download = (title || "suno_generated") + ".mp3";
    els.sunoDownload.classList.remove("hidden");
  }

  // Add to persistent panel
  addSunoResultToPanel(audioUrl, title, modeInfo, customId);
  setStatus("音乐生成完成！已添加到「创作寄存小站」");

  // 不自动关闭弹窗，让用户先听
}

function addSunoResultToPanel(audioUrl, title, modeInfo, customId) {
  if (!els.sunoResultsPanel || !els.sunoResultsList) return;

  // Show panel
  els.sunoResultsPanel.classList.remove("hidden");

  // Clear hint if present
  var hint = els.sunoResultsList.querySelector(".hint");
  if (hint) hint.remove();

  // Create result item
  var item = document.createElement("div");
  item.className = "suno-result-item";
  item.dataset.customId = customId || "";

  var now = new Date();
  var timeStr = now.getHours().toString().padStart(2, "0") + ":" + now.getMinutes().toString().padStart(2, "0");

  var modeBadge = "";
  if (modeInfo) {
    modeBadge = '<span class="result-mode-badge">' + escapeHtml(modeInfo) + '</span>';
  }

  item.innerHTML =
    '<div class="result-title">' + escapeHtml(title || "AI 生成音乐") + '</div>' +
    modeBadge +
    '<div class="result-meta">生成时间: ' + timeStr + '</div>' +
    '<audio controls src="' + _proxyAudioUrl(audioUrl || "") + '"></audio>' +
    '<div class="result-actions">' +
    '<button class="btn small" onclick="window.loadSunoToDaw(\'' + (audioUrl || "") + '\')">加载到 DAW 分析</button>' +
    '<a class="btn small secondary" href="' + API_BASE + '/api/suno/download?url=' + encodeURIComponent(audioUrl || "") + '&title=' + encodeURIComponent(title || "suno_generated") + '" download="' + (title || "suno_generated") + '.mp3">下载</a>' +
    (customId ? '<button class="btn small danger" onclick="window.deleteSunoHistory(\'' + customId + '\')">删除</button>' : '') +
    '</div>';

  // Add at top of list
  els.sunoResultsList.insertBefore(item, els.sunoResultsList.firstChild);

  // Limit to 50 items in DOM (history file keeps up to 200)
  while (els.sunoResultsList.children.length > 50) {
    els.sunoResultsList.lastChild.remove();
  }

  // Save to history API
  if (customId) {
    fetch(API_BASE + "/api/suno/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        custom_id: customId,
        title: title || "AI 生成音乐",
        audio_url: audioUrl || "",
        mode_info: modeInfo || "",
        created_at: new Date().toISOString()
      })
    }).catch(function(e) { console.error("保存历史失败:", e); });
  }
}

window.loadSunoToDaw = function (audioUrl) {
  if (!audioUrl) return;
  setStatus("正在将 AI 生成音乐加载为 DAW 参考...");
  // Open DAW
  if (els.dawModal) els.dawModal.classList.remove("hidden");
  setTimeout(function () {
    if (window.DAW && typeof window.DAW.resize === "function") {
      window.DAW.resize();
    }
    setStatus("已打开 DAW，可在 DAW 中根据 AI 创作的音乐编排旋律");
  }, 300);
};

// ─── 创作寄存小站 历史管理 ───

window.loadSunoHistory = function () {
  fetch(API_BASE + "/api/suno/history")
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (!els.sunoResultsList) return;
      var history = data.history || [];
      if (history.length === 0) {
        els.sunoResultsList.innerHTML = '<p class="hint">暂无生成记录，生成音乐后将自动保存在此</p>';
        return;
      }
      els.sunoResultsList.innerHTML = "";
      history.forEach(function (item) {
        var div = document.createElement("div");
        div.className = "suno-result-item";
        div.dataset.customId = item.custom_id || "";

        var createdAt = item.created_at || "";
        var dateStr = "";
        try {
          var d = new Date(createdAt);
          dateStr = d.toLocaleDateString("zh-CN") + " " + d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
        } catch (e) { /* ignore */ }

        var modeBadge = item.mode_info ? '<span class="result-mode-badge">' + escapeHtml(item.mode_info) + '</span>' : '';
        var audioUrl = item.audio_url || "";

        div.innerHTML =
          '<div class="result-title">' + escapeHtml(item.title || "AI 生成音乐") + '</div>' +
          modeBadge +
          '<div class="result-meta">生成时间: ' + escapeHtml(dateStr) + '</div>' +
          (audioUrl ? '<audio controls src="' + _proxyAudioUrl(audioUrl) + '"></audio>' : '') +
          '<div class="result-actions">' +
          (audioUrl ? '<button class="btn small" onclick="window.loadSunoToDaw(\'' + audioUrl + '\')">加载到 DAW</button>' : '') +
          (audioUrl ? '<a class="btn small secondary" href="' + API_BASE + '/api/suno/download?url=' + encodeURIComponent(audioUrl) + '&title=' + encodeURIComponent(item.title || "suno_generated") + '" download="' + (item.title || "suno_generated") + '.mp3">下载</a>' : '') +
          (item.custom_id ? '<button class="btn small danger" onclick="window.deleteSunoHistory(\'' + item.custom_id + '\')">删除</button>' : '') +
          '</div>';

        els.sunoResultsList.appendChild(div);
      });
    })
    .catch(function (e) {
      console.error("加载历史失败:", e);
      if (els.sunoResultsList) els.sunoResultsList.innerHTML = '<p class="hint">加载失败，请刷新重试</p>';
    });
};

window.deleteSunoHistory = function (customId) {
  if (!confirm("确定要删除这条记录吗？")) return;
  fetch(API_BASE + "/api/suno/history/" + encodeURIComponent(customId), {
    method: "DELETE"
  })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      if (data.success) {
        window.loadSunoHistory(); // 重新加载
        setStatus("已删除");
      } else {
        alert("删除失败");
      }
    })
    .catch(function (e) {
      console.error("删除失败:", e);
      alert("删除失败");
    });
};

// ──── 全局播放器 ────
let _globalAudio = null;
let _currentPlayingBvid = null;  // 当前正在播放的 bvid

function playTrack(bvid) {
  // 停止当前播放
  stopCurrentPlayback();

  const track = state.tracks.find(function (t) { return t.bvid === bvid; });
  const title = track ? track.title : bvid;

  setStatus("正在获取音频地址...");

  fetchJson(API_BASE + "/api/bilibili/audio/" + bvid)
    .then(function (data) {
      if (data.audio_url) {
        // 用 Audio API 播放
        _globalAudio = new Audio(data.audio_url);
        _globalAudio.volume = 0.8;
        _currentPlayingBvid = bvid;

        _globalAudio.play().catch(function (e) {
          setStatus("播放失败: " + e.message, true);
          _currentPlayingBvid = null;
        });

        // 播放结束时清除状态
        _globalAudio.onended = function () {
          _currentPlayingBvid = null;
          rerenderAffectedCards(null);
          if (els.nowPlayingTitle) els.nowPlayingTitle.textContent = "";
        };

        setStatus("正在播放: " + title);
      } else if (data.embed_url) {
        // 如果没有直接音频URL，嵌入视频
        playVideoEmbed(bvid, title);
        _currentPlayingBvid = bvid;
        setStatus("已切换到视频播放: " + title);
      } else {
        setStatus("无法获取播放地址", true);
        _currentPlayingBvid = null;
      }

      // 更新顶部正在播放标题
      if (els.nowPlayingTitle) {
        els.nowPlayingTitle.textContent = "▶ " + title;
      }

      // 重新渲染受影响的卡片
      rerenderAffectedCards(bvid);
    })
    .catch(function (err) {
      setStatus("获取播放地址失败: " + err.message, true);
      _currentPlayingBvid = null;
    });
}

function stopCurrentPlayback() {
  if (_globalAudio) {
    _globalAudio.pause();
    _globalAudio = null;
  }
  _currentPlayingBvid = null;
  if (els.nowPlayingTitle) els.nowPlayingTitle.textContent = "";
  // 重新渲染之前播放的卡片（隐藏停止按钮）
  rerenderAffectedCards(null);
}

// ─── 分析和弦（真实音频） ───
async function analyzeChordsReal(bvid) {
  if (!bvid) bvid = state.selectedBvid;
  if (!bvid) {
    setStatus("请先选择一首伴奏", true);
    return;
  }
  setStatus("正在下载音频并进行和弦分析...");

  try {
    const chordPayload = await fetchJson(
      API_BASE + "/api/audio/chords/" + bvid + "?refresh=1"
    );

    if (chordPayload.error) {
      setStatus(chordPayload.error, true);
      return;
    }

    if (chordPayload.chord_progression && els.analysisContent) {
      els.analysisContent.classList.remove("hidden");
      if (els.analysisEmpty) els.analysisEmpty.classList.add("hidden");

      const track = state.tracks.find(function (t) { return t.bvid === bvid; });
      if (els.analysisTitle && track) els.analysisTitle.textContent = track.title;

      if (els.analysisChords && chordPayload.chord_sequence && chordPayload.chord_sequence.length > 0) {
        const chordSeq = chordPayload.chord_sequence;
        els.analysisChords.classList.remove("hidden");
        els.analysisChords.innerHTML =
          '<h3>🎵 和弦走向（真实音频分析 · ' + (chordPayload.method || "librosa") + '）</h3>' +
          '<div class="chord-flow">' +
          chordSeq.map(function (c, i) {
            return '<span class="chord-box" title="置信度: ' + (c.confidence || "?") + '">' +
              c.chord + '</span>' +
              (i < chordSeq.length - 1 ? '<span class="chord-arrow">→</span>' : '');
          }).join("") +
          '</div>' +
          '<div class="chord-detail">' +
          chordSeq.map(function (c) {
            return '<span class="chord-detail-item" title="' + c.start_second + 's 开始，持续 ' + c.duration_second + 's，置信度 ' + (c.confidence || "?") + '">' +
              c.chord + ' [' + c.start_second + 's] </span>';
          }).join("") +
          '</div>';
      }

      if (els.analysisMeta) {
        els.analysisMeta.innerHTML =
          '<div class="meta-item"><div class="meta-label">分析方法</div><div class="meta-value">librosa CQT + 和弦模板匹配</div></div>' +
          '<div class="meta-item"><div class="meta-label">音频时长</div><div class="meta-value">' + (chordPayload.duration_seconds || "?") + ' 秒</div></div>' +
          '<div class="meta-item"><div class="meta-label">分析帧数</div><div class="meta-value">' + (chordPayload.frame_count || "?") + '</div></div>' +
          '<div class="meta-item"><div class="meta-label">和弦数</div><div class="meta-value">' + (chordPayload.chord_sequence ? chordPayload.chord_sequence.length : 0) + '</div></div>';
      }

      if (els.analysisSummary) {
        els.analysisSummary.textContent = "和弦走向: " + chordPayload.chord_progression;
      }

      window._lastChordAnalysis = chordPayload;

      if (els.analysisActions) els.analysisActions.classList.remove("hidden");
    }

    setStatus("和弦分析完成：" + (chordPayload.chord_progression || "未识别到和弦"));
  } catch (err) {
    setStatus("和弦分析失败：" + err.message, true);
  }
}

function bindAnalyzeChordsBtn() {
  if (els.analyzeChordsBtn) {
    els.analyzeChordsBtn.addEventListener("click", function () {
      analyzeChordsReal();
    });
  }
}

// ─── 分析轨道（元数据 + 和弦） ───
async function analyzeTrack(bvid) {
  const apiKey = getApiKey();

  state.selectedBvid = bvid;
  state.analyzingBvid = bvid;
  renderTracks();
  setStatus("正在分析伴奏信息...");

  try {
    let chordPayload = null;
    try {
      chordPayload = await fetchJson(
        API_BASE + "/api/audio/chords/" + bvid + "?refresh=1"
      );
    } catch (e) {
      console.warn("和弦分析失败：", e.message);
    }

    let sunoPayload = null;
    if (apiKey) {
      try {
        sunoPayload = await fetchJson(API_BASE + "/api/suno/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bvid: bvid, api_key: apiKey }),
        });
      } catch (e) {
        console.warn("Suno 分析失败（将使用和弦分析结果）：", e.message);
      }
    }

    const merged = sunoPayload || { track: state.tracks.find(function (t) { return t.bvid === bvid; }) };
    // 确保 bvid 在其中
    merged.bvid = merged.bvid || bvid;
    if (chordPayload && chordPayload.chord_progression) {
      merged.analysis = merged.analysis || {};
      merged.analysis.chord_progression = chordPayload.chord_progression;
      merged.analysis._chord_sequence = chordPayload.chord_sequence || [];
      merged.analysis._chord_method = chordPayload.method || "librosa";
    }

    if (!merged.track) {
      merged.track = state.tracks.find(function (t) { return t.bvid === bvid; }) || {};
    }

    renderAnalysis(merged);
    // 自动补充缺失字段（Suno + 本地分析）
    supplementAnalysis(merged);
    setStatus("分析完成");
  } catch (err) {
    setStatus(err.message, true);
  } finally {
    state.analyzingBvid = null;
    renderTracks();
  }
}

// ─── 搜索 / 探索 ───
async function searchTracks() {
  if (!els.searchInput) return;
  const keyword = els.searchInput.value.trim();
  if (!keyword) {
    setStatus("请输入搜索关键词", true);
    return;
  }
  const pages = parseInt(els.searchPages ? els.searchPages.value : "3") || 3;
  setStatus("正在搜索：" + keyword + "（" + pages + " 页）...");
  try {
    const data = await fetchJson(
      API_BASE +
        "/api/bilibili/search?q=" +
        encodeURIComponent(keyword) +
        "&page=1"
    );
    state.tracks = data.items || [];
    state.filteredTracks = state.tracks.slice();
    state.displayedCount = 0;
    renderTracks();
    showMore();
    setStatus("搜索完成，共 " + state.tracks.length + " 首结果");
  } catch (err) {
    setStatus(err.message, true);
  }
}

async function loadExploreResults(refresh) {
  const pages = parseInt(els.explorePages ? els.explorePages.value : "3") || 3;
  setStatus(
    (refresh ? "正在探索伴奏库..." : "正在加载伴奏...") +
      "（" + pages + " 页/关键词）"
  );
  const query = (refresh ? "?refresh=1&" : "?") + "pages=" + pages;
  try {
    const data = await fetchJson(API_BASE + "/api/bilibili/crawl" + query);
    state.tracks = data.items || [];
    state.filteredTracks = state.tracks.slice();
    state.displayedCount = 0;
    renderTracks();
    showMore();
    if (data.source === "sample") {
      setStatus("已加载示例数据 " + state.tracks.length + " 首（网络不可用）", true);
      return;
    }
    setStatus("已加载 " + state.tracks.length + " 首伴奏（" + pages + " 页探索）");
  } catch (err) {
    setStatus(err.message, true);
  }
}

function showMore() {
  if (!els.trackList) return;
  const pageSize = state.pageSize;
  const end = Math.min(state.displayedCount + pageSize, state.filteredTracks.length);
  const slice = state.filteredTracks.slice(state.displayedCount, end);
  state.displayedCount = end;

  if (state.displayedCount >= state.filteredTracks.length) {
    if (els.loadMoreWrap) els.loadMoreWrap.classList.add("hidden");
  } else {
    if (els.loadMoreWrap) els.loadMoreWrap.classList.remove("hidden");
  }
  if (els.pageInfo) {
    els.pageInfo.textContent =
      "已显示 " + state.displayedCount + " / " + state.filteredTracks.length + " 首";
  }

  if (slice.length > 0) {
    const html = slice.map(trackToHtml).join("");
    els.trackList.insertAdjacentHTML("beforeend", html);
  }
}

function renderTracks() {
  if (!els.trackList) return;
  els.trackList.innerHTML = "";
  state.displayedCount = 0;
  showMore();
}

function trackToHtml(track) {
  const active = track.bvid === state.selectedBvid ? "active" : "";
  const isPlaying = track.bvid === _currentPlayingBvid;
  const isPaused = isPlaying && _globalAudio && _globalAudio.paused;
  const playing = isPlaying ? "playing" : "";
  const analyzing = track.bvid === state.analyzingBvid ? "analyzing" : "";
  
  let playBtnText = "▶ 播放";
  let playBtnClass = "track-play-btn";
  if (isPlaying && !isPaused) {
    playBtnText = "⏸ 暂停";
    playBtnClass = "track-play-btn playing";
  } else if (isPlaying && isPaused) {
    playBtnText = "▶ 继续";
    playBtnClass = "track-play-btn paused";
  }
  
  return (
    '<article class="track-card ' + active + " " + playing + " " + analyzing + '" data-bvid="' + track.bvid + '">' +
    '<img class="track-cover" src="' + (track.cover || "") + '" alt="" onerror="this.style.display=\'none\'">' +
    '<div class="track-body">' +
    '<div class="track-title">' + escapeHtml(track.title) + "</div>" +
    '<div class="track-meta">' + escapeHtml(track.author || "未知作者") + " · " + (track.duration || "未知") + " · " + (track.play || 0) + " 播放</div>" +
    '<div class="track-desc">' + escapeHtml(track.description || track.keyword || "") + "</div>" +
    "</div>" +
    '<div class="track-actions">' +
    '<button class="' + playBtnClass + '" data-bvid="' + track.bvid + '" data-action="play">' + playBtnText + "</button>" +
    (isPlaying ? '<button class="track-stop-btn" data-bvid="' + track.bvid + '" data-action="stop">⏹ 停止</button>' : "") +
    '<button class="track-analyze-btn" data-bvid="' + track.bvid + '">' + (analyzing ? "分析中..." : "分析") + "</button>" +
    "</div>" +
    "</article>"
  );
}

// ─── 分析面板渲染 ───
let lastAnalysis = null;

function renderAnalysis(payload) {
  const track = payload.track;
  const analysis = payload.analysis || {};
  const localAudioUrl = payload.local_audio_url;

  lastAnalysis = payload;

  if (els.analysisEmpty) els.analysisEmpty.classList.add("hidden");
  if (els.analysisContent) els.analysisContent.classList.remove("hidden");
  if (els.analysisTitle) els.analysisTitle.textContent = track.title || "分析";

  if (els.analysisCoverContainer) {
    if (track.bvid) {
      els.analysisCoverContainer.innerHTML =
        '<iframe src="https://player.bilibili.com/player.html?bvid=' + track.bvid +
        '&page=1&high_quality=1&autoplay=0" ' +
        'allowfullscreen class="analysis-video-iframe"></iframe>';
      els.analysisCoverContainer.classList.remove("hidden");
    } else {
      els.analysisCoverContainer.innerHTML = "";
      els.analysisCoverContainer.classList.add("hidden");
    }
  }

  if (els.analysisAudio) {
    const audioUrl = analysis.audio_url || (localAudioUrl ? API_BASE + localAudioUrl : null);
    if (audioUrl) {
      els.analysisAudio.src = audioUrl;
      els.analysisAudio.classList.remove("hidden");
    } else {
      els.analysisAudio.classList.add("hidden");
    }
  }

  const chordMethod = analysis._chord_method || "标题推断";
  const supplementSource = analysis._supplement_source || "";

  // 构建元数据项，补充来源标注
  function fieldValue(raw, fieldName) {
    var val = raw || "未识别";
    if (val === "未识别" && analysis._supplement && analysis._supplement[fieldName]) {
      val = analysis._supplement[fieldName];
      // 不再标注来源，直接显示值
    }
    return val;
  }

  var metaItems = [
    ["风格", fieldValue(analysis.genre, "genre"), supplementSource],
    ["BPM", fieldValue(analysis.bpm, "bpm"), supplementSource],
    ["调性", fieldValue(analysis.key, "key"), supplementSource],
    ["情绪", fieldValue(analysis.mood, "mood"), supplementSource],
    ["和弦来源", analysis._chord_sequence && analysis._chord_sequence.length > 0 ? "真实音频分析 (" + chordMethod + ")" : "标题推断", ""],
  ];

  if (els.analysisMeta) {
    els.analysisMeta.innerHTML = metaItems.map(function (item) {
      var sourceTag = item[2] ? ' <span class="meta-source-tag" title="补充来源: ' + escapeHtml(item[2]) + '">' + escapeHtml(item[2]) + '</span>' : "";
      return (
        '<div class="meta-item">' +
        '<div class="meta-label">' + item[0] + "</div>" +
        '<div class="meta-value">' + escapeHtml(String(item[1])) + sourceTag + "</div>" +
        "</div>"
      );
    }).join("");
  }

  if (els.analysisChords) {
    const chordSeq = analysis._chord_sequence || [];
    if (chordSeq.length > 0) {
      els.analysisChords.classList.remove("hidden");
      els.analysisChords.innerHTML =
        '<h3>🎵 和弦走向（真实音频分析 · ' + chordMethod + '）</h3>' +
        '<div class="chord-flow">' +
        chordSeq.map(function (c, i) {
          return (
            '<span class="chord-box">' + c.chord + "</span>" +
            (i < chordSeq.length - 1 ? '<span class="chord-arrow">→</span>' : "")
          );
        }).join("") +
        "</div>" +
        '<div class="chord-detail">' +
        chordSeq.map(function (c) {
          return (
            '<span class="chord-detail-item" title="开始于 ' + c.start_second + 's，持续 ' + c.duration_second + 's，置信度 ' + (c.confidence || "?") + '">' +
            c.chord + " [" + c.start_second + "s] </span>"
          );
        }).join("") +
        "</div>";
    } else if (analysis.chord_progression) {
      const chords = analysis.chord_progression.split(/[\s,\-/|→]+/).filter(function (c) { return c.length > 0; });
      els.analysisChords.classList.remove("hidden");
      els.analysisChords.innerHTML =
        "<h3>和弦走向（推断）</h3>" +
        '<div class="chord-flow">' +
        chords.map(function (ch, i) {
          return (
            '<span class="chord-box">' + ch + "</span>" +
            (i < chords.length - 1 ? '<span class="chord-arrow">→</span>' : "")
          );
        }).join("") +
        "</div>";
    } else {
      els.analysisChords.classList.add("hidden");
    }
  }

  if (els.analysisActions) {
    els.analysisActions.classList.remove("hidden");
  }

  if (els.analysisRaw) {
    els.analysisRaw.textContent = JSON.stringify(analysis.raw || analysis, null, 2);
  }
}

// ─── 补充分析：检测缺失字段并自动调用 Suno + 本地分析 ───
async function supplementAnalysis(payload) {
  var analysis = payload.analysis || {};
  var track = payload.track || {};

  // 检测缺失字段
  var missingFields = [];
  var fieldsToCheck = [
    { key: "genre", label: "风格" },
    { key: "bpm", label: "BPM" },
    { key: "key", label: "调性" },
    { key: "mood", label: "情绪" },
  ];

  fieldsToCheck.forEach(function (f) {
    var val = analysis[f.key];
    if (!val || val === "未识别" || val === "" || val === null || val === undefined) {
      missingFields.push(f.key);
    }
  });

  if (missingFields.length === 0) {
    // 无缺失，不需要补充
    return;
  }

  var missingLabels = missingFields.map(function (f) {
    var found = fieldsToCheck.find(function (ft) { return ft.key === f; });
    return found ? found.label : f;
  });
  setStatus("检测到 " + missingLabels.join("、") + " 未识别，正在补充分析...");

  var apiKey = getApiKey();
  var bvid = payload.bvid;

  try {
    var resp = await fetchJson(API_BASE + "/api/suno/analyze-supplement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bvid: bvid,
        api_key: apiKey || "",
        missing_fields: missingFields,
        title: track.title || "",
        author: track.author || "",
        description: track.description || "",
      }),
    });

    if (resp.filled && Object.keys(resp.filled).length > 0) {
      // 合并补充结果到 analysis
      analysis._supplement = analysis._supplement || {};
      Object.keys(resp.filled).forEach(function (key) {
        analysis._supplement[key] = resp.filled[key];
      });
      analysis._supplement_source = resp.source || "";

      // 重新渲染
      renderAnalysis(payload);

      var filledLabels = Object.keys(resp.filled).map(function (f) {
        var found = fieldsToCheck.find(function (ft) { return ft.key === f; });
        return (found ? found.label : f) + " → " + resp.filled[f];
      });
      setStatus("✅ 补充分析完成（" + (resp.source || "综合") + "）：" + filledLabels.join("、"));
    } else {
      setStatus("补充分析未获得新数据（" + (resp.note || "无匹配") + "）", true);
    }
  } catch (err) {
    // 补充分析失败不阻塞主流程
    console.warn("补充分析失败：", err.message);
    setStatus("补充分析失败：" + err.message + "（已保留现有分析结果）", true);
  }
}

// ─── 加载和弦到 DAW ───
function bindLoadToDaw() {
  if (!els.loadToDawBtn) return;
  els.loadToDawBtn.addEventListener("click", function () {
    const chordData = window._lastChordAnalysis || (lastAnalysis && lastAnalysis.analysis);
    if (!chordData) {
      setStatus("请先分析一首伴奏", true);
      return;
    }

    const chordSeq = chordData._chord_sequence || chordData.chord_sequence || [];
    if (chordSeq.length > 0) {
      const chordStr = chordSeq.map(function (c) { return c.chord; }).join("|");
      if (window.DAW && typeof window.DAW.loadChordProgression === "function") {
        window.DAW.loadChordProgression(chordStr);
        openDaw();
        setStatus("已加载 " + chordSeq.length + " 个和弦到 DAW 钢琴卷帘窗");
      }
    } else if (chordData.chord_progression) {
      if (window.DAW && typeof window.DAW.loadChordProgression === "function") {
        window.DAW.loadChordProgression(chordData.chord_progression);
        openDaw();
        setStatus("和弦已加载到 DAW 钢琴卷帘窗");
      }
    } else {
      setStatus("该伴奏未识别到和弦进行", true);
    }
  });
}

// ─── 卡片点击 ───
function bindTrackEvents() {
  if (!els.trackList) return;

  els.trackList.addEventListener("click", function (event) {
    const playBtn = event.target.closest(".track-play-btn");
    const stopBtn = event.target.closest(".track-stop-btn");
    const analyzeBtn = event.target.closest(".track-analyze-btn");
    const card = event.target.closest(".track-card[data-bvid]");

    if (stopBtn) {
      // 停止播放
      stopCurrentPlayback();
      // 重新渲染当前卡片以隐藏停止按钮
      rerenderTrackCard(stopBtn.dataset.bvid);
      return;
    }

    if (playBtn) {
      const bvid = playBtn.dataset.bvid;
      const isPlaying = bvid === _currentPlayingBvid;
      const isPaused = isPlaying && _globalAudio && _globalAudio.paused;

      if (isPlaying && !isPaused) {
        // 正在播放 → 暂停
        _globalAudio.pause();
        setStatus("已暂停");
      } else if (isPlaying && isPaused) {
        // 已暂停 → 继续播放
        _globalAudio.play().catch(function (e) {
          setStatus("继续播放失败: " + e.message, true);
        });
        setStatus("继续播放");
      } else {
        // 未播放 → 开始播放
        playTrack(bvid);
      }
      // 重新渲染受影响的卡片
      rerenderAffectedCards(bvid);
      return;
    }

    if (analyzeBtn) {
      analyzeTrack(analyzeBtn.dataset.bvid);
      return;
    }

    if (card && !event.target.closest("button")) {
      analyzeTrack(card.dataset.bvid);
    }
  });
}

// 重新渲染单个音轨卡片（用于更新按钮状态）
function rerenderTrackCard(bvid) {
  const track = state.tracks.find(function (t) { return t.bvid === bvid; });
  if (!track) return;
  const card = els.trackList.querySelector('.track-card[data-bvid="' + bvid + '"]');
  if (!card) return;
  const newHtml = trackToHtml(track);
  const temp = document.createElement("div");
  temp.innerHTML = newHtml;
  card.outerHTML = newHtml;
}

// 重新渲染受播放状态影响的所有卡片
function rerenderAffectedCards(activeBvid) {
  // 重新渲染当前播放的卡片和之前播放的卡片
  var affected = [activeBvid];
  if (_currentPlayingBvid && _currentPlayingBvid !== activeBvid) {
    affected.push(_currentPlayingBvid);
  }
  affected.forEach(function (bvid) {
    if (bvid) rerenderTrackCard(bvid);
  });
}

// ─── 翻页 ───
function bindPagination() {
  if (els.loadMoreBtn) {
    els.loadMoreBtn.addEventListener("click", function () {
      showMore();
    });
  }
}

// ─── 工具函数 ───
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function setStatus(message, isError) {
  if (!els.statusBar) return;
  els.statusBar.textContent = message;
  els.statusBar.className = "status-bar" + (isError ? " error" : "");
}

function getApiKey() {
  let key = "";
  if (els.apiKey) key = els.apiKey.value.trim();
  return key || localStorage.getItem("sunoApiKey") || "";
}

function saveApiKey() {
  if (!els.apiKey) return;
  const key = els.apiKey.value.trim();
  if (!key) {
    localStorage.removeItem("sunoApiKey");
    setStatus("已清除 API Key");
    return;
  }
  localStorage.setItem("sunoApiKey", key);
  setStatus("API Key 已保存");
}

async function fetchJson(url, options) {
  const resp = await fetch(url, options);
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || "请求失败 (" + resp.status + ")");
  }
  return data;
}

// ─── 初始化 ───
function bindEvents() {
  if (els.saveKeyBtn) els.saveKeyBtn.addEventListener("click", saveApiKey);
  if (els.searchBtn) {
    els.searchBtn.addEventListener("click", function () {
      searchTracks().catch(function (err) { setStatus(err.message, true); });
    });
  }
  if (els.exploreBtn) {
    els.exploreBtn.addEventListener("click", function () {
      loadExploreResults(true).catch(function (err) { setStatus(err.message, true); });
    });
  }
  if (els.closeAnalysisBtn) {
    els.closeAnalysisBtn.addEventListener("click", function () {
      if (els.analysisContent) els.analysisContent.classList.add("hidden");
      if (els.analysisEmpty) els.analysisEmpty.classList.remove("hidden");
      state.selectedBvid = null;
      renderTracks();
    });
  }

  bindTrackEvents();
  bindLoadToDaw();
  bindAnalyzeChordsBtn();
  bindPagination();
  bindSidebarToggle();
  bindDawPopup();
  bindVideoEmbed();
  bindSunoModal();

  // 创作寄存小站 刷新按钮
  var refreshHistoryBtn = document.getElementById("refreshHistoryBtn");
  if (refreshHistoryBtn) {
    refreshHistoryBtn.addEventListener("click", function () {
      if (window.loadSunoHistory) window.loadSunoHistory();
    });
  }
}

function bindSidebarToggle() {
  if (!els.toggleSidebarBtn) return;
  els.toggleSidebarBtn.addEventListener("click", function () {
    const sidebar = document.getElementById("sidebar");
    if (sidebar) sidebar.classList.toggle("collapsed");
  });
}

function init() {
  cacheEls();

  const savedKey = localStorage.getItem("sunoApiKey");
  if (savedKey && els.apiKey) {
    els.apiKey.value = savedKey;
  }

  bindEvents();
  loadExploreResults(false).catch(function (err) { setStatus(err.message, true); });

  // 加载创作寄存小站历史
  if (window.loadSunoHistory) window.loadSunoHistory();
}

document.addEventListener("DOMContentLoaded", function () {
  init();
});
