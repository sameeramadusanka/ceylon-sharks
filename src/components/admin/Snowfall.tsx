import { useEffect, useRef, useState } from 'react';

/**
 * Seasonal snowfall over the admin panel: a full-screen canvas that ignores clicks, plus a toggle.
 * It turns itself on and off by the visitor's date, so no deploy is needed when the season starts or ends.
 * Admin panel only - the public site doesn't use it.
 */

/** Off for now (the qualifier fireworks use the same corner). Set to true to bring the snow back; the dates below still apply. */
const SNOW_ENABLED = false;
/** Snow shows from SNOW_START to SNOW_END inclusive, every year ([month 1-12, day]). The range may wrap past New Year. */
const SNOW_START: [number, number] = [12, 1];
const SNOW_END: [number, number] = [1, 6];
/** Remembers someone's on/off choice in this browser. */
const STORAGE_KEY = 'ceylonsharks-admin-snow';
/** One flake per this many square CSS pixels, capped, so phones get fewer than desktops. */
const AREA_PER_FLAKE = 7000;
const MAX_FLAKES = 160;

function inSnowSeason(today: Date): boolean {
  const value = (today.getMonth() + 1) * 100 + today.getDate();
  const start = SNOW_START[0] * 100 + SNOW_START[1];
  const end = SNOW_END[0] * 100 + SNOW_END[1];
  return start <= end ? value >= start && value <= end : value >= start || value <= end;
}

interface Flake {
  x: number;
  y: number;
  radius: number;
  speed: number;
  phase: number;
  opacity: number;
}

function makeFlake(width: number, height: number, fromTop: boolean): Flake {
  const radius = 1 + Math.random() * 2.8;
  return {
    x: Math.random() * width,
    y: fromTop ? -radius * 2 : Math.random() * height,
    radius,
    // Bigger flakes look nearer, so they fall a little faster.
    speed: 25 + radius * 18 + Math.random() * 20,
    phase: Math.random() * Math.PI * 2,
    opacity: 0.5 + Math.random() * 0.45,
  };
}

export default function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Decided after mount: the date and stored choice are only known in the browser, not at build time.
  const [inSeason, setInSeason] = useState(false);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!SNOW_ENABLED || !inSnowSeason(new Date())) return;
    setInSeason(true);
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Storage blocked: fall back to the default below.
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setEnabled(stored ? stored === 'on' : !reducedMotion);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];

    function resize() {
      if (!canvas || !context) return;
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      const count = Math.min(MAX_FLAKES, Math.round((width * height) / AREA_PER_FLAKE));
      flakes = flakes.slice(0, count);
      while (flakes.length < count) flakes.push(makeFlake(width, height, false));
    }

    resize();
    window.addEventListener('resize', resize);

    let frame = 0;
    let last = performance.now();
    function draw(now: number) {
      if (!context) return;
      // Capped so a backgrounded tab (where frames stop) doesn't jump the flakes when it comes back.
      const seconds = Math.min((now - last) / 1000, 0.05);
      last = now;
      context.clearRect(0, 0, width, height);
      context.fillStyle = '#ffffff';
      for (let index = 0; index < flakes.length; index += 1) {
        const flake = flakes[index];
        flake.y += flake.speed * seconds;
        flake.phase += seconds * 1.2;
        if (flake.y > height + flake.radius * 2) flakes[index] = makeFlake(width, height, true);
        const drift = Math.sin(flake.phase) * flake.radius * 4;
        context.globalAlpha = flake.opacity;
        context.beginPath();
        context.arc(flake.x + drift, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }, [enabled]);

  if (!inSeason) return null;

  function toggle() {
    const next = !enabled;
    setEnabled(next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off');
    } catch {
      // Storage blocked: the choice lasts until the page is reloaded.
    }
  }

  return (
    <>
      {enabled && <canvas ref={canvasRef} className="ad-snow" aria-hidden="true" />}
      <button type="button" className="ad-corner-button" aria-pressed={enabled} onClick={toggle}>
        <span aria-hidden="true">❄</span> Snow: {enabled ? 'On' : 'Off'}
      </button>
    </>
  );
}
