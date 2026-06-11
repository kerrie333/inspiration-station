/* daw.js — 钢琴卷帘窗 DAW 组件（修复版：钢琴音色 + 录音集成）*/

(function () {
  "use strict";

  const DAW = (window.DAW = {
    state: {
      notes: [],           // { startBeat, length, pitch }
      bpm: 120,
      beatsPerBar: 4,
      subdivisions: 8,     // 1/8 notes as default quantize
      playbackBeat: 0,
      isPlaying: false,
      isRecording: false,
      instrumentName: "synth",
      totalBeats: 16,      // 16 beats visible
    },
    synth: null,
    player: null,
    analyserNode: null,
    animFrame: null,
    canvas: null,
    ctx: null,
    resizeObserver: null,
  });

  const S = DAW.state;

  // ─── 音高命名 ───
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const NOTE_COLORS_DARK = ["#374151", "#1f2937"];

  function midiToName(midi) {
    const oct = Math.floor(midi / 12) - 1;
    const name = NOTE_NAMES[midi % 12];
    return name + oct;
  }

  // ─── 布局常量 ───
  const PIANO_WIDTH = 64;
  const PIANO_RIGHT_MARGIN = 2;    // gap between piano keys and grid
  const NOTE_HEIGHT = 20;          // px per semitone
  const BEAT_WIDTH = 80;           // px per beat (default zoom)
  const BAR_GAP = 24;              // extra gap between bars

  const MIDI_LOW = 48;             // C3
  const MIDI_HIGH = 84;            // C6

  // ─── 初始化 ───
  DAW.init = function () {
    S.canvas = document.getElementById("pianoRoll");
    if (!S.canvas) return;
    S.ctx = S.canvas.getContext("2d");
    setupResize();
    getAudioCtx(); // 预创建 AudioContext

    setTimeout(() => {
      var loading = document.getElementById("dawLoading");
      if (loading) loading.classList.add("hidden");
      DAW.draw();
      DAW.updateNoteCount();
    }, 200);

    bindCanvasEvents();
    bindToolbarEvents();
  };

  function setupResize() {
    const container = document.getElementById("dawContainer");
    if (!container) return;

    function resize() {
      const rect = container.getBoundingClientRect();
      const totalBeats = S.totalBeats;
      const bars = Math.ceil(totalBeats / S.beatsPerBar);
      const w = PIANO_WIDTH + PIANO_RIGHT_MARGIN + totalBeats * BEAT_WIDTH + bars * BAR_GAP + 40;
      const h = (MIDI_HIGH - MIDI_LOW + 1) * NOTE_HEIGHT + 2;
      S.canvas.width = Math.max(w, rect.width - 4);
      S.canvas.height = Math.max(h, 400);
      S.totalWidth = w;
      DAW.draw();
    }

    resize();
    window.addEventListener("resize", resize);
    if (window.ResizeObserver) {
      S.resizeObserver = new ResizeObserver(resize);
      S.resizeObserver.observe(container);
    }

    // 暴露 resize 供外部调用（DAW 弹窗打开时）
    DAW.resize = resize;
  }

  // ─── 原生 Web Audio API 音频引擎 ───
  var _audioCtx = null;
  var _instrumentParams = null;
  var _activeOscillators = [];
  var _transportRafId = null;
  var _transportStartTime = 0;
  var _lastTransportBeat = -1;

  // 默认乐器参数 (piano) — 与诊断页一致：直接连 destination，vol=0.5
  _instrumentParams = {
    oscType: "triangle",
    masterVol: 0.5,
  };

  function getAudioCtx() {
    if (!_audioCtx) {
      try {
        _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        console.log("[audio] AudioContext created, state=" + _audioCtx.state + ", sampleRate=" + _audioCtx.sampleRate);
      } catch (e) {
        console.error("[audio] AudioContext creation failed:", e);
        return null;
      }
    }
    return _audioCtx;
  }

  function ensureAudioRunning(cb) {
    var ctx = getAudioCtx();
    if (!ctx) { if (cb) cb(new Error("No AudioContext")); return; }
    if (ctx.state === "running") {
      console.log("[audio] AudioContext already running");
      if (cb) cb(null, ctx);
      return;
    }
    console.log("[audio] Resuming AudioContext from state=" + ctx.state);
    ctx.resume().then(function () {
      console.log("[audio] AudioContext resumed, state=" + ctx.state);
      if (cb) cb(null, ctx);
    }).catch(function (e) {
      console.error("[audio] AudioContext resume failed:", e);
      if (cb) cb(e);
    });
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function playNoteRaw(midi, durationSec, startTime) {
    var ctx = getAudioCtx();
    if (!ctx) {
      console.warn("[audio] playNoteRaw: no AudioContext");
      return;
    }

    // 对齐诊断页：如果未运行，resume 后重试
    if (ctx.state !== "running") {
      console.warn("[audio] playNoteRaw: AudioContext not running (" + ctx.state + "), resuming + retry");
      ctx.resume().then(function () {
        console.log("[audio] playNoteRaw retry after resume, state=" + ctx.state);
        playNoteRaw(midi, durationSec, startTime);
      }).catch(function (e) {
        console.error("[audio] AudioContext resume failed in playNoteRaw:", e);
      });
      return;
    }

    var t = startTime || ctx.currentTime;
    var freq = midiToFreq(midi);
    var vol = _instrumentParams.masterVol;
    var dur = Math.max(0.05, durationSec);

    // 包络：5ms attack → 指数释放（更像真实乐器）
    var osc = ctx.createOscillator();
    osc.type = _instrumentParams.oscType;
    osc.frequency.setValueAtTime(freq, t);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.005);   // 5ms attack
    // 指数释放，最低 0.01（约 -40dB，仍可闻）
    gain.gain.exponentialRampToValueAtTime(0.01, t + dur);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.connect(gain);
    gain.connect(ctx.destination);  // 直接连 destination，与诊断页一致

    osc.start(t);
    osc.stop(t + dur + 0.01);

    var entry = { osc: osc, gain: gain };
    _activeOscillators.push(entry);

    osc.onended = function () {
      try { gain.disconnect(); } catch (e) {}
      var idx = _activeOscillators.indexOf(entry);
      if (idx >= 0) _activeOscillators.splice(idx, 1);
    };

    console.log("[audio] Note: midi=" + midi + " freq=" + freq.toFixed(1) + "Hz dur=" + dur.toFixed(2) + "s vol=" + vol + " osc=" + osc.type);
  }

  function stopAllNotes() {
    var now = _audioCtx ? _audioCtx.currentTime : 0;
    var copy = _activeOscillators.slice();
    _activeOscillators = [];
    copy.forEach(function (entry) {
      try { entry.gain.gain.cancelScheduledValues(now); } catch (e) {}
      try { entry.gain.gain.setValueAtTime(0.0001, now); } catch (e) {}
      try { entry.osc.stop(now + 0.02); } catch (e) {}
    });
  }

  function transportTick() {
    if (!S.isPlaying) { _transportRafId = null; return; }

    var ctx = getAudioCtx();
    if (!ctx || ctx.state !== "running") {
      _transportRafId = requestAnimationFrame(transportTick);
      return;
    }

    var elapsed = ctx.currentTime - _transportStartTime;
    var beatNum = elapsed * (S.bpm / 60);
    S.playbackBeat = beatNum;

    // Loop: reset _played when wrapping
    if (beatNum >= S.totalBeats) {
      S.notes.forEach(function (n) { n._played = false; });
      _transportStartTime = ctx.currentTime;
      beatNum = 0;
      S.playbackBeat = 0;
      _lastTransportBeat = -1;
    }

    var prevBeat = _lastTransportBeat;
    _lastTransportBeat = beatNum;

    S.notes.forEach(function (n) {
      if (n.startBeat < beatNum && n.startBeat >= prevBeat && !n._played) {
        var noteDur = Math.max(0.05, n.length * 60 / S.bpm);
        var noteStartTime = ctx.currentTime - (beatNum - n.startBeat) * 60 / S.bpm;
        playNoteRaw(n.pitch, noteDur, Math.max(ctx.currentTime, noteStartTime));
        n._played = true;
      }
    });

    DAW.draw();
    _transportRafId = requestAnimationFrame(transportTick);
  }

  function updateLoopEnd() {}

  // ─── Canvas 绘制 ───
  DAW.draw = function () {
    const ctx = S.ctx;
    const canvas = S.canvas;
    if (!ctx || !canvas) return;

    const totalNotes = MIDI_HIGH - MIDI_LOW + 1;
    const gridLeft = PIANO_WIDTH + PIANO_RIGHT_MARGIN;
    const gridHeight = totalNotes * NOTE_HEIGHT;
    const bars = Math.ceil(S.totalBeats / S.beatsPerBar);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 背景
    ctx.fillStyle = "#1a1d24";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // ── 左侧钢琴键盘 ──
    const whiteKeys = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const y = (MIDI_HIGH - midi) * NOTE_HEIGHT;
      const isBlack = !whiteKeys.includes(midi % 12);
      ctx.fillStyle = isBlack ? "#2a2f3a" : "#3a4050";
      ctx.fillRect(0, y, PIANO_WIDTH, NOTE_HEIGHT - 1);
      ctx.strokeStyle = "#1a1d24";
      ctx.lineWidth = 0.5;
      ctx.strokeRect(0, y, PIANO_WIDTH, NOTE_HEIGHT - 1);

      if (!isBlack) {
        ctx.fillStyle = "#6b7280";
        ctx.font = "10px monospace";
        ctx.textAlign = "right";
        ctx.fillText(midiToName(midi), PIANO_WIDTH - 6, y + NOTE_HEIGHT * 0.65);
      }
    }

    // ── 音符网格 ──
    // 竖线（节拍线）
    for (let beat = 0; beat <= S.totalBeats; beat++) {
      const barIndex = Math.floor(beat / S.beatsPerBar);
      const x = gridLeft + beat * BEAT_WIDTH + barIndex * BAR_GAP;
      const isBar = beat % S.beatsPerBar === 0;
      const isBeat = beat % (S.beatsPerBar / 4) === 0;

      ctx.strokeStyle = isBar ? "rgba(99,102,241,0.4)" : isBeat ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.04)";
      ctx.lineWidth = isBar ? 1.5 : 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, gridHeight);
      ctx.stroke();

      if (isBar && beat < S.totalBeats) {
        ctx.fillStyle = "#6b7280";
        ctx.font = "11px monospace";
        ctx.textAlign = "center";
        ctx.fillText("" + (barIndex + 1), x + (BEAT_WIDTH * S.beatsPerBar + BAR_GAP) / 2, gridHeight - 4);
      }
    }

    // 横线（音符行）
    for (let midi = MIDI_LOW; midi <= MIDI_HIGH; midi++) {
      const y = (MIDI_HIGH - midi) * NOTE_HEIGHT;
      const isC = midi % 12 === 0;
      ctx.strokeStyle = isC ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.03)";
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(gridLeft, y);
      ctx.lineTo(gridLeft + S.totalBeats * BEAT_WIDTH + bars * BAR_GAP, y);
      ctx.stroke();
    }

    // ── 已写入的音符 ──
    S.notes.forEach(function (note) {
      const barIndex = Math.floor(note.startBeat / S.beatsPerBar);
      const x = gridLeft + note.startBeat * BEAT_WIDTH + barIndex * BAR_GAP;
      const y = (MIDI_HIGH - note.pitch) * NOTE_HEIGHT;
      const w = note.length * BEAT_WIDTH;

      ctx.fillStyle = getNoteColor(note.pitch);
      ctx.fillRect(x + 1, y + 1, w - 1, NOTE_HEIGHT - 2);

      ctx.strokeStyle = "rgba(255,255,255,0.3)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 1, y + 1, w - 1, NOTE_HEIGHT - 2);

      if (w > 30) {
        ctx.fillStyle = "#fff";
        ctx.font = "10px monospace";
        ctx.textAlign = "center";
        ctx.fillText(midiToName(note.pitch), x + w / 2, y + NOTE_HEIGHT * 0.6);
      }
    });

    // ── 播放头 ──
    if (S.isPlaying) {
      const barIndex = Math.floor(S.playbackBeat / S.beatsPerBar);
      const px = gridLeft + S.playbackBeat * BEAT_WIDTH + barIndex * BAR_GAP;
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, gridHeight);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.moveTo(px - 6, 0);
      ctx.lineTo(px + 6, 0);
      ctx.lineTo(px, 8);
      ctx.closePath();
      ctx.fill();
    }
  };

  function getNoteColor(pitch) {
    const colors = [
      "#6366f1", "#8b5cf6", "#a78bfa", "#6366f1",
      "#7c3aed", "#8b5cf6", "#818cf8", "#a78bfa",
      "#6366f1", "#7c3aed", "#8b5cf6", "#818cf8",
    ];
    return colors[pitch % 12] || "#6366f1";
  }

  // ─── 网格坐标 ↔ 音符参数 ───
  function pxToParams(px, py) {
    const gridLeft = PIANO_WIDTH + PIANO_RIGHT_MARGIN;
    const snapBeat = snapToGrid(Math.max(0, px - gridLeft));
    const notePitch = Math.round(MIDI_HIGH - py / NOTE_HEIGHT);
    return {
      startBeat: snapBeat.beat,
      pitch: clamp(notePitch, MIDI_LOW, MIDI_HIGH),
    };
  }

  function snapToGrid(px) {
    // convert px to raw beat, then snap
    let beat = 0;
    let bars = 0;
    for (let b = 0; b < S.totalBeats; b++, beat++) {
      const barN = Math.floor(b / S.beatsPerBar);
      const x0 = beat * BEAT_WIDTH + barN * BAR_GAP;
      const x1 = (beat + 1) * BEAT_WIDTH + barN * BAR_GAP;
      if (px >= x0 && px < x1) {
        const frac = (px - x0) / BEAT_WIDTH;
        const snapped = Math.round(frac * S.subdivisions) / S.subdivisions;
        return { beat: b + snapped, barIndex: barN };
      }
    }
    return { beat: S.totalBeats, barIndex: Math.floor(S.totalBeats / S.beatsPerBar) };
  }

  function findNoteAt(px, py) {
    const params = pxToParams(px, py);
    return S.notes.findIndex(function (n) {
      return n.pitch === params.pitch &&
        params.startBeat >= n.startBeat - 0.1 &&
        params.startBeat <= n.startBeat + n.length + 0.1;
    });
  }

  // ─── Canvas 鼠标事件 ───
  let mouseDown = false;
  let dragNoteIdx = -1;
  let dragEdge = null; // "start" | "end" | null
  let previewTimeout = null;

  function bindCanvasEvents() {
    const canvas = S.canvas;
    if (!canvas) return;

    canvas.addEventListener("mousedown", function (e) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      const gridLeft = PIANO_WIDTH + PIANO_RIGHT_MARGIN;
      if (px < gridLeft) return; // ignore piano key clicks

      const idx = findNoteAt(px, py);
      if (e.button === 2) {
        // right click = delete
        if (idx >= 0) {
          S.notes.splice(idx, 1);
          DAW.draw();
          DAW.updateNoteCount();
        }
        e.preventDefault();
        return;
      }

      mouseDown = true;
      if (idx >= 0) {
        dragNoteIdx = idx;
        dragEdge = null;
        // check if near edge
        const note = S.notes[idx];
        const barN = Math.floor(note.startBeat / S.beatsPerBar);
        const nx = gridLeft + note.startBeat * BEAT_WIDTH + barN * BAR_GAP;
        const nw = note.length * BEAT_WIDTH;
        if (px - nx < 8) dragEdge = "start";
        else if (nx + nw - px < 8) dragEdge = "end";
      } else {
        dragNoteIdx = -1;
        const params = pxToParams(px, py);
        const step = 1 / S.subdivisions;
        S.notes.push({
          startBeat: params.startBeat,
          length: step,
          pitch: params.pitch,
        });
        dragNoteIdx = S.notes.length - 1;
        dragEdge = "end";
        // 自动扩展总节拍数以容纳新音符
        if (params.startBeat + step > S.totalBeats) {
          S.totalBeats = Math.ceil((params.startBeat + step) / 4) * 4 + 4;
          updateLoopEnd();
          DAW.resize();
        }
        previewNote(params.pitch);
        DAW.updateNoteCount();
      }
      DAW.draw();
    });

    canvas.addEventListener("mousemove", function (e) {
      if (!mouseDown || dragNoteIdx < 0) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const params = pxToParams(px, 0);

      const note = S.notes[dragNoteIdx];
      if (!note) return;

      if (dragEdge === "start") {
        const newStart = Math.min(params.startBeat, note.startBeat + note.length - 0.1);
        note.length = note.startBeat + note.length - newStart;
        note.startBeat = Math.max(0, newStart);
      } else if (dragEdge === "end") {
        note.length = Math.max(1 / S.subdivisions, params.startBeat - note.startBeat);
      } else {
        const offset = params.startBeat - note.startBeat;
        note.startBeat = clamp(note.startBeat + offset * 0.1, 0, S.totalBeats - note.length);
      }
      DAW.draw();
    });

    canvas.addEventListener("mouseup", function () {
      if (dragNoteIdx >= 0) {
        sortNotes();
        DAW.draw();
        DAW.updateNoteCount();
      }
      mouseDown = false;
      dragNoteIdx = -1;
      dragEdge = null;
    });

    canvas.addEventListener("mouseleave", function () {
      mouseDown = false;
      dragNoteIdx = -1;
      dragEdge = null;
    });

    canvas.addEventListener("dblclick", function (e) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const idx = findNoteAt(px, py);
      if (idx >= 0) {
        S.notes.splice(idx, 1);
        DAW.draw();
        DAW.updateNoteCount();
      }
    });

    canvas.addEventListener("contextmenu", function (e) {
      e.preventDefault();
    });

    // 滚轮缩放 BPM
    canvas.addEventListener("wheel", function (e) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        var delta = e.deltaY > 0 ? -10 : 10;
        S.bpm = clamp(S.bpm + delta, 40, 300);
        var bpmInput = document.getElementById("dawBpm");
        if (bpmInput) bpmInput.value = S.bpm;
      }
    });
  }

  function sortNotes() {
    S.notes.sort(function (a, b) {
      if (a.startBeat !== b.startBeat) return a.startBeat - b.startBeat;
      return b.pitch - a.pitch;
    });
  }

  // ─── 工具栏事件 ───
  function bindToolbarEvents() {
    const playBtn = document.getElementById("dawPlayBtn");
    const stopBtn = document.getElementById("dawStopBtn");
    const clearBtn = document.getElementById("dawClearBtn");
    const bpmInput = document.getElementById("dawBpm");
    const instrumentSelect = document.getElementById("dawInstrument");
    const quantizeSelect = document.getElementById("dawQuantize");
    const chordBtn = document.getElementById("dawChordBtn");
    const chordSelect = document.getElementById("dawChordSelect");
    const genBtn = document.getElementById("dawGenBtn");

    if (playBtn) {
      playBtn.addEventListener("click", function () {
        if (S.isPlaying) {
          DAW.stop();
        } else {
          DAW.play();
        }
      });
    }

    if (stopBtn) {
      stopBtn.addEventListener("click", function () {
        DAW.stop();
        S.playbackBeat = 0;
        DAW.draw();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        S.notes = [];
        DAW.draw();
        DAW.updateNoteCount();
      });
    }

    if (bpmInput) {
      bpmInput.addEventListener("change", function () {
        S.bpm = clamp(parseInt(bpmInput.value) || 120, 40, 300);
        DAW.draw();
      });
    }

    if (instrumentSelect) {
      instrumentSelect.addEventListener("change", function () {
        S.instrumentName = instrumentSelect.value;
        switchInstrument(S.instrumentName);
      });
    }

    if (quantizeSelect) {
      quantizeSelect.addEventListener("change", function () {
        S.subdivisions = parseInt(quantizeSelect.value);
      });
    }

    if (chordBtn) {
      chordBtn.addEventListener("click", function () {
        if (chordSelect) chordSelect.classList.toggle("hidden");
      });
    }

    if (chordSelect) {
      chordSelect.addEventListener("change", function () {
        const val = chordSelect.value;
        if (!val) return;
        writeChordProgression(val);
        chordSelect.classList.add("hidden");
      });
    }

    // 新增：AI 生成音乐按钮
    if (genBtn) {
      genBtn.addEventListener("click", function () {
        if (window.openSunoGenerate) window.openSunoGenerate();
      });
    }

    // 测试声音按钮
    var testBtn = document.getElementById("dawTestSoundBtn");
    if (testBtn) {
      testBtn.addEventListener("click", function () {
        DAW.testSound();
      });
    }
  }

  function switchInstrument(name) {
    if (name === "piano") {
      _instrumentParams = { oscType: "triangle", masterVol: 0.5 };
    } else if (name === "synth") {
      _instrumentParams = { oscType: "sawtooth", masterVol: 0.35 };
    } else if (name === "guitar") {
      _instrumentParams = { oscType: "triangle", masterVol: 0.4 };
    } else if (name === "organ") {
      _instrumentParams = { oscType: "square", masterVol: 0.35 };
    }
    console.log("[audio] Instrument switched to:", name, _instrumentParams);
  }

  // ─── 和弦写入 ───
  const CHORD_NOTES = {
    "Am": [69, 72, 76],      // A4, C5, E5
    "F": [65, 69, 72],       // F4, A4, C5
    "C": [60, 64, 67],       // C4, E4, G4
    "G": [67, 71, 74],      // G4, B4, D5
    "Cm": [60, 63, 67],      // C4, Eb4, G4
    "Dm": [62, 65, 69],      // D4, F4, A4
    "Bb": [58, 62, 65],      // Bb3, D4, F4
    "Ab": [56, 60, 63],      // Ab3, C4, Eb4
    "I": [60, 64, 67],       // C major as I
    "IV": [65, 69, 72],      // F major as IV
    "V": [67, 71, 74],      // G major as V
  };

  function writeChordProgression(progressionStr) {
    const chords = progressionStr.split("|");
    const beatsPerChord = Math.max(1, Math.floor(S.totalBeats / chords.length));

    S.notes = [];
    chords.forEach(function (chordName, idx) {
      const notes = CHORD_NOTES[chordName.trim()] || CHORD_NOTES["C"];
      const startBeat = idx * beatsPerChord;
      notes.forEach(function (pitch) {
        S.notes.push({
          startBeat: startBeat,
          length: beatsPerChord * 0.85,
          pitch: pitch,
        });
      });
    });

    sortNotes();
    DAW.draw();
    DAW.updateNoteCount();
    const chordSelect = document.getElementById("dawChordSelect");
    if (chordSelect) chordSelect.value = "";
  }

  // ─── 播放/停止 ───
  DAW.play = function () {
    var ctx = getAudioCtx();
    if (!ctx) { console.warn("No AudioContext"); return; }

    ensureAudioRunning(function (err) {
      if (err) { console.error("Audio start failed:", err); return; }
      S.isPlaying = true;
      S.notes.forEach(function (n) { n._played = false; });
      _lastTransportBeat = -1;
      _transportStartTime = ctx.currentTime;

      if (_transportRafId) cancelAnimationFrame(_transportRafId);
      transportTick();

      var playBtn = document.getElementById("dawPlayBtn");
      if (playBtn) playBtn.textContent = "\u23F8";
      console.log("DAW playing, notes:", S.notes.length, "bpm:", S.bpm);
    });
  };

  DAW.stop = function () {
    S.isPlaying = false;
    S.playbackBeat = 0;
    S.notes.forEach(function (n) { n._played = false; });
    stopAllNotes();
    if (_transportRafId) { cancelAnimationFrame(_transportRafId); _transportRafId = null; }
    var playBtn = document.getElementById("dawPlayBtn");
    if (playBtn) playBtn.textContent = "\u25B6";
    DAW.draw();
  };

  // 测试声音按钮
  DAW.testSound = function () {
    var ctx = getAudioCtx();
    if (!ctx) { alert("浏览器不支持 Web Audio API"); return; }
    console.log("[audio] testSound: ctx.state=" + ctx.state + " sampleRate=" + ctx.sampleRate);

    // 直接创建振荡器播放（绕过 playNoteRaw）
    function playTone(freq, delaySec) {
      var t = ctx.currentTime + (delaySec || 0);
      try {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.35, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.65);
        console.log("[audio] testTone: " + freq.toFixed(1) + "Hz at t=" + t.toFixed(3));
      } catch (e) {
        console.error("[audio] testTone failed:", e);
      }
    }

    function doPlay() {
      console.log("[audio] testSound: playing C-E-G-C via direct osc");
      playTone(261.63, 0);    // C4
      playTone(329.63, 0.25); // E4
      playTone(392.00, 0.5);  // G4
      playTone(523.25, 0.75); // C5
    }

    if (ctx.state === "running") {
      doPlay();
    } else {
      console.log("[audio] testSound: resuming ctx...");
      ctx.resume().then(function () {
        console.log("[audio] testSound: resumed, state=" + ctx.state);
        doPlay();
      }).catch(function (e) {
        alert("音频恢复失败: " + e.message + "\n\n请先点击 DAW 区域任意位置后再试");
      });
    }
  };

  function previewNote(pitch) {
    if (!_audioCtx) getAudioCtx();
    ensureAudioRunning(function (err) {
      if (err) return;
      playNoteRaw(pitch, 0.4);
    });
  }

  DAW.startRecording = function () {
    S.isRecording = true;
    DAW.play();
  };

  DAW.stopRecording = function () {
    S.isRecording = false;
    DAW.stop();
  };

  DAW.updateNoteCount = function () {
    const el = document.getElementById("dawNoteCount");
    if (el) el.textContent = S.notes.length + " 音符";
  };

  // ─── 写入和弦到 DAW ───
  DAW.loadChordProgression = function (chordStr) {
    if (!chordStr) return;
    const parts = chordStr.match(/[CDEFGAB][#b]?(?:m|maj|min|dim)?/gi);
    if (!parts || parts.length === 0) return;

    let beat = 0;
    const beatsPer = 4;
    S.notes = [];
    parts.forEach(function (ch, idx) {
      const name = ch.replace(/maj/i, "").replace(/min/i, "m").replace(/dim/i, "");
      const notes = CHORD_NOTES[name] || [60, 64, 67];
      notes.forEach(function (p) {
        S.notes.push({ startBeat: beat, length: beatsPer * 0.85, pitch: p });
      });
      beat += beatsPer;
    });

    S.totalBeats = Math.max(S.totalBeats, beat);
    sortNotes();
    DAW.draw();
    DAW.updateNoteCount();
  };

  // ─── 从外部写入音符（哼唱录制回调） ───
  DAW.addNotesFromHum = function (noteArray) {
    if (!noteArray || noteArray.length === 0) return;
    noteArray.forEach(function (n) {
      var sb = n.startBeat || n.start || 0;
      var len = n.length || n.duration || 1 / S.subdivisions;
      var p = n.pitch || n.midi || 60;
      S.notes.push({
        startBeat: sb,
        length: Math.max(0.125, len),
        pitch: Math.round(p),
      });
    });
    // 扩展 totalBeats 以容纳所有音符
    var maxEnd = 0;
    S.notes.forEach(function (n) {
      var end = n.startBeat + n.length;
      if (end > maxEnd) maxEnd = end;
    });
    if (maxEnd > S.totalBeats) {
      S.totalBeats = Math.ceil(maxEnd / 4) * 4 + 4;
      updateLoopEnd();
    }
    sortNotes();
    DAW.draw();
    DAW.updateNoteCount();
    console.log("Added", noteArray.length, "notes from hum, total:", S.notes.length);
  };

  // ─── 导出音符摘要（供 Suno 生成） ───
  DAW.getNotesSummary = function () {
    if (S.notes.length === 0) return null;

    // 统计音符范围和密度
    var pitches = S.notes.map(function (n) { return n.pitch; });
    var minP = Math.min.apply(null, pitches);
    var maxP = Math.max.apply(null, pitches);
    var totalBeatsUsed = 0;
    var beatOccupancy = {};
    S.notes.forEach(function (n) {
      for (var b = Math.floor(n.startBeat); b < Math.ceil(n.startBeat + n.length); b++) {
        beatOccupancy[b] = (beatOccupancy[b] || 0) + 1;
        totalBeatsUsed = Math.max(totalBeatsUsed, b + 1);
      }
    });

    // 取前 24 个音符作为旋律描述
    var melodyNotes = S.notes.slice(0, 24).map(function (n) {
      return midiToName(n.pitch) + "(" + n.length.toFixed(1) + "b)";
    }).join(", ");

    // 和弦检测：同一时刻有多个音符 = 和弦
    var chordCount = 0;
    Object.keys(beatOccupancy).forEach(function (b) {
      if (beatOccupancy[b] >= 2) chordCount++;
    });
    var isChordal = chordCount > totalBeatsUsed * 0.3;

    // 计算总小节数（用于 Suno 延长/翻唱模式选择）
    var totalBars = Math.ceil(totalBeatsUsed / S.beatsPerBar);

    var summary = {
      noteCount: S.notes.length,
      bpm: S.bpm,
      noteRange: midiToName(minP) + " ~ " + midiToName(maxP),
      melodySnippet: melodyNotes,
      totalBeats: Math.ceil(totalBeatsUsed),
      totalBars: totalBars,
      beatsPerBar: S.beatsPerBar,
      isChordal: isChordal,
      instrument: S.instrumentName,
      prompt: [
        isChordal ? "A chord progression" : "A melody",
        "in " + midiToName(minP) + " to " + midiToName(maxP) + " range",
        "at " + S.bpm + " BPM",
        S.instrumentName === "piano" ? "with piano sound" : "",
        "notes: " + melodyNotes,
      ].filter(Boolean).join(", "),
    };
    return summary;
  };

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  // 页面加载时自动初始化
  window.addEventListener("load", function () {
    setTimeout(function () { DAW.init(); }, 100);
  });
})();
