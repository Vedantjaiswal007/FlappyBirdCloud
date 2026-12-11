(() => {
  "use strict";

  /**
   * Central configuration for physics, difficulty progression, and milestones.
   */
  const CONFIG = {
    canvasWidth: 420,
    canvasHeight: 600,
    groundHeight: 84,
    birdX: 112,
    birdRadius: 14,
    gravity: 1380,          // px/s^2
    flapVelocity: -415,     // px/s
    maxFallSpeed: 640,      // px/s
    pipeWidth: 64,
    pipeCapHeight: 24,
    pipeCapOverhang: 5,
    minPipeTopMargin: 60,
    minPipeBottomMargin: 60,
    restartCooldownMs: 380,
    maxLeaderboardEntries: 10,
    storageKeys: {
      nickname: "flappy_arcade_v1_nickname",
      bestByPlayer: "flappy_arcade_v1_best_by_player",
      leaderboard: "flappy_arcade_v1_local_leaderboard",
      muted: "flappy_arcade_v1_muted"
    },
    medals: [
      { id: "platinum", label: "PLATINUM PIXEL", short: "P", minScore: 50, className: "medal-platinum" },
      { id: "gold",     label: "GOLD LEGEND",    short: "G", minScore: 35, className: "medal-gold" },
      { id: "silver",   label: "SILVER ACE",     short: "S", minScore: 20, className: "medal-silver" },
      { id: "bronze",   label: "BRONZE WING",    short: "B", minScore: 10, className: "medal-bronze" }
    ]
  };

  /**
   * Computes difficulty parameters for a given score.
   * Difficulty ramps smoothly and unlocks moving pipes at higher tiers.
   */
  function getDifficultyProfile(score) {
    const level = Math.min(6, 1 + Math.floor(score / 6));
    const progress = Math.min(1, score / 45);

    const pipeSpeed = 168 + progress * 112;           // 168 -> 280 px/s
    const pipeGap = Math.round(150 - progress * 40);  // 150 -> 110 px
    const spawnIntervalPx = 228 - progress * 24;      // 228 -> 204 px spacing
    const movingPipeChance = score >= 15 ? Math.min(0.65, (score - 12) * 0.025) : 0;
    const movingPipeAmplitude = score >= 15 ? Math.min(46, 20 + (score - 15) * 0.8) : 0;
    const movingPipeSpeed = 1.6 + progress * 1.4;

    return {
      level,
      progress,
      pipeSpeed,
      pipeGap,
      spawnIntervalPx,
      movingPipeChance,
      movingPipeAmplitude,
      movingPipeSpeed
    };
  }

  /**
   * Determines medal earned for a score and next milestone hint.
   */
  function evaluateMedal(score) {
    const earned = CONFIG.medals.find((m) => score >= m.minScore) || null;
    const ascending = [...CONFIG.medals].reverse();
    const nextMedal = ascending.find((m) => score < m.minScore) || null;
    return { earned, nextMedal };
  }

  /**
   * Local persistence adapter.
   * Designed with clean async-compatible boundaries so Firebase/Firestore
   * cloud storage can replace or sync with these methods in a future phase.
   */
  const LocalStorageAdapter = {
    _safeRead(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },

    _safeWrite(key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Ignore storage quota / privacy mode errors gracefully.
      }
    },

    getNickname() {
      try {
        return window.localStorage.getItem(CONFIG.storageKeys.nickname) || "";
      } catch {
        return "";
      }
    },

    setNickname(nickname) {
      try {
        window.localStorage.setItem(CONFIG.storageKeys.nickname, nickname);
      } catch {
        // Ignore storage errors gracefully.
      }
    },

    getMuted() {
      return Boolean(this._safeRead(CONFIG.storageKeys.muted, false));
    },

    setMuted(isMuted) {
      this._safeWrite(CONFIG.storageKeys.muted, Boolean(isMuted));
    },

    getPersonalBest(nickname) {
      if (!nickname) return 0;
      const map = this._safeRead(CONFIG.storageKeys.bestByPlayer, {});
      return Number(map[nickname] || 0);
    },

    updatePersonalBest(nickname, score) {
      const map = this._safeRead(CONFIG.storageKeys.bestByPlayer, {});
      const prev = Number(map[nickname] || 0);
      const isNewBest = score > prev;
      if (isNewBest) {
        map[nickname] = score;
        this._safeWrite(CONFIG.storageKeys.bestByPlayer, map);
      }
      return { bestScore: Math.max(prev, score), isNewBest };
    },

    getLeaderboard() {
      const rows = this._safeRead(CONFIG.storageKeys.leaderboard, []);
      return Array.isArray(rows) ? rows : [];
    },

    submitScore({ nickname, score, level, medalId }) {
      const current = this.getLeaderboard();
      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        nickname,
        score,
        level,
        medalId: medalId || "none",
        createdAt: new Date().toISOString(),
        source: "LOCAL"
      };

      const next = [...current, entry]
        .sort((a, b) => b.score - a.score || a.createdAt.localeCompare(b.createdAt))
        .slice(0, CONFIG.maxLeaderboardEntries);

      this._safeWrite(CONFIG.storageKeys.leaderboard, next);
      return next;
    },

    clearLeaderboard() {
      this._safeWrite(CONFIG.storageKeys.leaderboard, []);
      return [];
    }
  };

  /**
   * Retro 8-bit Web Audio synthesizer (no external audio assets required).
   */
  class SoundEngine {
    constructor(initialMuted = false) {
      this.muted = initialMuted;
      this.ctx = null;
    }

    _ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
    }

    _tone({ type = "square", startFreq, endFreq, duration, volume = 0.08, delay = 0 }) {
      const ctx = this._ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(startFreq, now);
      if (endFreq && endFreq !== startFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }

      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.01);
    }

    playFlap() {
      this._tone({ type: "square", startFreq: 280, endFreq: 540, duration: 0.09, volume: 0.07 });
    }

    playScore() {
      this._tone({ type: "square", startFreq: 784, endFreq: 784, duration: 0.07, volume: 0.07 });
      this._tone({ type: "square", startFreq: 1046, endFreq: 1046, duration: 0.13, volume: 0.07, delay: 0.06 });
    }

    playMilestone() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        this._tone({ type: "triangle", startFreq: freq, endFreq: freq, duration: 0.1, volume: 0.09, delay: idx * 0.065 });
      });
    }

    playHit() {
      this._tone({ type: "sawtooth", startFreq: 190, endFreq: 55, duration: 0.22, volume: 0.12 });
    }

    playSwoosh() {
      this._tone({ type: "triangle", startFreq: 340, endFreq: 190, duration: 0.09, volume: 0.05 });
    }
  }

  /**
   * Canvas 2D retro arcade renderer.
   */
  class GameRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.clouds = [
        { x: 40, y: 84, scale: 1.0, speed: 14 },
        { x: 205, y: 128, scale: 0.85, speed: 10 },
        { x: 350, y: 68, scale: 1.15, speed: 17 }
      ];
    }

    updateScenery(dt, scrollFactor = 1) {
      for (const cloud of this.clouds) {
        cloud.x -= cloud.speed * scrollFactor * dt;
        if (cloud.x < -90) {
          cloud.x = CONFIG.canvasWidth + 50;
        }
      }
    }

    render(state) {
      const ctx = this.ctx;
      const W = CONFIG.canvasWidth;
      const H = CONFIG.canvasHeight;
      const groundY = H - CONFIG.groundHeight;

      this._drawSkyAndBackdrop(ctx, W, groundY, state);
      this._drawPipes(ctx, state.pipes, groundY, state.difficulty.level);
      this._drawGround(ctx, W, H, groundY, state.groundOffset);
      this._drawParticles(ctx, state.particles);
      this._drawBird(ctx, state.bird, state.elapsedTime);
      this._drawPopups(ctx, state.popups);

      if (state.mode === "PLAYING" || state.mode === "DYING") {
        this._drawInGameHud(ctx, W, state);
      }
    }

    _drawSkyAndBackdrop(ctx, W, groundY, state) {
      // Shift sky palette slightly across difficulty levels for arcade atmosphere
      const lvl = state.difficulty.level;
      let topColor = "#3ba4d9";
      let bottomColor = "#9de8f7";
      let cityColor = "#68b5c9";

      if (lvl >= 3 && lvl < 5) {
        topColor = "#4e4ca8";
        bottomColor = "#f4976c";
        cityColor = "#7c5e99";
      } else if (lvl >= 5) {
        topColor = "#131738";
        bottomColor = "#3b2d68";
        cityColor = "#23254f";
      }

      const grad = ctx.createLinearGradient(0, 0, 0, groundY);
      grad.addColorStop(0, topColor);
      grad.addColorStop(1, bottomColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, groundY);

      // Stars at higher night tier
      if (lvl >= 5) {
        ctx.fillStyle = "rgba(255, 255, 230, 0.75)";
        const stars = [
          [42, 44], [110, 82], [176, 36], [250, 74], [322, 42], [382, 96], [82, 148], [294, 134]
        ];
        for (const [sx, sy] of stars) {
          ctx.fillRect(sx, sy, 3, 3);
        }
      }

      // Pixel clouds
      for (const cloud of this.clouds) {
        this._drawPixelCloud(ctx, cloud.x, cloud.y, cloud.scale, lvl >= 5 ? "rgba(186, 200, 255, 0.3)" : "rgba(255, 255, 255, 0.85)");
      }

      // Distant pixel skyline silhouette
      const buildingPattern = [48, 72, 36, 90, 58, 42, 82, 62, 40, 74, 52];
      const bw = Math.ceil(W / buildingPattern.length) + 4;
      const parallax = (state.groundOffset * 0.2) % bw;
      ctx.fillStyle = cityColor;
      for (let i = -1; i <= buildingPattern.length; i++) {
        const idx = ((i % buildingPattern.length) + buildingPattern.length) % buildingPattern.length;
        const bh = buildingPattern[idx];
        const bx = Math.floor(i * bw - parallax);
        ctx.fillRect(bx, groundY - bh, bw - 2, bh);
      }

      // Foreground low pixel bushes
      ctx.fillStyle = lvl >= 5 ? "#1f4e3d" : "#64c466";
      const bushStep = 44;
      const bushShift = (state.groundOffset * 0.45) % bushStep;
      for (let x = -bushStep; x < W + bushStep; x += bushStep) {
        ctx.beginPath();
        ctx.arc(x - bushShift + 22, groundY, 20, Math.PI, 0);
        ctx.fill();
      }
    }

    _drawPixelCloud(ctx, x, y, scale, color) {
      ctx.fillStyle = color;
      const s = scale;
      ctx.fillRect(x, y, 52 * s, 16 * s);
      ctx.fillRect(x + 10 * s, y - 10 * s, 32 * s, 12 * s);
      ctx.fillRect(x + 18 * s, y - 16 * s, 16 * s, 8 * s);
    }

    _drawPipes(ctx, pipes, groundY, level) {
      const baseGreen = level >= 4 ? "#48a868" : "#6ec836";
      const lightGreen = level >= 4 ? "#7be09c" : "#a3ee68";
      const darkGreen = level >= 4 ? "#23693b" : "#3f8719";

      for (const pipe of pipes) {
        const topHeight = pipe.gapY - pipe.gap / 2;
        const bottomY = pipe.gapY + pipe.gap / 2;
        const bottomHeight = Math.max(0, groundY - bottomY);

        this._drawPipeSegment(ctx, pipe.x, 0, CONFIG.pipeWidth, topHeight, true, baseGreen, lightGreen, darkGreen);
        this._drawPipeSegment(ctx, pipe.x, bottomY, CONFIG.pipeWidth, bottomHeight, false, baseGreen, lightGreen, darkGreen);
      }
    }

    _drawPipeSegment(ctx, x, y, w, h, capAtBottom, baseColor, highlightColor, shadowColor) {
      if (h <= 0) return;

      // Pipe shaft
      ctx.fillStyle = baseColor;
      ctx.fillRect(x, y, w, h);

      // Left highlight & right shadow for 8-bit bevel look
      ctx.fillStyle = highlightColor;
      ctx.fillRect(x + 6, y, 8, h);
      ctx.fillRect(x + 17, y, 3, h);

      ctx.fillStyle = shadowColor;
      ctx.fillRect(x + w - 12, y, 12, h);

      ctx.strokeStyle = "#162614";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, h);

      // Pipe rim cap
      const capH = Math.min(CONFIG.pipeCapHeight, h);
      const capW = w + CONFIG.pipeCapOverhang * 2;
      const capX = x - CONFIG.pipeCapOverhang;
      const capY = capAtBottom ? y + h - capH : y;

      ctx.fillStyle = baseColor;
      ctx.fillRect(capX, capY, capW, capH);

      ctx.fillStyle = highlightColor;
      ctx.fillRect(capX + 6, capY + 2, 10, capH - 4);

      ctx.fillStyle = shadowColor;
      ctx.fillRect(capX + capW - 14, capY + 2, 12, capH - 4);

      ctx.strokeStyle = "#162614";
      ctx.lineWidth = 3;
      ctx.strokeRect(capX, capY, capW, capH);
    }

    _drawGround(ctx, W, H, groundY, offset) {
      // Grass trim
      ctx.fillStyle = "#73bf2e";
      ctx.fillRect(0, groundY, W, 16);

      // Diagonal arcade chevron stripes on grass trim
      const stripeW = 24;
      const shift = offset % stripeW;
      ctx.fillStyle = "#52981c";
      for (let x = -stripeW; x < W + stripeW; x += stripeW) {
        ctx.beginPath();
        ctx.moveTo(x - shift, groundY + 16);
        ctx.lineTo(x - shift + 10, groundY);
        ctx.lineTo(x - shift + 20, groundY);
        ctx.lineTo(x - shift + 10, groundY + 16);
        ctx.closePath();
        ctx.fill();
      }

      // Earth body
      ctx.fillStyle = "#ded895";
      ctx.fillRect(0, groundY + 16, W, H - groundY - 16);

      // Pixel border line
      ctx.fillStyle = "#2b2116";
      ctx.fillRect(0, groundY, W, 3);
      ctx.fillStyle = "#543847";
      ctx.fillRect(0, groundY + 16, W, 3);
    }

    _drawBird(ctx, bird, elapsedTime) {
      ctx.save();
      ctx.translate(bird.x, bird.y);
      ctx.rotate(bird.rotation);

      // Body
      ctx.fillStyle = "#f7d51d";
      ctx.strokeStyle = "#241908";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, 0, 17, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Belly shading
      ctx.fillStyle = "#e59400";
      ctx.beginPath();
      ctx.ellipse(0, 5, 13, 6, 0, 0, Math.PI);
      ctx.fill();

      // Animated wing
      const wingWave = Math.sin(elapsedTime * 18) * 3.5;
      const wingY = bird.vy < 0 ? -2 + wingWave : 2;
      ctx.fillStyle = "#fff5b8";
      ctx.beginPath();
      ctx.ellipse(-5, wingY, 9, 6, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Eye
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(8, -4, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#111111";
      ctx.beginPath();
      ctx.arc(10, -4, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Beak
      ctx.fillStyle = "#fb5607";
      ctx.beginPath();
      ctx.moveTo(13, -1);
      ctx.lineTo(23, 2);
      ctx.lineTo(13, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }

    _drawParticles(ctx, particles) {
      for (const p of particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    }

    _drawPopups(ctx, popups) {
      ctx.textAlign = "center";
      for (const pop of popups) {
        ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
        ctx.font = `900 ${pop.size}px "Courier New", monospace`;
        ctx.fillStyle = "#090b15";
        ctx.fillText(pop.text, pop.x + 2, pop.y + 2);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;
    }

    _drawInGameHud(ctx, W, state) {
      // Score in classic top-center arcade style
      ctx.textAlign = "center";
      ctx.font = '900 42px "Courier New", monospace';
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#111322";
      ctx.strokeText(String(state.score), W / 2, 62);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(String(state.score), W / 2, 62);

      // Subtle Level & Best pill inside canvas top corners
      ctx.textAlign = "left";
      ctx.font = '700 12px "Courier New", monospace';
      ctx.fillStyle = "rgba(17, 19, 34, 0.72)";
      ctx.fillRect(10, 10, 74, 24);
      ctx.strokeStyle = "#ffd447";
      ctx.lineWidth = 2;
      ctx.strokeRect(10, 10, 74, 24);
      ctx.fillStyle = "#ffd447";
      ctx.fillText(`LVL ${state.difficulty.level}`, 20, 26);

      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(17, 19, 34, 0.72)";
      ctx.fillRect(W - 104, 10, 94, 24);
      ctx.strokeStyle = "#38bdf8";
      ctx.strokeRect(W - 104, 10, 94, 24);
      ctx.fillStyle = "#38bdf8";
      ctx.fillText(`BEST ${state.personalBest}`, W - 18, 26);
    }
  }

  /**
   * Main game controller managing state transitions, input, physics, and DOM UI.
   */
  class FlappyArcadeGame {
    constructor() {
      // Canvas & subsystems
      this.canvas = document.getElementById("gameCanvas");
      this.renderer = new GameRenderer(this.canvas);
      this.sound = new SoundEngine(LocalStorageAdapter.getMuted());

      // UI references
      this.ui = {
        headerNickname: document.getElementById("headerNickname"),
        changeNicknameBtn: document.getElementById("changeNicknameBtn"),
        muteBtn: document.getElementById("muteBtn"),
        muteIcon: document.getElementById("muteIcon"),
        muteText: document.getElementById("muteText"),

        nicknameOverlay: document.getElementById("nicknameOverlay"),
        nicknameForm: document.getElementById("nicknameForm"),
        nicknameInput: document.getElementById("nicknameInput"),
        nicknameError: document.getElementById("nicknameError"),

        startOverlay: document.getElementById("startOverlay"),
        startPilotName: document.getElementById("startPilotName"),
        startBestScore: document.getElementById("startBestScore"),
        startPlayBtn: document.getElementById("startPlayBtn"),
        startEditNickBtn: document.getElementById("startEditNickBtn"),

        gameOverOverlay: document.getElementById("gameOverOverlay"),
        newBestBanner: document.getElementById("newBestBanner"),
        medalBadge: document.getElementById("medalBadge"),
        medalGlyph: document.getElementById("medalGlyph"),
        medalName: document.getElementById("medalName"),
        finalScore: document.getElementById("finalScore"),
        finalBest: document.getElementById("finalBest"),
        finalLevel: document.getElementById("finalLevel"),
        milestoneHint: document.getElementById("milestoneHint"),
        restartBtn: document.getElementById("restartBtn"),
        gameOverNickBtn: document.getElementById("gameOverNickBtn"),

        hudScoreText: document.getElementById("hudScoreText"),
        hudBestText: document.getElementById("hudBestText"),
        hudLevelText: document.getElementById("hudLevelText"),

        leaderboardList: document.getElementById("leaderboardList"),
        leaderboardEmpty: document.getElementById("leaderboardEmpty"),
        clearScoresBtn: document.getElementById("clearScoresBtn")
      };

      // Game state
      this.nickname = LocalStorageAdapter.getNickname();
      this.personalBest = LocalStorageAdapter.getPersonalBest(this.nickname);
      this.lastFrameTime = performance.now();
      this.gameOverAt = 0;
      this.clearArmed = false;

      this.state = {
        mode: this.nickname ? "READY" : "NICKNAME",
        elapsedTime: 0,
        score: 0,
        personalBest: this.personalBest,
        difficulty: getDifficultyProfile(0),
        groundOffset: 0,
        distanceSinceSpawn: 0,
        pipes: [],
        particles: [],
        popups: [],
        bird: this._createInitialBird()
      };

      this._bindEvents();
      this._syncMuteUi();
      this._syncPlayerUi();
      this._renderLeaderboard();
      this._syncOverlays();

      requestAnimationFrame((ts) => this._loop(ts));
    }

    _createInitialBird() {
      return {
        x: CONFIG.birdX,
        y: (CONFIG.canvasHeight - CONFIG.groundHeight) * 0.45,
        vy: 0,
        rotation: 0
      };
    }

    _bindEvents() {
      // Nickname form submission
      this.ui.nicknameForm.addEventListener("submit", (e) => {
        e.preventDefault();
        this._handleNicknameSubmit();
      });

      this.ui.nicknameInput.addEventListener("input", () => {
        this.ui.nicknameError.textContent = "";
      });

      // Switch / edit nickname buttons
      const openNickname = () => this.openNicknameScreen();
      this.ui.changeNicknameBtn.addEventListener("click", openNickname);
      this.ui.startEditNickBtn.addEventListener("click", openNickname);
      this.ui.gameOverNickBtn.addEventListener("click", openNickname);

      // Start & Restart buttons
      this.ui.startPlayBtn.addEventListener("click", () => this.startFlight());
      this.ui.restartBtn.addEventListener("click", () => this.restartToReady(true));

      // Mute toggle
      this.ui.muteBtn.addEventListener("click", () => this.toggleMute());

      // Two-step safe clear for local leaderboard
      this.ui.clearScoresBtn.addEventListener("click", () => this._handleClearLeaderboard());

      // Pointer (mouse + touch) flap directly on canvas
      this.canvas.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this._handleFlapInput();
      });

      // Keyboard controls
      window.addEventListener("keydown", (e) => {
        const isTypingNickname = document.activeElement === this.ui.nicknameInput || this.state.mode === "NICKNAME";
        if (isTypingNickname) {
          if (e.code === "Escape" && this.nickname) {
            this.state.mode = "READY";
            this._syncOverlays();
          }
          return;
        }

        if (e.code === "KeyM" && !e.repeat) {
          e.preventDefault();
          this.toggleMute();
          return;
        }

        if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
          e.preventDefault();
          if (e.repeat) return;

          if (this.state.mode === "GAME_OVER") {
            if (performance.now() - this.gameOverAt >= CONFIG.restartCooldownMs) {
              this.restartToReady(true);
            }
            return;
          }
          this._handleFlapInput();
          return;
        }

        if (e.code === "Enter" && !e.repeat && this.state.mode === "GAME_OVER") {
          if (performance.now() - this.gameOverAt >= CONFIG.restartCooldownMs) {
            e.preventDefault();
            this.restartToReady(true);
          }
        }
      });
    }

    _handleNicknameSubmit() {
      const cleaned = this.ui.nicknameInput.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
      if (cleaned.length < 2) {
        this.ui.nicknameError.textContent = "Use 2-12 letters, numbers, _ or -.";
        this.ui.nicknameInput.focus();
        return;
      }

      this.nickname = cleaned;
      LocalStorageAdapter.setNickname(cleaned);
      this.personalBest = LocalStorageAdapter.getPersonalBest(cleaned);
      this.state.personalBest = this.personalBest;
      this.sound.playSwoosh();
      this.restartToReady(false);
    }

    openNicknameScreen() {
      this.state.mode = "NICKNAME";
      this.ui.nicknameInput.value = this.nickname;
      this.ui.nicknameError.textContent = "";
      this._syncOverlays();
      requestAnimationFrame(() => {
        this.ui.nicknameInput.focus();
        this.ui.nicknameInput.select();
      });
    }

    toggleMute() {
      const next = !this.sound.muted;
      this.sound.setMuted(next);
      LocalStorageAdapter.setMuted(next);
      this._syncMuteUi();
    }

    _syncMuteUi() {
      const muted = this.sound.muted;
      this.ui.muteBtn.setAttribute("aria-pressed", String(muted));
      this.ui.muteBtn.classList.toggle("is-muted", muted);
      this.ui.muteIcon.textContent = muted ? "🔇" : "🔊";
      this.ui.muteText.textContent = muted ? "MUTED" : "SFX ON";
    }

    _syncPlayerUi() {
      const displayNick = this.nickname || "---";
      this.ui.headerNickname.textContent = displayNick;
      this.ui.startPilotName.textContent = displayNick;
      this.ui.startBestScore.textContent = String(this.personalBest);
      this.ui.hudBestText.textContent = String(this.personalBest);
      this.ui.hudScoreText.textContent = String(this.state.score);
      this.ui.hudLevelText.textContent = `LVL ${this.state.difficulty.level}`;
    }

    _syncOverlays() {
      const mode = this.state.mode;
      this.ui.nicknameOverlay.classList.toggle("overlay-visible", mode === "NICKNAME");
      this.ui.startOverlay.classList.toggle("overlay-visible", mode === "READY");
      this.ui.gameOverOverlay.classList.toggle("overlay-visible", mode === "GAME_OVER");
    }

    startFlight() {
      if (!this.nickname) {
        this.openNicknameScreen();
        return;
      }
      this.state.mode = "PLAYING";
      this._syncOverlays();
      this._flap();
    }

    restartToReady(autoStart = false) {
      this.state.score = 0;
      this.state.difficulty = getDifficultyProfile(0);
      this.state.pipes = [];
      this.state.particles = [];
      this.state.popups = [];
      this.state.distanceSinceSpawn = CONFIG.pipeWidth + 60;
      this.state.bird = this._createInitialBird();
      this.state.personalBest = this.personalBest;

      if (autoStart) {
        this.state.mode = "PLAYING";
        this._syncOverlays();
        this._flap();
      } else {
        this.state.mode = "READY";
        this._syncOverlays();
      }
      this._syncPlayerUi();
    }

    _handleFlapInput() {
      if (this.state.mode === "NICKNAME" || this.state.mode === "DYING" || this.state.mode === "GAME_OVER") {
        return;
      }
      if (this.state.mode === "READY") {
        this.startFlight();
        return;
      }
      if (this.state.mode === "PLAYING") {
        this._flap();
      }
    }

    _flap() {
      this.state.bird.vy = CONFIG.flapVelocity;
      this.sound.playFlap();
      this._spawnFeatherBurst(this.state.bird.x - 10, this.state.bird.y + 4, 4, "#fff5b8");
    }

    _spawnPipe() {
      const diff = this.state.difficulty;
      const groundY = CONFIG.canvasHeight - CONFIG.groundHeight;
      const halfGap = diff.pipeGap / 2;
      const minCenter = CONFIG.minPipeTopMargin + halfGap;
      const maxCenter = groundY - CONFIG.minPipeBottomMargin - halfGap;
      const baseGapY = minCenter + Math.random() * Math.max(20, maxCenter - minCenter);

      const isMoving = Math.random() < diff.movingPipeChance;
      this.state.pipes.push({
        x: CONFIG.canvasWidth + 24,
        baseGapY,
        gapY: baseGapY,
        gap: diff.pipeGap,
        passed: false,
        isMoving,
        oscPhase: Math.random() * Math.PI * 2,
        oscAmp: isMoving ? diff.movingPipeAmplitude : 0,
        oscSpeed: diff.movingPipeSpeed
      });
    }

    _spawnFeatherBurst(x, y, count, color) {
      for (let i = 0; i < count; i++) {
        this.state.particles.push({
          x,
          y,
          vx: -40 - Math.random() * 80,
          vy: (Math.random() - 0.5) * 140,
          size: 4 + Math.random() * 3,
          color,
          life: 0.35 + Math.random() * 0.25,
          maxLife: 0.6
        });
      }
    }

    _spawnPopup(x, y, text, color = "#ffd447", size = 18) {
      this.state.popups.push({
        x,
        y,
        text,
        color,
        size,
        life: 0.85,
        maxLife: 0.85
      });
    }

    _loop(timestamp) {
      const rawDt = (timestamp - this.lastFrameTime) / 1000;
      this.lastFrameTime = timestamp;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));

      this._update(dt);
      this.renderer.render(this.state);

      requestAnimationFrame((ts) => this._loop(ts));
    }

    _update(dt) {
      const state = this.state;
      state.elapsedTime += dt;
      const groundY = CONFIG.canvasHeight - CONFIG.groundHeight;

      this._updateParticlesAndPopups(dt);

      if (state.mode === "NICKNAME" || state.mode === "READY") {
        // Gentle idle bob & parallax scroll on Start screen
        state.groundOffset = (state.groundOffset + 80 * dt) % 10000;
        this.renderer.updateScenery(dt, 0.7);
        state.bird.y = groundY * 0.45 + Math.sin(state.elapsedTime * 4) * 8;
        state.bird.rotation = 0;
        return;
      }

      if (state.mode === "DYING") {
        state.bird.vy = Math.min(CONFIG.maxFallSpeed, state.bird.vy + CONFIG.gravity * dt);
        state.bird.y += state.bird.vy * dt;
        state.bird.rotation = Math.min(Math.PI / 2, state.bird.rotation + 6 * dt);
        if (state.bird.y + CONFIG.birdRadius >= groundY) {
          state.bird.y = groundY - CONFIG.birdRadius;
          this._finishGameOver();
        }
        return;
      }

      if (state.mode !== "PLAYING") {
        return;
      }

      const diff = state.difficulty;
      this.renderer.updateScenery(dt, diff.pipeSpeed / 168);
      state.groundOffset = (state.groundOffset + diff.pipeSpeed * dt) % 10000;

      // Bird physics
      state.bird.vy = Math.min(CONFIG.maxFallSpeed, state.bird.vy + CONFIG.gravity * dt);
      state.bird.y += state.bird.vy * dt;

      const targetRot = state.bird.vy < 0
        ? -0.42
        : Math.min(Math.PI / 2, (state.bird.vy / CONFIG.maxFallSpeed) * 1.35);
      state.bird.rotation += (targetRot - state.bird.rotation) * Math.min(1, dt * 12);

      // Ceiling clamp
      if (state.bird.y - CONFIG.birdRadius < 0) {
        state.bird.y = CONFIG.birdRadius;
        state.bird.vy = 0;
      }

      // Ground collision
      if (state.bird.y + CONFIG.birdRadius >= groundY) {
        state.bird.y = groundY - CONFIG.birdRadius;
        this.sound.playHit();
        this._spawnFeatherBurst(state.bird.x, state.bird.y, 12, "#fb5656");
        this._finishGameOver();
        return;
      }

      // Pipe spawning
      state.distanceSinceSpawn += diff.pipeSpeed * dt;
      if (state.distanceSinceSpawn >= diff.spawnIntervalPx) {
        state.distanceSinceSpawn = 0;
        this._spawnPipe();
      }

      // Update pipes & check scoring / collisions
      for (let i = state.pipes.length - 1; i >= 0; i--) {
        const pipe = state.pipes[i];
        pipe.x -= diff.pipeSpeed * dt;

        if (pipe.isMoving) {
          pipe.oscPhase += pipe.oscSpeed * dt;
          const halfGap = pipe.gap / 2;
          const minY = CONFIG.minPipeTopMargin + halfGap;
          const maxY = groundY - CONFIG.minPipeBottomMargin - halfGap;
          pipe.gapY = Math.max(minY, Math.min(maxY, pipe.baseGapY + Math.sin(pipe.oscPhase) * pipe.oscAmp));
        }

        // Score point when pipe center passes bird
        if (!pipe.passed && pipe.x + CONFIG.pipeWidth / 2 < state.bird.x) {
          pipe.passed = true;
          this._onScorePoint();
        }

        // Collision check with forgiving hitbox
        if (this._checkPipeCollision(state.bird, pipe, groundY)) {
          this.sound.playHit();
          this._spawnFeatherBurst(state.bird.x, state.bird.y, 12, "#ffd447");
          state.mode = "DYING";
          state.bird.vy = Math.max(0, state.bird.vy * 0.3);
          return;
        }

        if (pipe.x + CONFIG.pipeWidth < -20) {
          state.pipes.splice(i, 1);
        }
      }
    }

    _updateParticlesAndPopups(dt) {
      for (let i = this.state.particles.length - 1; i >= 0; i--) {
        const p = this.state.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 320 * dt;
        p.life -= dt;
        if (p.life <= 0) this.state.particles.splice(i, 1);
      }
      for (let i = this.state.popups.length - 1; i >= 0; i--) {
        const pop = this.state.popups[i];
        pop.y -= 36 * dt;
        pop.life -= dt;
        if (pop.life <= 0) this.state.popups.splice(i, 1);
      }
    }

    _checkPipeCollision(bird, pipe, groundY) {
      const hitRadius = CONFIG.birdRadius - 2;
      const topRect = {
        x: pipe.x,
        y: 0,
        w: CONFIG.pipeWidth,
        h: pipe.gapY - pipe.gap / 2
      };
      const bottomY = pipe.gapY + pipe.gap / 2;
      const bottomRect = {
        x: pipe.x,
        y: bottomY,
        w: CONFIG.pipeWidth,
        h: Math.max(0, groundY - bottomY)
      };

      return (
        this._circleIntersectsRect(bird.x, bird.y, hitRadius, topRect) ||
        this._circleIntersectsRect(bird.x, bird.y, hitRadius, bottomRect)
      );
    }

    _circleIntersectsRect(cx, cy, r, rect) {
      const closestX = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
      const closestY = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
      const dx = cx - closestX;
      const dy = cy - closestY;
      return dx * dx + dy * dy < r * r;
    }

    _onScorePoint() {
      const prevMedal = evaluateMedal(this.state.score).earned;
      const prevLevel = this.state.difficulty.level;

      this.state.score += 1;
      this.state.difficulty = getDifficultyProfile(this.state.score);

      const newMedal = evaluateMedal(this.state.score).earned;
      if (newMedal && (!prevMedal || newMedal.id !== prevMedal.id)) {
        this.sound.playMilestone();
        this._spawnPopup(this.state.bird.x, this.state.bird.y - 34, `${newMedal.label}!`, "#4ade80", 16);
      } else if (this.state.difficulty.level > prevLevel) {
        this.sound.playScore();
        this._spawnPopup(CONFIG.canvasWidth / 2, 108, `SPEED UP • LVL ${this.state.difficulty.level}`, "#38bdf8", 15);
      } else {
        this.sound.playScore();
        this._spawnPopup(this.state.bird.x + 12, this.state.bird.y - 24, "+1", "#ffd447", 18);
      }

      if (this.state.score > this.state.personalBest) {
        this.state.personalBest = this.state.score;
      }
      this._syncPlayerUi();
    }

    _finishGameOver() {
      this.state.mode = "GAME_OVER";
      this.gameOverAt = performance.now();

      const score = this.state.score;
      const level = this.state.difficulty.level;
      const { earned, nextMedal } = evaluateMedal(score);

      const { bestScore, isNewBest } = LocalStorageAdapter.updatePersonalBest(this.nickname, score);
      this.personalBest = bestScore;
      this.state.personalBest = bestScore;

      if (score > 0) {
        LocalStorageAdapter.submitScore({
          nickname: this.nickname,
          score,
          level,
          medalId: earned ? earned.id : "none"
        });
      }

      // Update Game Over Card UI
      this.ui.finalScore.textContent = String(score);
      this.ui.finalBest.textContent = String(bestScore);
      this.ui.finalLevel.textContent = `LVL ${level}`;
      this.ui.newBestBanner.classList.toggle("hidden", !isNewBest);

      this.ui.medalBadge.className = `medal-coin ${earned ? earned.className : "medal-none"}`;
      this.ui.medalGlyph.textContent = earned ? earned.short : "--";
      this.ui.medalName.textContent = earned ? earned.label : "NO MEDAL";

      if (nextMedal) {
        const diffNeeded = nextMedal.minScore - score;
        this.ui.milestoneHint.textContent = `${diffNeeded} more point${diffNeeded === 1 ? "" : "s"} for ${nextMedal.label} (${nextMedal.minScore}+).`;
      } else {
        this.ui.milestoneHint.textContent = "Top rank achieved! Platinum Pixel master!";
      }

      this._syncPlayerUi();
      this._renderLeaderboard();
      this._syncOverlays();
    }

    _handleClearLeaderboard() {
      if (!this.clearArmed) {
        this.clearArmed = true;
        this.ui.clearScoresBtn.textContent = "CONFIRM CLEAR?";
        setTimeout(() => {
          this.clearArmed = false;
          this.ui.clearScoresBtn.textContent = "CLEAR LOCAL";
        }, 3000);
        return;
      }

      this.clearArmed = false;
      this.ui.clearScoresBtn.textContent = "CLEAR LOCAL";
      LocalStorageAdapter.clearLeaderboard();
      this._renderLeaderboard();
    }

    _renderLeaderboard() {
      const rows = LocalStorageAdapter.getLeaderboard();
      const list = this.ui.leaderboardList;
      list.innerHTML = "";

      this.ui.leaderboardEmpty.classList.toggle("hidden", rows.length > 0);
      if (rows.length === 0) return;

      rows.forEach((entry, index) => {
        const li = document.createElement("li");
        const isCurrent = entry.nickname === this.nickname;
        li.className = `leaderboard-item${index === 0 ? " is-top-rank" : ""}${isCurrent ? " is-current-player" : ""}`;

        const medal = CONFIG.medals.find((m) => m.id === entry.medalId);
        const medalClass = medal ? medal.className : "medal-none";
        const medalShort = medal ? medal.short : "-";

        const rankSpan = document.createElement("span");
        rankSpan.className = "lb-rank";
        rankSpan.textContent = `#${index + 1}`;

        const medalSpan = document.createElement("span");
        medalSpan.className = `mini-medal ${medalClass}`;
        medalSpan.textContent = medalShort;
        medalSpan.title = medal ? medal.label : "No medal";

        const playerDiv = document.createElement("div");
        playerDiv.className = "lb-player";
        playerDiv.textContent = entry.nickname;

        const metaSpan = document.createElement("span");
        metaSpan.className = "lb-meta";
        const dateLabel = this._formatShortDate(entry.createdAt);
        metaSpan.textContent = `LVL ${entry.level || 1} • ${dateLabel}`;
        playerDiv.appendChild(metaSpan);

        const scoreSpan = document.createElement("span");
        scoreSpan.className = "lb-score";
        scoreSpan.textContent = String(entry.score);

        li.append(rankSpan, medalSpan, playerDiv, scoreSpan);
        list.appendChild(li);
      });
    }

    _formatShortDate(iso) {
      try {
        const d = new Date(iso);
        return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      } catch {
        return "Local";
      }
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    window.__flappyArcade = new FlappyArcadeGame();
  });
})();
