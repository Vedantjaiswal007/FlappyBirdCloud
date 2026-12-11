# Flappy Arcade — Retro Edition

A polished Flappy Bird-style browser game built with **HTML5 Canvas**, **CSS**, and **vanilla JavaScript** (no React, no external game engines, and no paid APIs).

> **Current Status:** Offline **LOCAL ONLY** mode using `localStorage`. Designed with clean storage boundaries so Firebase/cloud integration can be added in a later phase.

---

## Features

- **Retro Arcade Styling:** CRT bezel cabinet layout, pixel-inspired procedural canvas art, parallax skyline and clouds, striped scrolling ground, particle bursts, and floating score/milestone popups.
- **Responsive Controls:** Full keyboard (`Space`, `ArrowUp`, `W`, `M`, `Enter`) and pointer (`click` / touch `tap`) support.
- **Progressive Difficulty (Levels 1–6):**
  - Pipe scroll speed ramps smoothly from `168 px/s` up to `280 px/s`.
  - Pipe gap narrows from `150 px` down to `110 px` with tighter horizontal spawn spacing.
  - Sky palette shifts from daytime to sunset (Level 3+) to starry night (Level 5+).
  - Vertically oscillating pipes begin appearing once your score reaches `15+`.
- **Web Audio 8-Bit Sound Effects:** Synthesized flap, score, milestone fanfare, collision, and UI swoosh sounds via the Web Audio API with a persisted mute toggle.
- **Pilot Callsign & Personal Best:** Nickname entry screen (`2–12` characters: `A–Z`, `0–9`, `_`, `-`) with per-player Personal Best tracking.
- **Medals & Milestones:**
  - **Bronze Wing (`B`)**: `10+` points
  - **Silver Ace (`S`)**: `20+` points
  - **Gold Legend (`G`)**: `35+` points
  - **Platinum Pixel (`P`)**: `50+` points
- **LOCAL Leaderboard Panel:** Top 10 local runs stored on your device, clearly labeled `LOCAL ONLY`, with a two-step **Clear Local** control.

---

## Controls

| Action | Keyboard | Mouse / Touch |
| :--- | :--- | :--- |
| Start Flight / Flap | `Space`, `ArrowUp`, or `W` | Click or Tap on the game canvas (or **START FLIGHT** button) |
| Toggle Sound Mute | `M` | Click **SFX ON / MUTED** button |
| Restart (Game Over) | `Space` or `Enter` | Click **PLAY AGAIN** button |
| Switch Pilot | — | Click **EDIT** / **CHANGE PILOT** / **SWITCH PILOT** |

---

## Project Architecture

```text
.
├── .gitignore
├── README.md
└── public/
    ├── index.html   # Arcade shell, CRT stage, modal overlays, and LOCAL leaderboard panel
    ├── style.css    # Retro arcade styling, responsive viewport scaling, medal badges
    └── game.js      # Game engine, Canvas 2D renderer, Web Audio SFX, and storage adapter
```

Inside `public/game.js`, responsibilities are modularized for maintainability and future cloud expansion:

1. **`CONFIG` & `getDifficultyProfile` / `evaluateMedal`:** Central physics constants, difficulty scaling curves, and medal tier definitions.
2. **`LocalStorageAdapter`:** Encapsulates all persistence behind clean methods (`getNickname`, `setNickname`, `getPersonalBest`, `updatePersonalBest`, `getLeaderboard`, `submitScore`, `clearLeaderboard`, `getMuted`, `setMuted`) so cloud storage (e.g., Firebase Firestore) can be plugged in later without rewriting the game loop or UI.
3. **`SoundEngine`:** Pure Web Audio API chiptune sound effects requiring zero external audio files.
4. **`GameRenderer`:** HTML5 Canvas 2D renderer handling sky progression, parallax scenery, beveled pipes, animated bird tilt/wing frames, particles, popups, and in-game HUD.
5. **`FlappyArcadeGame`:** Finite state machine (`NICKNAME` → `READY` → `PLAYING` → `DYING` → `GAME_OVER`), delta-time physics loop, forgiving circle-vs-rect collision detection, input handling, and DOM UI synchronization.

---

## Current `localStorage` Implementation

All player state and leaderboard data currently live strictly in the browser's `localStorage` under the `flappy_arcade_v1_*` namespace:

| Key | Purpose |
| :--- | :--- |
| `flappy_arcade_v1_nickname` | Active pilot callsign |
| `flappy_arcade_v1_best_by_player` | JSON map of `{ [nickname]: bestScore }` |
| `flappy_arcade_v1_local_leaderboard` | Top 10 local runs (`nickname`, `score`, `level`, `medalId`, `createdAt`, `source: "LOCAL"`) |
| `flappy_arcade_v1_muted` | Persisted SFX mute preference (`true` / `false`) |

---

## Running Locally

Serve the `public/` directory with any static HTTP server:

```bash
# Using Python 3
python -m http.server 4173 --directory public

# Or using Node.js (serve)
npx serve public -l 4173
```

Then open `http://localhost:4173` in your browser.
