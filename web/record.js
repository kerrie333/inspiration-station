/* record.js — 哼唱录制与转音符（修复版 v2：AudioContext 恢复 + 时长显示 + 错误反馈）*/

(function () {
  "use strict";

  const REC = (window.REC = {
    state: {
      isRecording: false,
      mediaRecorder: null,
      audioChunks: [],
      audioBlob: null,
      stream: null,
      analyserNode: null,
      dataArray: null,
      animFrame: null,
      startTime: null,
      timerInterval: null,
    },
  });

  const S = REC.state;
  let waveCanvas = null;
  let waveCtx = null;

  REC.init = function () {
    waveCanvas = document.getElementById("recordWave");
    if (waveCanvas) {
      waveCtx = waveCanvas.getContext("2d");
    }
    bindRecordEvents();
    bindOverlay();
  };

  function bindOverlay() {
    const overlay = document.querySelector("#recordModal .record-overlay");
    if (overlay) {
      overlay.addEventListener("click", function () {
        REC.close();
      });
    }
  }

  function bindRecordEvents() {
    const startBtn = document.getElementById("recordStartBtn");
    const stopBtn = document.getElementById("recordStopBtn");
    const closeBtn = document.getElementById("recordCloseBtn");
    const dawRecordBtn = document.getElementById("dawModalRecordBtn");

    if (startBtn) {
      startBtn.addEventListener("click", function () {
        REC.start();
      });
    }

    if (stopBtn) {
      stopBtn.addEventListener("click", function () {
        REC.stopAndAnalyze();
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        REC.close();
      });
    }

    // DAW 弹窗内的录音按钮
    if (dawRecordBtn) {
      dawRecordBtn.addEventListener("click", function () {
        if (S.isRecording) {
          REC.stopAndAnalyze();
        } else {
          REC.open();
        }
      });
    }
  }

  REC.open = function () {
    const modal = document.getElementById("recordModal");
    if (modal) {
      modal.classList.remove("hidden");
      resizeWaveCanvas();
    }
  };

  REC.close = function () {
    const modal = document.getElementById("recordModal");
    if (modal) {
      modal.classList.add("hidden");
    }
    if (S.isRecording) {
      REC.stop(); // fire-and-forget, not awaiting
    }
    clearTimer();
  };

  function resizeWaveCanvas() {
    if (!waveCanvas) return;
    const parent = waveCanvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const w = Math.max(rect.width - 48, 300);
    waveCanvas.width = w;
    waveCanvas.height = 100;
  }

  // ─── AudioContext 管理 ───
  var _sharedAudioCtx = null;

  function getOrCreateAudioCtx() {
    if (!_sharedAudioCtx) {
      try {
        _sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (e) {
        console.error("AudioContext creation failed:", e);
        return null;
      }
    }
    return _sharedAudioCtx;
  }

  function ensureAudioContext(callback) {
    var ctx = getOrCreateAudioCtx();
    if (!ctx) {
      callback(new Error("浏览器不支持音频 API"));
      return;
    }
    if (ctx.state === "running") {
      callback(null, ctx);
    } else {
      ctx.resume().then(function () {
        callback(null, ctx);
      }).catch(function (e) {
        callback(new Error("音频初始化失败，请先点击页面任意位置"));
      });
    }
  }

  REC.start = async function () {
    console.log("[record] REC.start() called");
    const statusEl = document.getElementById("recordStatus");
    if (statusEl) statusEl.textContent = "正在请求麦克风权限...";

    // 确保 AudioContext 已启动
    ensureAudioContext(function (err, ctx) {
      if (err) {
        console.error("[record] AudioContext error:", err.message);
        if (statusEl) statusEl.textContent = "音频初始化失败: " + err.message;
        return;
      }
      console.log("[record] AudioContext state:", ctx.state);
      _doStartRecording(statusEl, ctx);
    });
  };

  async function _doStartRecording(statusEl, audioCtx) {
    try {
      console.log("[record] _doStartRecording: requesting microphone...");
      S.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          sampleRate: { ideal: 44100 },
        },
      });
      console.log("[record] getUserMedia OK, tracks:", S.stream.getAudioTracks().length);

      // 选择支持的编码格式
      let mimeType = "";
      const mimeTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      for (let i = 0; i < mimeTypes.length; i++) {
        if (MediaRecorder.isTypeSupported(mimeTypes[i])) {
          mimeType = mimeTypes[i];
          console.log("[record] Using mimeType:", mimeType);
          break;
        }
      }
      if (!mimeType) {
        throw new Error("浏览器不支持录音功能");
      }

      S.mediaRecorder = new MediaRecorder(S.stream, { mimeType: mimeType });
      S.audioChunks = [];
      S.audioBlob = null;
      S.startTime = Date.now();

      S.mediaRecorder.ondataavailable = function (e) {
        if (e.data && e.data.size > 0) {
          S.audioChunks.push(e.data);
        }
      };

      S.mediaRecorder.onstop = function () {
        console.log("[record] onstop fired, chunks:", S.audioChunks.length, "total size:", 
          S.audioChunks.reduce(function(s, c){ return s + c.size; }, 0));
        if (S.audioChunks.length > 0) {
          S.audioBlob = new Blob(S.audioChunks, { type: mimeType });
          console.log("[record] audioBlob created, size:", S.audioBlob.size);
        } else {
          console.log("[record] WARNING: no audio chunks collected!");
        }
        stopStream();
      };

      // 每 150ms 收集一次数据（更频繁 = 更精确）
      S.mediaRecorder.start(150);
      S.isRecording = true;
      console.log("[record] MediaRecorder started, state:", S.mediaRecorder.state);

      // 波形可视化
      setupWaveDisplay(audioCtx);
      startTimer();
      updateRecordUI(true);

      if (statusEl) statusEl.textContent = "🎤 正在录制...哼唱你的旋律吧！";
    } catch (err) {
      console.error("[record] _doStartRecording failed:", err.message);
      if (statusEl) statusEl.textContent = "录音启动失败: " + err.message + "。请检查麦克风权限。";
    }
  }

  REC.stop = function () {
    console.log("[record] REC.stop() called, state:", S.isRecording, "mr:", S.mediaRecorder ? S.mediaRecorder.state : "null");
    return new Promise(function (resolve) {
      // 如果录音已结束，直接 resolve
      if (S.mediaRecorder && S.mediaRecorder.state === "inactive") {
        console.log("[record] MediaRecorder already inactive, resolving immediately");
        S.isRecording = false;
        stopWaveDisplay();
        clearTimer();
        updateRecordUI(false);
        resolve();
        return;
      }

      // 监听 onstop 确保 audioBlob 已生成
      var origOnstop = S.mediaRecorder ? S.mediaRecorder.onstop : null;
      if (S.mediaRecorder) {
        S.mediaRecorder.onstop = function (e) {
          console.log("[record] REC.stop onstop handler triggered");
          if (origOnstop) {
            console.log("[record] Calling original onstop...");
            origOnstop.call(this, e);
          }
          S.isRecording = false;
          stopWaveDisplay();
          clearTimer();
          updateRecordUI(false);
          resolve();
        };
        S.mediaRecorder.stop();
        console.log("[record] mediaRecorder.stop() called, waiting for onstop...");
      } else {
        console.log("[record] No MediaRecorder, resolving immediately");
        S.isRecording = false;
        stopWaveDisplay();
        clearTimer();
        updateRecordUI(false);
        resolve();
      }
    });
  };

  REC.stopAndAnalyze = async function () {
    console.log("[record] stopAndAnalyze called, isRecording:", S.isRecording);
    if (!S.isRecording) {
      console.log("[record] Not recording, returning early");
      return;
    }

    // 先记录时长（stop 后会丢失 startTime）
    const duration = S.startTime ? (Date.now() - S.startTime) / 1000 : 0;
    console.log("[record] Duration:", duration.toFixed(1), "s");

    if (duration < 1.0) {
      const statusEl = document.getElementById("recordStatus");
      if (statusEl) statusEl.textContent = "录制时间太短（不足1秒），请重新录制";
      await REC.stop();
      return;
    }

    // 暴露时长供 Suno 模式选择
    REC._lastHummingDuration = duration;

    // 等待 onstop 完成 audioBlob 生成
    console.log("[record] Calling REC.stop()...");
    await REC.stop();
    console.log("[record] REC.stop() resolved, audioBlob:", S.audioBlob ? S.audioBlob.size + " bytes" : "NULL");

    const statusEl = document.getElementById("recordStatus");
    if (statusEl) statusEl.textContent = "正在分析哼唱...";

    if (!S.audioBlob || S.audioBlob.size < 500) {
      if (statusEl) statusEl.textContent = "没有录制到足够音频数据（" + (S.audioBlob ? S.audioBlob.size : 0) + " bytes），请确保：\n1) 已授权麦克风权限\n2) 录制时有声音输入\n3) 录制时长 > 1 秒";
      return;
    }

    try {
      console.log("[record] Sending audio to hum-to-midi, blob size:", S.audioBlob.size);
      const formData = new FormData();
      formData.append("audio", S.audioBlob, "hum.webm");
      formData.append("bpm", String(window.DAW ? window.DAW.state.bpm : 120));

      const resp = await fetch("/api/audio/hum-to-midi", {
        method: "POST",
        body: formData,
      });

      const result = await resp.json();
      console.log("[record] hum-to-midi response:", result);
      if (!resp.ok) {
        throw new Error(result.error || "分析失败");
      }

      if (result.notes && result.notes.length > 0) {
        console.log("[record] Got", result.notes.length, "notes from humming");
        if (window.DAW && typeof window.DAW.addNotesFromHum === "function") {
          window.DAW.addNotesFromHum(result.notes);
        }
        if (statusEl) {
          statusEl.textContent = "✅ 已识别 " + result.notes.length + " 个音符，已写入 DAW";
        }
        // 自动打开 DAW 弹窗
        setTimeout(function () {
          const openBtn = document.getElementById("openDawBtn");
          if (openBtn) openBtn.click();
        }, 600);
      } else {
        if (statusEl) {
          statusEl.textContent = "⚠️ 未识别到音符。请尝试：1) 哼唱更清晰的旋律 2) 确保环境安静 3) 靠近麦克风";
        }
      }
    } catch (err) {
      console.error("[record] hum-to-midi failed:", err.message);
      if (statusEl) statusEl.textContent = "分析失败: " + err.message;
    }
  };

  // ─── 波形显示 ───
  function setupWaveDisplay(audioCtx) {
    if (!S.stream || !waveCanvas) return;

    try {
      const source = audioCtx.createMediaStreamSource(S.stream);
      S.analyserNode = audioCtx.createAnalyser();
      S.analyserNode.fftSize = 256;
      S.analyserNode.smoothingTimeConstant = 0.5;
      S.dataArray = new Uint8Array(S.analyserNode.frequencyBinCount);
      source.connect(S.analyserNode);
      drawWave();
    } catch (e) {
      console.warn("Wave display setup failed:", e);
    }
  }

  function drawWave() {
    if (!S.isRecording || !waveCtx || !waveCanvas || !S.analyserNode) return;

    try {
      S.analyserNode.getByteTimeDomainData(S.dataArray);
    } catch (e) {
      return;
    }

    const w = waveCanvas.width;
    const h = waveCanvas.height;
    waveCtx.clearRect(0, 0, w, h);

    // 背景
    waveCtx.fillStyle = "#0f1117";
    waveCtx.fillRect(0, 0, w, h);

    // 中间线
    waveCtx.strokeStyle = "rgba(255,255,255,0.06)";
    waveCtx.lineWidth = 1;
    waveCtx.beginPath();
    waveCtx.moveTo(0, h / 2);
    waveCtx.lineTo(w, h / 2);
    waveCtx.stroke();

    // 波形
    waveCtx.strokeStyle = "#6366f1";
    waveCtx.lineWidth = 2;
    waveCtx.beginPath();

    const sliceWidth = w / S.dataArray.length;
    let x = 0;

    for (let i = 0; i < S.dataArray.length; i++) {
      const v = S.dataArray[i] / 128.0;
      const y = (v * h) / 2;
      if (i === 0) {
        waveCtx.moveTo(x, y);
      } else {
        waveCtx.lineTo(x, y);
      }
      x += sliceWidth;
    }
    waveCtx.stroke();

    // 渐变填充
    waveCtx.lineTo(w, h / 2);
    waveCtx.lineTo(0, h / 2);
    waveCtx.closePath();
    const grad = waveCtx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(99, 102, 241, 0.25)");
    grad.addColorStop(1, "rgba(99, 102, 241, 0.02)");
    waveCtx.fillStyle = grad;
    waveCtx.fill();

    S.animFrame = requestAnimationFrame(drawWave);
  }

  function stopWaveDisplay() {
    if (S.animFrame) {
      cancelAnimationFrame(S.animFrame);
      S.animFrame = null;
    }
    if (waveCtx && waveCanvas) {
      waveCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
    }
  }

  function stopStream() {
    if (S.stream) {
      S.stream.getTracks().forEach(function (t) { t.stop(); });
      S.stream = null;
    }
  }

  // ─── 录制计时器 ───
  function startTimer() {
    clearTimer();
    S.timerInterval = setInterval(function () {
      if (!S.startTime) return;
      const elapsed = Math.floor((Date.now() - S.startTime) / 1000);
      const min = Math.floor(elapsed / 60);
      const sec = elapsed % 60;
      const timeStr = min > 0 ? min + ":" + (sec < 10 ? "0" : "") + sec : sec + "s";

      const statusEl = document.getElementById("recordStatus");
      if (statusEl && statusEl.textContent.indexOf("正在录制") !== -1) {
        statusEl.textContent = "🎤 正在录制... " + timeStr + " | 哼唱你的旋律吧！";
      }
    }, 500);
  }

  function clearTimer() {
    if (S.timerInterval) {
      clearInterval(S.timerInterval);
      S.timerInterval = null;
    }
  }

  // ─── UI 更新 ───
  function updateRecordUI(isRecording) {
    const startBtn = document.getElementById("recordStartBtn");
    const stopBtn = document.getElementById("recordStopBtn");
    if (!startBtn || !stopBtn) return;

    if (isRecording) {
      startBtn.classList.add("hidden");
      stopBtn.classList.remove("hidden");
    } else {
      startBtn.classList.remove("hidden");
      stopBtn.classList.add("hidden");
    }
  }

  // 初始化
  document.addEventListener("DOMContentLoaded", function () {
    setTimeout(function () { REC.init(); }, 300);
  });
})();
