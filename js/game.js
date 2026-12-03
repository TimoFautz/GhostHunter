/**
 * game.js – Spielsteuerung der Seite game.html
 *
 * Aufgaben:
 *   - Start-Button: Sensoren und Kamera starten (iOS braucht dafür eine Nutzergeste)
 *   - Nach erfolgreichem Kamerastart: Geister erzeugen (ghost.js)
 *   - Zeichenschleife: Blickrichtung aus sensors.js lesen, Geister aktualisieren und zeichnen
 *   - Tippen auf Geister: fangen, Punkte vergeben, Highscore speichern
 *   - Debugbereich und Hinweise aktualisieren
 * Später kommen hinzu: Leben, Spielende, Radar und Töne (ui.js).
 */
'use strict';

(function () {
  const HIGHSCORE_KEY = 'ghostHunterAR.highscore';   // gleicher Schlüssel wie in main.js
  const GHOSTS_PER_WAVE = 8;
  const TAP_MAX_MOVE_PX = 10;   // stärkere Bewegung zählt als Ziehen (Sensor-Ersatz), nicht als Tippen
  const TOAST_MS = 1200;

  const $ = (id) => document.getElementById(id);
  const els = {
    video: $('camera'), canvas: $('game-canvas'), hint: $('hint'), toast: $('toast'), score: $('score'),
    startOverlay: $('start-overlay'), startBtn: $('start-btn'),
    errorOverlay: $('error-overlay'), errorText: $('error-text'), retryBtn: $('retry-btn'),
  };
  const ctx = els.canvas.getContext('2d');
  const fmt = (n, digits = 1) => (typeof n === 'number' ? n.toFixed(digits) : '–');

  let viewW = 0;
  let viewH = 0;
  let score = 0;
  let wave = 1;
  let huntStarted = false;
  let toastTimer = null;

  // ---- Geister ---------------------------------------------------------------
  const ghosts = new GhostManager({
    defaultCount: GHOSTS_PER_WAVE,
    onDiscover: (ghost) => {
      if (ghost.rarity !== 'common') showToast(`${ghost.definition.name} entdeckt!`);
    },
    onCatch: (ghost, points) => {
      score += points;
      els.score.textContent = score;
      saveHighscore(score);
      showToast(`${ghost.definition.name} gefangen  +${points}`);
      if (navigator.vibrate) navigator.vibrate(30);   // nur Android; iOS ignoriert das
    },
  });

  /** Speichert den Highscore, falls er übertroffen wurde. */
  function saveHighscore(value) {
    try {
      const best = Number.parseInt(localStorage.getItem(HIGHSCORE_KEY), 10);
      if (!(best >= value)) localStorage.setItem(HIGHSCORE_KEY, String(value));
    } catch {
      /* Speicher blockiert (z. B. privater Modus): Spiel läuft trotzdem weiter */
    }
  }

  // ---- Canvas: immer bildschirmfüllend, scharf auf Retina-Displays ----------
  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);   // 2 genügt, spart Rechenzeit
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    els.canvas.width = Math.round(viewW * dpr);
    els.canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);                  // danach in CSS-Pixeln zeichnen
  }

  function drawCrosshair() {
    ctx.strokeStyle = 'rgba(61, 255, 192, 0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(viewW / 2, viewH / 2, 24, 0, Math.PI * 2);
    ctx.moveTo(viewW / 2 - 36, viewH / 2); ctx.lineTo(viewW / 2 + 36, viewH / 2);
    ctx.moveTo(viewW / 2, viewH / 2 - 36); ctx.lineTo(viewW / 2, viewH / 2 + 36);
    ctx.stroke();
  }

  /** Zeichenschleife: ein Durchlauf pro Bildschirm-Frame. */
  function frame(now) {
    ctx.clearRect(0, 0, viewW, viewH);

    if (huntStarted) {
      ghosts.update(GhostSensors.getState(), viewW, viewH, now);
      ghosts.draw(ctx, now);
      if (ghosts.activeCount === 0) startNextWave();   // alle gefangen → neue Welle
    }

    drawCrosshair();
    requestAnimationFrame(frame);
  }

  function startNextWave() {
    wave += 1;
    ghosts.spawn(GHOSTS_PER_WAVE);
    showToast(`Welle ${wave}: ${GHOSTS_PER_WAVE} neue Geister`);
  }

  // ---- Meldungen -------------------------------------------------------------
  function showError(message) {
    els.errorText.textContent = message;
    els.errorOverlay.hidden = false;
    els.retryBtn.focus();
  }

  function showHint(message) {
    els.hint.textContent = message;
    els.hint.hidden = false;
  }

  /** Kurze Einblendung oben im Bild (Fang, Entdeckung, neue Welle). */
  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('toast--show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('toast--show'), TOAST_MS);
  }

  // ---- Debugbereich ----------------------------------------------------------
  function updateDebug() {
    const s = GhostSensors.getState();
    const labels = GhostSensors.STATUS_LABELS;
    const cam = GhostCamera.getInfo();
    const stats = ghosts.stats;
    const compassText = { absolute: 'absolut (Himmelsrichtung)', relative: 'relativ (Startrichtung)', unknown: 'unbekannt' };
    const sourceText = { sensor: 'Sensor', manual: 'Ziehen mit Finger/Maus', none: 'keine' };

    $('dbg-camera').textContent = cam ? `${cam.facingMode}, ${cam.width}×${cam.height}` : (GhostCamera.isActive() ? 'aktiv' : 'nicht gestartet');
    $('dbg-orientation').textContent = `${labels[s.orientationStatus]} (${s.events} Ereignisse)`;
    $('dbg-motion').textContent = labels[s.motionStatus];
    $('dbg-compass').textContent = compassText[s.compass] + (s.compassHeading !== null ? `, iOS ${fmt(s.compassHeading, 0)}°` : '');
    $('dbg-view').textContent = `Yaw ${fmt(s.yaw, 0)}°, Pitch ${fmt(s.pitch, 0)}°`;
    $('dbg-ghosts').textContent = `${stats.active} aktiv, ${stats.visible} im Bild`;
    $('dbg-nearest').textContent = stats.nearest ? `${fmt(stats.nearestDistance, 0)}° (${stats.nearest.definition.name})` : '–';
    $('dbg-raw').textContent = `${fmt(s.alpha, 0)} / ${fmt(s.beta, 0)} / ${fmt(s.gamma, 0)}`;
    $('dbg-accel').textContent = s.acceleration ? `${fmt(s.acceleration.x)} / ${fmt(s.acceleration.y)} / ${fmt(s.acceleration.z)}` : '–';
    $('dbg-source').textContent = sourceText[s.source];
  }

  // ---- Start -----------------------------------------------------------------
  async function startGame() {
    els.startBtn.disabled = true;
    els.startOverlay.hidden = true;
    els.errorOverlay.hidden = true;

    await GhostSensors.start();   // zuerst: iOS verlangt die Geste für die Sensor-Berechtigung

    try {
      await GhostCamera.start(els.video, {
        onEnded: () => showError('Die Kamera wurde beendet. Prüfe die Berechtigung und versuche es erneut.'),
      });
      if (!huntStarted) {         // beim erneuten Versuch nicht noch einmal spawnen
        huntStarted = true;
        ghosts.spawn(GHOSTS_PER_WAVE);
        showToast('Die Jagd beginnt. Dreh dich langsam um!');
      }
    } catch (err) {
      showError(err.userMessage || 'Die Kamera konnte nicht gestartet werden.');
    }
    els.startBtn.disabled = false;
  }

  // ---- Eingaben --------------------------------------------------------------
  // Tippen = Finger/Maus hoch, ohne sich weit bewegt zu haben (Pointer Events: Android, iOS ab 13, Desktop)
  let pressStart = null;
  els.canvas.addEventListener('pointerdown', (e) => { pressStart = { x: e.clientX, y: e.clientY }; });
  els.canvas.addEventListener('pointerup', (e) => {
    const start = pressStart;
    pressStart = null;
    if (!huntStarted || !start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_MAX_MOVE_PX) return;
    ghosts.handleTap(e.clientX, e.clientY);
  });
  els.canvas.addEventListener('pointercancel', () => { pressStart = null; });

  // Ohne Sensor bleibt das Spiel nutzbar: Blick per Ziehen steuern
  GhostSensors.onStatus((s) => {
    const denied = s.orientationStatus === GhostSensors.STATUS.DENIED;
    if (denied || s.orientationStatus === GhostSensors.STATUS.UNAVAILABLE) {
      GhostSensors.enableManualControl(els.canvas);
      showHint(denied
        ? 'Bewegungssensor nicht freigegeben. Ziehe mit dem Finger über den Bildschirm, um dich umzusehen.'
        : 'Kein Bewegungssensor gefunden. Ziehe mit dem Finger oder der Maus, um dich umzusehen.');
    } else if (s.orientationStatus === GhostSensors.STATUS.ACTIVE) {
      els.hint.hidden = true;
    }
  });

  els.startBtn.addEventListener('click', startGame);
  els.retryBtn.addEventListener('click', startGame);
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', resizeCanvas);

  resizeCanvas();
  requestAnimationFrame(frame);
  setInterval(updateDebug, 200);   // Debugwerte reichen mit 5 Aktualisierungen pro Sekunde
  updateDebug();
})();
