/** Drives the anemometer rotor from the selected hour's wind readings (m/s). */
import { clamp, type Listen } from './dom';

export function targetImpellerRps(windSpeed: number | null): number {
  if (windSpeed === null || !Number.isFinite(windSpeed) || windSpeed < 0.5) return 0;
  return Math.min(3, 0.2 + windSpeed / 4);
}

export function gustRpsForTime(baseSpeed: number | null, gustSpeed: number | null, elapsedSec: number): number {
  const baseRps = targetImpellerRps(baseSpeed);
  if (baseSpeed === null || gustSpeed === null || !Number.isFinite(baseSpeed) ||
      !Number.isFinite(gustSpeed) || gustSpeed - baseSpeed < 3) return baseRps;
  const cycle = elapsedSec % 8;
  if (cycle >= 1.5) return baseRps;
  const pulse = Math.sin(Math.PI * cycle / 1.5);
  return baseRps + (targetImpellerRps(gustSpeed) - baseRps) * pulse;
}

export function createImpeller(on: Listen, device: HTMLElement, motionAllowed: () => boolean) {
  const rotor = device.querySelector<HTMLElement>('.impeller')!;
  rotor.hidden = false;
  let windSpeed: number | null = null;
  let gustSpeed: number | null = null;
  let targetRps = 0;
  let currentRps = 0;
  let angle = 0;
  let elapsed = 0;
  let previousFrame: number | null = null;
  let frame: number | null = null;
  let destroyed = false;
  let inView = typeof IntersectionObserver === 'undefined';

  function update() {
    const active = !destroyed && inView && document.visibilityState === 'visible' && motionAllowed() &&
      (currentRps > 0 || targetRps > 0);
    if (active) {
      frame ??= requestAnimationFrame(rotate);
    } else {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = previousFrame = null;
    }
  }

  function rotate(now: number) {
    frame = null;
    const dt = previousFrame === null ? 0 : (now - previousFrame) / 1000;
    previousFrame = now;
    elapsed += dt;
    // A calm hour coasts to a stop, even if a gust reading is present.
    const desiredRps = targetRps === 0 ? 0 : gustRpsForTime(windSpeed, gustSpeed, elapsed);
    currentRps += (desiredRps - currentRps) * (1 - Math.exp(-dt / 0.4));
    if (targetRps === 0 && currentRps < 0.01) {
      currentRps = 0;
      elapsed = 0;
    }
    angle = (angle + currentRps * 360 * dt) % 360;
    rotor.style.setProperty('--impeller-angle', `${angle.toFixed(2)}deg`);
    rotor.style.setProperty('--impeller-blur', String(clamp((currentRps - 1.8) / 0.5)));
    update();
  }

  const observer = inView ? null : new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    update();
  });
  observer?.observe(device);
  on(document, 'visibilitychange', update);

  return {
    setWind(speed: number | null, gust: number | null) {
      windSpeed = speed;
      gustSpeed = gust;
      targetRps = targetImpellerRps(speed);
      update();
    },
    update,
    destroy() {
      destroyed = true;
      observer?.disconnect();
      update();
    },
  };
}
