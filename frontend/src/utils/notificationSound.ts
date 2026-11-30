/**
 * Sintetizador ligero de campana de notificación (2 tonos agradables) usando Web Audio API.
 * No requiere archivos externos ni descargas, y falla silenciosamente si el navegador aún bloquea audio.
 */

let sharedAudioCtx: AudioContext | null = null;

function obtenerAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Desbloquea el AudioContext tras la primera interacción del usuario en el navegador.
 */
export function desbloquearAudioNotificaciones(): void {
  try {
    const ctx = obtenerAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignorar en entornos sin soporte de Web Audio
  }
}

/**
 * Reproduce un doble timbre limpio de campana (Mi5 -> La5) para alertar nuevas órdenes.
 */
export function reproducirCampanaOrden(): boolean {
  try {
    const ctx = obtenerAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const ahora = ctx.currentTime;
    const notas = [
      { freq: 659.25, inicio: 0, duracion: 0.22 }, // Mi5
      { freq: 880.0, inicio: 0.16, duracion: 0.36 }, // La5
    ];

    for (const nota of notas) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(nota.freq, ahora + nota.inicio);

      gain.gain.setValueAtTime(0.0001, ahora + nota.inicio);
      gain.gain.exponentialRampToValueAtTime(0.22, ahora + nota.inicio + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ahora + nota.inicio + nota.duracion);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ahora + nota.inicio);
      osc.stop(ahora + nota.inicio + nota.duracion + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}
