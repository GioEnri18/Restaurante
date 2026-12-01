/**
 * Sintetizador de campana amigable de servicio (timbre armónico cálido tipo mostrador/restaurante)
 * usando Web Audio API. El navegador puede pausar el audio si suspende el POS.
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
      void ctx.resume().catch(() => {});
    }
  } catch {
    // Ignorar en entornos sin soporte de Web Audio
  }
}

/**
 * Reproduce un toque amigable de campanita de restaurante (acorde cálido Sol5 -> Do6 -> Mi6 con armónicos suaves).
 */
export function reproducirCampanaOrden(): boolean {
  try {
    const ctx = obtenerAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const ahora = ctx.currentTime;
    // El acorde termina antes de la siguiente repetición de la campana (500 ms).
    const campanadas = [
      { freq: 783.99, inicio: 0, duracion: 0.17, volumen: 0.2 }, // Sol5
      { freq: 1046.5, inicio: 0.07, duracion: 0.21, volumen: 0.24 }, // Do6
      { freq: 1318.51, inicio: 0.14, duracion: 0.26, volumen: 0.2 }, // Mi6
    ];

    for (const c of campanadas) {
      // Fundamental suave (sine)
      const oscMain = ctx.createOscillator();
      const gainMain = ctx.createGain();
      oscMain.type = 'sine';
      oscMain.frequency.setValueAtTime(c.freq, ahora + c.inicio);

      gainMain.gain.setValueAtTime(0.0001, ahora + c.inicio);
      gainMain.gain.exponentialRampToValueAtTime(c.volumen, ahora + c.inicio + 0.015);
      gainMain.gain.exponentialRampToValueAtTime(0.0001, ahora + c.inicio + c.duracion);

      oscMain.connect(gainMain);
      gainMain.connect(ctx.destination);
      oscMain.start(ahora + c.inicio);
      oscMain.stop(ahora + c.inicio + c.duracion + 0.03);

      // Armónico brillante de campanilla (2x frecuencia con caída rápida)
      const oscBell = ctx.createOscillator();
      const gainBell = ctx.createGain();
      oscBell.type = 'triangle';
      oscBell.frequency.setValueAtTime(c.freq * 2, ahora + c.inicio);

      gainBell.gain.setValueAtTime(0.0001, ahora + c.inicio);
      gainBell.gain.exponentialRampToValueAtTime(c.volumen * 0.28, ahora + c.inicio + 0.01);
      gainBell.gain.exponentialRampToValueAtTime(0.0001, ahora + c.inicio + c.duracion * 0.55);

      oscBell.connect(gainBell);
      gainBell.connect(ctx.destination);
      oscBell.start(ahora + c.inicio);
      oscBell.stop(ahora + c.inicio + c.duracion * 0.6);
    }

    return true;
  } catch {
    return false;
  }
}
