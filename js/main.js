/**
 * main.js – Skript des Hauptmenüs (index.html)
 *
 * Aufgaben:
 *  1. Highscore aus localStorage anzeigen und zurücksetzen
 *  2. Fehlende Browser-Funktionen (Kamera, Sensoren) früh melden
 *
 * Der Storage-Schlüssel ist identisch mit dem in game.js (später), damit
 * Menü und Spiel denselben Highscore teilen.
 */
'use strict';

const HIGHSCORE_KEY = 'ghostHunterAR.highscore';

/** Liest den Highscore. Gibt 0 zurück, wenn nichts gespeichert ist oder localStorage blockiert wird. */
function loadHighscore() {
  try {
    const value = Number.parseInt(localStorage.getItem(HIGHSCORE_KEY), 10);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0; // z. B. privater Modus oder blockierte Cookies
  }
}

/** Schreibt den aktuellen Highscore in die Anzeige. */
function renderHighscore() {
  document.getElementById('highscore').textContent = loadHighscore();
}

/** Prüft, ob der Browser Kamera und Geräteausrichtung anbietet, und zeigt sonst einen Hinweis. */
function showSupportHint() {
  const missing = [];
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    missing.push('Kamera (nur über HTTPS oder localhost verfügbar)');
  }
  if (!('DeviceOrientationEvent' in window)) {
    missing.push('Bewegungssensor');
  }
  if (missing.length === 0) return;

  const hint = document.getElementById('support-hint');
  hint.textContent = `Dein Browser unterstützt folgende Funktionen nicht: ${missing.join(', ')}. Das Spiel läuft so nur eingeschränkt.`;
  hint.hidden = false;
}

/** Setzt den Highscore nach Rückfrage zurück. */
function resetHighscore() {
  if (!window.confirm('Highscore wirklich auf 0 zurücksetzen?')) return;
  try {
    localStorage.removeItem(HIGHSCORE_KEY);
  } catch {
    /* nichts zu tun, wenn Speicher blockiert ist */
  }
  renderHighscore();
}

document.addEventListener('DOMContentLoaded', () => {
  renderHighscore();
  showSupportHint();
  document.getElementById('reset-score').addEventListener('click', resetHighscore);
});
