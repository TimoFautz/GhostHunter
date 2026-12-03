/**
 * sensors.js – Geräteausrichtung (DeviceOrientation) und Bewegung (DeviceMotion)
 *
 * Öffentliche API (globales Objekt `GhostSensors`):
 *   start()                   -> Promise; fragt auf iOS die Berechtigung an (nur nach Tippen aufrufen!)
 *   stop()                    -> entfernt alle Listener
 *   getState()                -> Kopie des aktuellen Zustands (siehe `state`, plus yaw und source)
 *   onUpdate(cb) / onStatus(cb) -> Abonnieren, geben eine Funktion zum Abmelden zurück
 *   recenter()                -> setzt die aktuelle Blickrichtung als yaw = 0
 *   enableManualControl(el)   -> Fallback: Blick per Finger-/Mausziehen steuern
 *   STATUS, STATUS_LABELS     -> Statuswerte und deutsche Beschriftungen
 *
 * Blickrichtung der Rückkamera (aus alpha, beta, gamma berechnet, W3C-Rotationsmatrix):
 *   yaw   0–360°, wächst im Uhrzeigersinn (0 = Norden bei absolutem Kompass, sonst Startrichtung)
 *   pitch -90…90°, positiv = Blick nach oben
 * Diese Berechnung stimmt auch bei senkrecht gehaltenem Handy, anders als alpha allein.
 *
 * Fällt ein Sensor aus, bleibt die App benutzbar: Status wird gemeldet, getState() liefert
 * weiter Werte (Standard 0), und enableManualControl() ersetzt die Sensorsteuerung.
 */
'use strict';

const GhostSensors = (() => {
  const STATUS = Object.freeze({ IDLE: 'idle', WAITING: 'waiting', ACTIVE: 'active', DENIED: 'denied', UNAVAILABLE: 'unavailable' });
  const STATUS_LABELS = Object.freeze({
    idle: 'nicht gestartet', waiting: 'warte auf Daten …', active: 'aktiv',
    denied: 'Zugriff verweigert', unavailable: 'nicht verfügbar',
  });

  const SMOOTHING = 0.25;       // 0 = träge, 1 = ungefiltert
  const TIMEOUT_MS = 2000;      // so lange warten wir auf das erste gültige Ereignis
  const MANUAL_DEG_PER_PX = 0.2;

  /** Rohzustand. `compass`: 'absolute' (echte Himmelsrichtung), 'relative' oder 'unknown'. */
  const state = {
    orientationStatus: STATUS.IDLE, motionStatus: STATUS.IDLE, compass: 'unknown',
    alpha: null, beta: null, gamma: null,
    yawRaw: 0, pitch: 0, compassHeading: null,   // compassHeading: nur iOS (webkitCompassHeading)
    acceleration: null, rotationRate: null, events: 0,
  };

  let yawOffset = 0;
  let hasFix = false;           // gab es schon einen ersten Wert (für die Glättung)?
  let gotAbsolute = false;      // liefert das Gerät 'deviceorientationabsolute'?
  let started = false;
  let manualEnabled = false;
  let timers = [];
  const updateListeners = new Set();
  const statusListeners = new Set();

  // ---- Hilfsfunktionen -------------------------------------------------------
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const normalize360 = (a) => ((a % 360) + 360) % 360;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  /** Kürzeste Winkeldifferenz von `from` nach `to` in -180…180. */
  const angleDiff = (from, to) => ((to - from + 540) % 360) - 180;

  function emit(listeners, payload) {
    listeners.forEach((cb) => {
      try { cb(payload); } catch (err) { console.error('Sensor-Listener fehlgeschlagen:', err); }
    });
  }

  function setStatus(key, value) {
    if (state[key] === value) return;
    state[key] = value;
    emit(statusListeners, getState());
  }

  function getState() {
    return Object.assign({}, state, {
      yaw: normalize360(state.yawRaw - yawOffset),
      source: state.orientationStatus === STATUS.ACTIVE ? 'sensor' : (manualEnabled ? 'manual' : 'none'),
    });
  }

  // ---- DeviceOrientation -----------------------------------------------------
  /** Desktop-Browser feuern oft ein Ereignis mit lauter null-Werten; das zählt als „kein Sensor“. */
  const isValidOrientation = (e) => isNum(e.alpha) && isNum(e.beta) && isNum(e.gamma);

  function applyOrientation(e, absolute) {
    const a = toRad(e.alpha), b = toRad(e.beta), g = toRad(e.gamma);

    // Richtung der Rückkamera (-Z des Geräts) im Weltsystem: x = Ost, y = Nord, z = oben
    const x = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
    const y = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
    const z = -Math.cos(b) * Math.cos(g);

    const yaw = normalize360(toDeg(Math.atan2(x, y)));
    const pitch = toDeg(Math.asin(clamp(z, -1, 1)));

    if (hasFix) {                               // Glättung; Winkel springen bei 360° → Differenz nutzen
      state.yawRaw = normalize360(state.yawRaw + angleDiff(state.yawRaw, yaw) * SMOOTHING);
      state.pitch += (pitch - state.pitch) * SMOOTHING;
    } else {
      state.yawRaw = yaw;
      state.pitch = pitch;
      hasFix = true;
    }

    state.alpha = e.alpha; state.beta = e.beta; state.gamma = e.gamma;
    if (isNum(e.webkitCompassHeading)) state.compassHeading = e.webkitCompassHeading;
    state.compass = absolute ? 'absolute' : 'relative';
    state.events += 1;
    setStatus('orientationStatus', STATUS.ACTIVE);
    emit(updateListeners, getState());
  }

  /** Chrome Android: echte Himmelsrichtung. */
  function onAbsolute(e) {
    if (!isValidOrientation(e)) return;
    gotAbsolute = true;
    applyOrientation(e, true);
  }

  /** Alle anderen Browser (iOS Safari, Firefox): alpha ist relativ zur Startrichtung. */
  function onRelative(e) {
    if (gotAbsolute || !isValidOrientation(e)) return;
    applyOrientation(e, e.absolute === true);
  }

  // ---- DeviceMotion (optional) ----------------------------------------------
  function onMotion(e) {
    const acc = e.accelerationIncludingGravity;
    const rot = e.rotationRate;
    const hasAcc = Boolean(acc) && isNum(acc.x);
    const hasRot = Boolean(rot) && isNum(rot.alpha);
    if (!hasAcc && !hasRot) return;
    state.acceleration = hasAcc ? { x: acc.x, y: acc.y, z: acc.z } : null;
    state.rotationRate = hasRot ? { alpha: rot.alpha, beta: rot.beta, gamma: rot.gamma } : null;
    setStatus('motionStatus', STATUS.ACTIVE);
  }

  // ---- Start und Stopp -------------------------------------------------------
  /**
   * Fragt die Berechtigung an. Nur iOS 13+ besitzt `requestPermission`; überall sonst
   * gilt sie als erteilt. Die Funktion ruft requestPermission sofort (synchron) auf,
   * weil iOS dafür eine Nutzergeste verlangt.
   */
  async function askPermission(EventClass) {
    if (!EventClass) return 'unavailable';
    if (typeof EventClass.requestPermission !== 'function') return 'granted';
    try {
      return await EventClass.requestPermission();   // 'granted' | 'denied'
    } catch (err) {
      return 'error';                                 // z. B. kein HTTPS oder keine Geste
    }
  }

  /** Startet die Sensoren. Wirft nie; Probleme erscheinen als Status. */
  async function start() {
    if (started) return getState();
    started = true;

    const orientationClass = 'DeviceOrientationEvent' in window ? window.DeviceOrientationEvent : null;
    const motionClass = 'DeviceMotionEvent' in window ? window.DeviceMotionEvent : null;
    setStatus('orientationStatus', orientationClass ? STATUS.WAITING : STATUS.UNAVAILABLE);
    setStatus('motionStatus', motionClass ? STATUS.WAITING : STATUS.UNAVAILABLE);

    // Beide Anfragen starten, bevor gewartet wird, damit die Nutzergeste erhalten bleibt.
    const [orientationAnswer, motionAnswer] = await Promise.all([askPermission(orientationClass), askPermission(motionClass)]);
    const toStatus = (answer) => (answer === 'granted' ? STATUS.WAITING : answer === 'denied' ? STATUS.DENIED : STATUS.UNAVAILABLE);

    if (orientationAnswer === 'granted') {
      if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onAbsolute);
      window.addEventListener('deviceorientation', onRelative);
      timers.push(setTimeout(() => {
        if (state.orientationStatus === STATUS.WAITING) setStatus('orientationStatus', STATUS.UNAVAILABLE);
      }, TIMEOUT_MS));
    } else {
      setStatus('orientationStatus', toStatus(orientationAnswer));
    }

    if (motionAnswer === 'granted') {
      window.addEventListener('devicemotion', onMotion);
      timers.push(setTimeout(() => {
        if (state.motionStatus === STATUS.WAITING) setStatus('motionStatus', STATUS.UNAVAILABLE);
      }, TIMEOUT_MS));
    } else {
      setStatus('motionStatus', toStatus(motionAnswer));
    }
    return getState();
  }

  function stop() {
    window.removeEventListener('deviceorientationabsolute', onAbsolute);
    window.removeEventListener('deviceorientation', onRelative);
    window.removeEventListener('devicemotion', onMotion);
    timers.forEach(clearTimeout);
    timers = [];
    started = false;
    setStatus('orientationStatus', STATUS.IDLE);
    setStatus('motionStatus', STATUS.IDLE);
  }

  /** Aktuelle Blickrichtung wird zu yaw = 0 (z. B. beim Spielstart). */
  function recenter() {
    yawOffset = state.yawRaw;
  }

  // ---- Fallback: Blick per Ziehen steuern -----------------------------------
  /** Für Desktop und Geräte ohne Sensor. Wird nur wirksam, solange keine Sensordaten kommen. */
  function enableManualControl(element) {
    if (manualEnabled) return;
    manualEnabled = true;
    let last = null;

    element.addEventListener('pointerdown', (e) => { last = { x: e.clientX, y: e.clientY }; });
    element.addEventListener('pointermove', (e) => {
      if (!last || state.orientationStatus === STATUS.ACTIVE) return;
      state.yawRaw = normalize360(state.yawRaw - (e.clientX - last.x) * MANUAL_DEG_PER_PX);
      state.pitch = clamp(state.pitch + (e.clientY - last.y) * MANUAL_DEG_PER_PX, -85, 85);
      last = { x: e.clientX, y: e.clientY };
      emit(updateListeners, getState());
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => element.addEventListener(type, () => { last = null; }));
  }

  // ---- Abonnements -----------------------------------------------------------
  function subscribe(set, cb) {
    set.add(cb);
    return () => set.delete(cb);
  }

  return {
    STATUS, STATUS_LABELS, start, stop, getState, recenter, enableManualControl,
    onUpdate: (cb) => subscribe(updateListeners, cb),
    onStatus: (cb) => subscribe(statusListeners, cb),
  };
})();
