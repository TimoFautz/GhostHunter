/**
 * camera.js – Kamerazugriff über die MediaDevices API
 *
 * Öffentliche API (globales Objekt `GhostCamera`):
 *   isSupported()              -> boolean
 *   start(videoEl, options)    -> Promise<void>, wirft CameraError mit `userMessage`
 *   stop()                     -> beendet den Stream
 *   isActive()                 -> boolean
 *   getInfo()                  -> { facingMode, width, height, label } | null
 *
 * options.onEnded: Callback, falls der Stream später endet (z. B. Berechtigung entzogen).
 */
'use strict';

const GhostCamera = (() => {
  /** Fehler mit einer für Spieler lesbaren deutschen Meldung. */
  class CameraError extends Error {
    constructor(code, userMessage, cause) {
      super(userMessage);
      this.name = 'CameraError';
      this.code = code;
      this.userMessage = userMessage;
      this.cause = cause;
    }
  }

  /** Bevorzugt die Rückkamera. „ideal“ statt „exact“, damit Geräte ohne Rückkamera nicht scheitern. */
  const PREFERRED_CONSTRAINTS = {
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  };

  let stream = null;

  /** Gibt es die API? Außerhalb von HTTPS/localhost fehlt `navigator.mediaDevices`. */
  function isSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  /** Übersetzt DOMExceptions aus getUserMedia in verständliche Meldungen. */
  function toCameraError(err) {
    switch (err && err.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
      case 'SecurityError':
        return new CameraError('permission-denied',
          'Der Kamerazugriff wurde blockiert. Erlaube die Kamera in den Browser- oder Seiteneinstellungen und versuche es erneut.', err);
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return new CameraError('no-camera', 'Es wurde keine Kamera gefunden. Schließe eine Kamera an oder nutze ein Smartphone.', err);
      case 'NotReadableError':
      case 'TrackStartError':
        return new CameraError('in-use', 'Die Kamera wird gerade von einer anderen App oder einem anderen Tab benutzt. Schließe diese und versuche es erneut.', err);
      case 'OverconstrainedError':
      case 'ConstraintNotSatisfiedError':
        return new CameraError('constraints', 'Die Kamera unterstützt die angeforderten Einstellungen nicht.', err);
      case 'AbortError':
        return new CameraError('aborted', 'Der Kamerastart wurde abgebrochen. Bitte versuche es erneut.', err);
      default:
        return new CameraError('unknown', 'Die Kamera konnte nicht gestartet werden. Lade die Seite neu und versuche es noch einmal.', err);
    }
  }

  /**
   * Startet die Kamera und zeigt sie im übergebenen <video>-Element.
   * Muss nach einer Nutzeraktion aufgerufen werden, damit Browser den Dialog zeigen und das Video abspielen.
   */
  async function start(videoElement, options = {}) {
    stop();

    if (!isSupported()) {
      throw window.isSecureContext === false
        ? new CameraError('insecure-context', 'Die Kamera funktioniert nur über HTTPS oder auf localhost. Öffne die Seite über eine sichere Adresse.')
        : new CameraError('unsupported', 'Dein Browser unterstützt den Kamerazugriff nicht. Nutze eine aktuelle Version von Chrome, Firefox oder Safari.');
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia(PREFERRED_CONSTRAINTS);
    } catch (err) {
      // Zweiter Versuch ohne Wunschwerte, falls das Gerät sie nicht erfüllen kann.
      if (err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError')) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        } catch (retryErr) {
          throw toCameraError(retryErr);
        }
      } else {
        throw toCameraError(err);
      }
    }

    // Endet der Stream später von außen, wird die App informiert.
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        if (typeof options.onEnded === 'function') options.onEnded();
      });
    });

    // Attribute zusätzlich per Skript setzen: manche Safari-Versionen ignorieren sonst das HTML-Attribut.
    videoElement.muted = true;
    videoElement.playsInline = true;
    videoElement.srcObject = stream;

    try {
      await videoElement.play();
    } catch (err) {
      stop();
      throw new CameraError('playback', 'Das Kamerabild konnte nicht abgespielt werden. Tippe erneut auf „Erneut versuchen“.', err);
    }
  }

  /** Beendet alle Tracks, damit die Kamera-Anzeige des Geräts ausgeht. */
  function stop() {
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
    const video = document.getElementById('camera');
    if (video) video.srcObject = null;
  }

  function isActive() {
    return Boolean(stream && stream.getVideoTracks().some((t) => t.readyState === 'live'));
  }

  /** Liefert die tatsächlichen Kameraeinstellungen für den Debugbereich. */
  function getInfo() {
    const track = stream && stream.getVideoTracks()[0];
    if (!track) return null;
    const s = track.getSettings();
    return { facingMode: s.facingMode || 'unbekannt', width: s.width, height: s.height, label: track.label };
  }

  // Kamera freigeben, wenn die Seite verlassen wird (wichtig für iOS Safari).
  window.addEventListener('pagehide', stop);

  return { isSupported, start, stop, isActive, getInfo };
})();
