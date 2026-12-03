/**
 * game.js – Startlogik der Spielseite (ZWISCHENSTAND)
 *
 * Aktuell: Start-Button, Kamera und Sensoren starten, Fehlermeldungen,
 * Canvas an Bildschirmgröße anpassen, Debugbereich aktualisieren, Fadenkreuz zeichnen.
 * Später kommen hinzu: Geister (ghost.js), HUD und Radar (ui.js), Punkte, Leben, Highscore.
 */
'use strict';

(function () {
  const $ = (id) => document.getElementById(id);
  const els = {
    video: $('camera'), canvas: $('game-canvas'), hint: $('hint'),
    startOverlay: $('start-overlay'), startBtn: $('start-btn'),
    errorOverlay: $('error-overlay'), errorText: $('error-text'), retryBtn: $('retry-btn'),
  };
  const ctx = els.canvas.getContext('2d');
  const fmt = (n, digits = 1) => (typeof n === 'number' ? n.toFixed(digits) : '–');

  // ---- Canvas: immer bildschirmfüllend, scharf auf Retina-Displays ----------
  let viewW = 0;
  let viewH = 0;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);   // 2 genügt, spart Rechenzeit
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    els.canvas.width = Math.round(viewW * dpr);
    els.canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);                  // danach in CSS-Pixeln zeichnen
  }

  function draw() {
    ctx.clearRect(0, 0, viewW, viewH);
    ctx.strokeStyle = 'rgb(61 255 192 / 0.8)';               // Fadenkreuz als Platzhalter
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(viewW / 2, viewH / 2, 24, 0, Math.PI * 2);
    ctx.moveTo(viewW / 2 - 36, viewH / 2); ctx.lineTo(viewW / 2 + 36, viewH / 2);
    ctx.moveTo(viewW / 2, viewH / 2 - 36); ctx.lineTo(viewW / 2, viewH / 2 + 36);
    ctx.stroke();
    requestAnimationFrame(draw);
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

  // ---- Debugbereich ----------------------------------------------------------
  function updateDebug() {
    const s = GhostSensors.getState();
    const labels = GhostSensors.STATUS_LABELS;
    const cam = GhostCamera.getInfo();
    const compassText = { absolute: 'absolut (Himmelsrichtung)', relative: 'relativ (Startrichtung)', unknown: 'unbekannt' };
    const sourceText = { sensor: 'Sensor', manual: 'Ziehen mit Finger/Maus', none: 'keine' };

    $('dbg-camera').textContent = cam ? `${cam.facingMode}, ${cam.width}×${cam.height}` : (GhostCamera.isActive() ? 'aktiv' : 'nicht gestartet');
    $('dbg-orientation').textContent = `${labels[s.orientationStatus]} (${s.events} Ereignisse)`;
    $('dbg-motion').textContent = labels[s.motionStatus];
    $('dbg-compass').textContent = compassText[s.compass] + (s.compassHeading !== null ? `, iOS ${fmt(s.compassHeading, 0)}°` : '');
    $('dbg-view').textContent = `Yaw ${fmt(s.yaw, 0)}°, Pitch ${fmt(s.pitch, 0)}°`;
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
    } catch (err) {
      showError(err.userMessage || 'Die Kamera konnte nicht gestartet werden.');
    }
    els.startBtn.disabled = false;
  }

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
  requestAnimationFrame(draw);
  setInterval(updateDebug, 200);   // Debugwerte reichen mit 5 Aktualisierungen pro Sekunde
  updateDebug();
})();
