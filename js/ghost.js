/**
 * ghost.js – Geister: Typen, Spawn, Sichtbarkeit, Zeichnen und Treffererkennung
 *
 * Bestandteile:
 *   GHOST_TYPES   Definition der drei Seltenheitsstufen (Name, Farbe, Punkte, Aussehen)
 *   Ghost         ein einzelner Geist (Richtung in Grad, Bildschirmposition, Status)
 *   GhostManager  erzeugt, aktualisiert, zeichnet und fängt Geister
 *
 * Koordinaten: Jeder Geist hat eine feste Richtung um den Spieler herum.
 *   yaw   0–360°, im Uhrzeigersinn (gleiche Definition wie GhostSensors.getState().yaw)
 *   pitch -45…+45°, positiv = oben
 * Aus Blickrichtung und Geisterrichtung wird die Bildschirmposition berechnet:
 *   x = Mitte + Yaw-Differenz  * Pixel pro Grad
 *   y = Mitte - Pitch-Differenz * Pixel pro Grad
 * Ein Geist ist sichtbar, solange diese Position (plus Geisterradius) auf dem Bildschirm liegt.
 * Das ist die „Nähe“ zur Blickrichtung: sie ergibt sich aus Bildschirmgröße und Kamerasichtfeld.
 *
 * Gezeichnet wird in CSS-Pixeln; game.js setzt dafür die Canvas-Transformation (devicePixelRatio).
 * Benötigt keine Bilder und keine Browser-APIs außer Canvas 2D.
 */
'use strict';

/** Seltenheitsstufen. `weight` = relative Spawn-Wahrscheinlichkeit. */
const GHOST_TYPES = Object.freeze({
  common: Object.freeze({
    type: 'wisp', name: 'Wisp', color: '#3dffc0', points: 10, weight: 70,
    radius: 34, emoji: '👻', bobAmplitude: 4, bobSpeed: 1, flicker: false,
  }),
  rare: Object.freeze({
    type: 'phantom', name: 'Phantom', color: '#a66bff', points: 25, weight: 22,
    radius: 40, emoji: '💀', bobAmplitude: 16, bobSpeed: 1.6, flicker: false,   // schwebt in Wellen
  }),
  legendary: Object.freeze({
    type: 'specter', name: 'Specter', color: '#ff4fa3', points: 50, weight: 8,
    radius: 46, emoji: '👹', bobAmplitude: 8, bobSpeed: 3, flicker: true,       // schnell und flackernd
  }),
});

const DIAGONAL_FOV_DEG = 75;     // angenommenes Kamera-Sichtfeld über die Bildschirmdiagonale
const PITCH_RANGE_DEG = 45;      // Geister erscheinen zwischen -45° und +45°
const MIN_SEPARATION_DEG = 20;   // Mindestabstand zwischen Geistern beim Spawn
const SPAWN_ATTEMPTS = 30;       // Versuche, einen freien Platz zu finden
const HIT_TOLERANCE_PX = 14;     // zusätzlicher Spielraum für Finger beim Antippen
const EFFECT_MS = 700;           // Dauer der Fang-Animation
const TAU = Math.PI * 2;

// ---- Hilfsfunktionen -----------------------------------------------------------
const toRadians = (deg) => (deg * Math.PI) / 180;
const randomBetween = (min, max) => min + Math.random() * (max - min);

/** Kürzeste Winkeldifferenz von `from` nach `to` in -180…180 (Sprung bei 360° → 0° wird korrekt behandelt). */
function angleDiffDeg(from, to) {
  return ((to - from + 540) % 360) - 180;
}

/** Winkel zwischen zwei Richtungen auf der Kugel in Grad (0 = gleiche Richtung). */
function angularDistanceDeg(yawA, pitchA, yawB, pitchB) {
  const vec = (yaw, pitch) => {
    const y = toRadians(yaw), p = toRadians(pitch);
    return [Math.cos(p) * Math.sin(y), Math.cos(p) * Math.cos(y), Math.sin(p)];   // Ost, Nord, oben
  };
  const a = vec(yawA, pitchA), b = vec(yawB, pitchB);
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
}

/** '#rrggbb' + Alpha → 'rgba(...)'. Vermeidet 'transparent' in Verläufen (färbt in älteren Safari-Versionen grau). */
function withAlpha(hex, alpha) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Wählt eine Seltenheit gewichtet zufällig. */
function pickRarity() {
  const keys = Object.keys(GHOST_TYPES);
  let roll = Math.random() * keys.reduce((sum, k) => sum + GHOST_TYPES[k].weight, 0);
  for (const key of keys) {
    roll -= GHOST_TYPES[key].weight;
    if (roll <= 0) return key;
  }
  return keys[0];
}

// ---- Ghost ---------------------------------------------------------------------
class Ghost {
  /**
   * @param {number} id      eindeutige Nummer
   * @param {string} rarity  'common' | 'rare' | 'legendary'
   * @param {number} yaw     Richtung 0–360°
   * @param {number} pitch   Neigung -45…45°
   */
  constructor(id, rarity, yaw, pitch) {
    this.id = id;
    this.rarity = rarity;
    this.type = GHOST_TYPES[rarity].type;
    this.yaw = yaw;
    this.pitch = pitch;
    this.discovered = false;   // war der Geist schon einmal im Bild?
    this.visible = false;      // ist er gerade im Bild?
    this.x = null;             // Bildschirmposition in CSS-Pixeln, null solange unsichtbar
    this.y = null;
    this.phase = Math.random() * TAU;   // versetzt Schweben und Flackern pro Geist
  }

  get definition() { return GHOST_TYPES[this.rarity]; }
  get points() { return this.definition.points; }
  get radius() { return this.definition.radius; }
}

// ---- GhostManager --------------------------------------------------------------
class GhostManager {
  /**
   * @param {object}   [options]
   * @param {function} [options.onDiscover]  (ghost) beim ersten Erscheinen im Bild
   * @param {function} [options.onCatch]     (ghost, points) wenn ein Geist gefangen wurde
   * @param {number}   [options.defaultCount=8]  Standardanzahl pro Spawn
   */
  constructor(options = {}) {
    this.onDiscover = options.onDiscover || (() => {});
    this.onCatch = options.onCatch || (() => {});
    this.defaultCount = options.defaultCount || 8;
    this.ghosts = [];
    this.effects = [];       // laufende Fang-Animationen
    this.nextId = 1;
    this.stats = { active: 0, visible: 0, nearest: null, nearestDistance: null };
  }

  get activeCount() { return this.ghosts.length; }

  /** Ersetzt alle Geister durch `count` neue mit zufälliger Richtung und Seltenheit. */
  spawn(count = this.defaultCount) {
    this.ghosts = [];
    this.effects = [];
    for (let i = 0; i < count; i += 1) {
      let yaw = 0, pitch = 0;
      for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt += 1) {
        yaw = randomBetween(0, 360);
        pitch = randomBetween(-PITCH_RANGE_DEG, PITCH_RANGE_DEG);
        const free = this.ghosts.every((g) => angularDistanceDeg(yaw, pitch, g.yaw, g.pitch) >= MIN_SEPARATION_DEG);
        if (free) break;   // sonst wird der letzte Versuch genutzt, damit immer `count` Geister entstehen
      }
      this.ghosts.push(new Ghost(this.nextId, pickRarity(), yaw, pitch));
      this.nextId += 1;
    }
    this.stats = { active: this.ghosts.length, visible: 0, nearest: null, nearestDistance: null };
  }

  /**
   * Berechnet Sichtbarkeit und Bildschirmposition aller Geister. Pro Frame aufrufen.
   * @param {{yaw:number, pitch:number}} view  aktuelle Blickrichtung (GhostSensors.getState())
   * @param {number} width   Bildschirmbreite in CSS-Pixeln
   * @param {number} height  Bildschirmhöhe in CSS-Pixeln
   * @param {number} now     Zeit in ms (requestAnimationFrame-Zeitstempel)
   */
  update(view, width, height, now) {
    this.effects = this.effects.filter((e) => now - e.start < EFFECT_MS);

    const pixelsPerDegree = Math.hypot(width, height) / DIAGONAL_FOV_DEG;
    let visibleCount = 0;
    let nearest = null;
    let nearestDistance = Infinity;

    for (const g of this.ghosts) {
      const def = g.definition;
      const bob = Math.sin((now / 700) * def.bobSpeed + g.phase) * def.bobAmplitude;
      const x = width / 2 + angleDiffDeg(view.yaw, g.yaw) * pixelsPerDegree;
      const y = height / 2 - (g.pitch - view.pitch) * pixelsPerDegree + bob;
      const margin = def.radius * 2;   // Geist gleitet vom Rand ins Bild statt aufzupoppen

      g.visible = x > -margin && x < width + margin && y > -margin && y < height + margin;
      g.x = g.visible ? x : null;
      g.y = g.visible ? y : null;

      if (g.visible) {
        visibleCount += 1;
        if (!g.discovered) {
          g.discovered = true;
          this.onDiscover(g);
        }
      }

      const distance = angularDistanceDeg(view.yaw, view.pitch, g.yaw, g.pitch);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = g;
      }
    }

    this.stats = {
      active: this.ghosts.length,
      visible: visibleCount,
      nearest,
      nearestDistance: nearest ? nearestDistance : null,
    };
  }

  /** Zeichnet alle sichtbaren Geister und die Fang-Animationen. */
  draw(ctx, now) {
    for (const g of this.ghosts) {
      if (g.visible) this._drawGhost(ctx, g, now);
    }
    for (const e of this.effects) this._drawEffect(ctx, e, now);
  }

  /**
   * Prüft, ob an der Position ein Geist getroffen wurde, und fängt den nächstgelegenen.
   * @param {number} x  Tippposition in CSS-Pixeln (Canvas liegt bei 0/0, daher = clientX)
   * @param {number} y  Tippposition in CSS-Pixeln (= clientY)
   * @param {number} [now=performance.now()]
   * @returns {Ghost|null} der gefangene Geist oder null
   */
  handleTap(x, y, now = performance.now()) {
    let hit = null;
    let hitDistance = Infinity;
    for (const g of this.ghosts) {
      if (!g.visible) continue;   // unsichtbare Geister sind nicht fangbar
      const distance = Math.hypot(x - g.x, y - g.y);
      if (distance <= g.radius + HIT_TOLERANCE_PX && distance < hitDistance) {
        hit = g;
        hitDistance = distance;
      }
    }
    if (!hit) return null;

    this.ghosts = this.ghosts.filter((g) => g !== hit);
    this.effects.push({ x: hit.x, y: hit.y, color: hit.definition.color, radius: hit.radius, points: hit.points, start: now });
    this.onCatch(hit, hit.points);
    return hit;
  }

  // ---- Zeichnen (intern, Unterstrich = nicht Teil der API; bewusst ohne #-Syntax für ältere iOS-Versionen) ---------------------------------------------------------
  _drawGhost(ctx, g, now) {
    const def = g.definition;
    const r = def.radius;
    ctx.save();
    ctx.globalAlpha = def.flicker ? 0.7 + 0.3 * Math.sin(now / 80 + g.phase) : 1;

    const glow = ctx.createRadialGradient(g.x, g.y, r * 0.2, g.x, g.y, r * 1.8);   // Leuchten
    glow.addColorStop(0, withAlpha(def.color, 0.55));
    glow.addColorStop(1, withAlpha(def.color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(g.x, g.y, r * 1.8, 0, TAU);
    ctx.fill();

    ctx.fillStyle = 'rgba(7, 6, 15, 0.45)';                                         // dunkle Scheibe für Kontrast
    ctx.strokeStyle = def.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(g.x, g.y, r, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.font = `${Math.round(r * 1.1)}px "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(def.emoji, g.x, g.y + r * 0.05);
    ctx.restore();
  }

  _drawEffect(ctx, e, now) {
    const t = Math.min(1, (now - e.start) / EFFECT_MS);   // 0 → 1
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = e.color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.radius + t * 60, 0, TAU);          // wachsender Ring
    ctx.stroke();
    ctx.fillStyle = e.color;
    ctx.font = 'bold 26px "Chakra Petch", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`+${e.points}`, e.x, e.y - t * 50);       // aufsteigende Punkte
    ctx.restore();
  }
}
