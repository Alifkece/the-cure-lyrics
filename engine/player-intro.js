/*
  Music Player Intro Controller
  - Non-invasive overlay on top of the original lyric-code engine.
  - Does NOT alter SONG.start, lyrics.lrc, lyric-code.js, or the original lyric clock.
  - Plays music/the-cure.mp3 cleanly, runs a 4.0s active playback countdown,
    pauses/resumes cleanly, and reveals the original lyric animation.
*/
(() => {
  const S = window.SONG || {};
  const INTRO_DURATION = 6.0;
  const COVER_SRC = S.cover || "../../assets/covers/the-cure-cover.jpg";
  const AUDIO_SRC = S.audio || "../../music/the-cure.mp3";
  const PREFERRED_START = typeof S.start === "number" ? S.start : 0;

  let overlay = null;
  let playBtn = null;
  let fillEl = null;
  let curTimeEl = null;
  let durTimeEl = null;
  let hintEl = null;
  let countdownEl = null;
  let waveBars = [];

  let audio = null;
  let audioCtx = null;
  let analyser = null;
  let freqData = null;

  let activePlayed = 0;
  let lastTick = null;
  let introDone = false;
  let exitStarted = false;
  let fullscreenTried = false;
  let initialSeekApplied = false;

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function tryFullscreen() {
    if (fullscreenTried) return;
    fullscreenTried = true;
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        const p = el.requestFullscreen();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch (_) {}
  }

  function buildUI() {
    const barsHtml = Array.from({ length: 28 }, (_, i) => {
      const maxH = 38 + ((i * 37) % 60);
      const spd = (0.48 + ((i * 19) % 45) / 100).toFixed(2);
      const del = (-((i * 0.13) % 1.2)).toFixed(2);
      return `<span style="--maxh:${maxH}%;--spd:${spd}s;--del:${del}s"></span>`;
    }).join("");

    const wrap = document.createElement("div");
    wrap.id = "playerIntro";
    wrap.innerHTML = `
      <div class="pi-card" role="region" aria-label="Music Player Intro">
        <div class="pi-badge">
          <span class="pi-badge-dot" id="piStateLabel">READY</span>
          <span id="piCountdown">INTRO · 06.0s</span>
        </div>

        <div class="pi-cover-wrap">
          <img class="pi-cover-img" id="piCoverImg" src="${COVER_SRC}" alt="${S.title || "The Cure"} Cover">
          <div class="pi-cover-fallback" id="piCoverFallback">
            <strong>${(S.title || "THE CURE").toUpperCase()}</strong>
            <span>${(S.artist || "OLIVIA RODRIGO").toUpperCase()}</span>
          </div>
        </div>

        <div class="pi-meta">
          <h1 class="pi-title">${S.title || "The Cure"}</h1>
          <p class="pi-artist">${S.artist || "Olivia Rodrigo"}</p>
        </div>

        <div class="pi-wave" id="piWave" aria-hidden="true">${barsHtml}</div>

        <div class="pi-progress-wrap">
          <div class="pi-bar"><div class="pi-bar-fill" id="piBarFill"></div></div>
          <div class="pi-times">
            <span id="piCurTime">0:00</span>
            <span id="piDurTime">--:--</span>
          </div>
        </div>

        <div class="pi-controls">
          <button type="button" class="pi-play-btn" id="piPlayBtn" aria-label="Play or Pause">
            <svg class="pi-icon-play" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
            <svg class="pi-icon-pause" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
          </button>
        </div>

        <div class="pi-status-hint" id="piHint">Press play to begin</div>
      </div>
    `;
    document.body.appendChild(wrap);

    overlay = wrap;
    playBtn = document.getElementById("piPlayBtn");
    fillEl = document.getElementById("piBarFill");
    curTimeEl = document.getElementById("piCurTime");
    durTimeEl = document.getElementById("piDurTime");
    hintEl = document.getElementById("piHint");
    countdownEl = document.getElementById("piCountdown");
    waveBars = [...document.querySelectorAll("#piWave span")];

    const img = document.getElementById("piCoverImg");
    const fb = document.getElementById("piCoverFallback");
    img.addEventListener("error", () => {
      img.style.display = "none";
      fb.classList.add("show");
    });

    playBtn.addEventListener("click", togglePlayback);
  }

  function applySafeStartSeek() {
    if (!audio || initialSeekApplied) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      initialSeekApplied = true;
      if (PREFERRED_START > 0 && PREFERRED_START < audio.duration - 1) {
        try { audio.currentTime = PREFERRED_START; } catch (_) {}
      }
    }
  }

  function ensureAudio() {
    if (!audio) {
      audio = new Audio(AUDIO_SRC);
      audio.preload = "auto";
      audio.addEventListener("loadedmetadata", () => {
        applySafeStartSeek();
        if (durTimeEl && Number.isFinite(audio.duration)) {
          durTimeEl.textContent = fmtTime(audio.duration);
        }
      });
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const src = audioCtx.createMediaElementSource(audio);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
        freqData = new Uint8Array(analyser.frequencyBinCount);
      } catch (_) {
        analyser = null;
      }
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audio;
  }

  function syncPlayingVisuals(isPlaying) {
    if (!overlay) return;
    overlay.classList.toggle("is-playing", isPlaying);
    const lbl = document.getElementById("piStateLabel");
    if (lbl) lbl.textContent = isPlaying ? "PLAYING" : (activePlayed > 0 ? "PAUSED" : "READY");
    if (hintEl && !exitStarted) {
      hintEl.textContent = isPlaying
        ? "Entering lyric sequence..."
        : (activePlayed > 0 ? "Paused · Press play or Space to resume" : "Press play to begin");
    }
  }

  function togglePlayback() {
    if (introDone) return;
    tryFullscreen();

    const aud = ensureAudio();
    if (!aud) return;

    if (aud.paused) {
      applySafeStartSeek();
      const p = aud.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          applySafeStartSeek();
          lastTick = performance.now() / 1000;
          syncPlayingVisuals(true);
        }).catch(() => {
          if (hintEl) hintEl.textContent = "Click play again to allow audio";
        });
      } else {
        lastTick = performance.now() / 1000;
        syncPlayingVisuals(true);
      }
    } else {
      aud.pause();
      lastTick = null;
      syncPlayingVisuals(false);
    }
  }

  function finishIntro() {
    if (exitStarted) return;
    exitStarted = true;
    introDone = true;

    const crt = document.getElementById("crt");
    if (crt) {
      crt.classList.remove("boot", "off");
      void crt.offsetWidth;
      crt.classList.add("boot");
    }
    if (typeof window.seekTo === "function") {
      window.seekTo(PREFERRED_START);
    }

    if (overlay) {
      overlay.classList.add("intro-exit");
      setTimeout(() => {
        if (overlay) overlay.classList.add("intro-hidden");
      }, 1200);
    }
  }

  function tick() {
    const now = performance.now() / 1000;

    if (audio) {
      const isPlaying = !audio.paused && !audio.ended;
      syncPlayingVisuals(isPlaying);

      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;

      if (curTimeEl) curTimeEl.textContent = fmtTime(cur);
      if (durTimeEl) durTimeEl.textContent = dur > 0 ? fmtTime(dur) : "--:--";
      if (fillEl && dur > 0) {
        const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
        fillEl.style.width = pct.toFixed(2) + "%";
      }

      if (isPlaying && !introDone) {
        if (lastTick !== null) {
          const dt = Math.min(0.25, Math.max(0, now - lastTick));
          activePlayed += dt;
        }
        lastTick = now;

        if (analyser && freqData) {
          analyser.getByteFrequencyData(freqData);
          for (let i = 0; i < waveBars.length; i++) {
            const bin = Math.min(freqData.length - 1, 1 + i * 2);
            const v = freqData[bin] / 255;
            const h = Math.max(18, Math.min(100, Math.round(18 + v * 82)));
            waveBars[i].style.height = h + "%";
          }
        }
      } else {
        lastTick = null;
      }

      const rem = Math.max(0, INTRO_DURATION - activePlayed);
      if (countdownEl) countdownEl.textContent = `INTRO · ${rem.toFixed(1).padStart(4, "0")}s`;

      if (!introDone && activePlayed >= INTRO_DURATION) {
        finishIntro();
      }
    }

    if (!introDone) {
      requestAnimationFrame(tick);
    }
  }

  window.addEventListener("keydown", (e) => {
    if (e.code !== "Space") return;
    if (!introDone) {
      e.preventDefault();
      e.stopImmediatePropagation();
      togglePlayback();
    } else if (audio) {
      if (audio.paused) {
        audio.play().catch(() => {});
      } else {
        audio.pause();
      }
    }
  }, true);

  function init() {
    buildUI();
    requestAnimationFrame(tick);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
