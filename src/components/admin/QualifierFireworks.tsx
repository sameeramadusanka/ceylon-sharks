import { useEffect, useRef, useState } from 'react';

/**
 * Fireworks over the admin panel to celebrate reaching the qualifiers: about 5 seconds, every time the panel opens,
 * until the end of the qualifier match day. A click-through canvas plus a "QUALIFIED" card, and a Replay button.
 * Admin panel only - the public site doesn't use it.
 */

/** Plays until the end of Qualifier 1 day (vs Indian Bullets, 19 Dec 2026), Singapore time. */
const SHOW_UNTIL = new Date('2026-12-19T23:59:59+08:00');
/** The season's name, as the admin season picker shows it. */
const CARD_LABEL = '2026 September Supreme Division';
const CARD_TITLE = 'Qualified';
/** The whole show, in seconds: rockets launch in the first ~3.6 s and every burst has faded by the end. */
const DURATION = 5;
/** When each rocket goes up (seconds) and where across the screen (0-1). */
const LAUNCHES: [number, number][] = [
  [0, 0.25],
  [0.2, 0.72],
  [0.45, 0.5],
  [0.75, 0.15],
  [1.0, 0.85],
  [1.3, 0.38],
  [1.6, 0.62],
  [1.9, 0.3],
  [2.2, 0.8],
  [2.5, 0.2],
  [2.8, 0.55],
  [3.05, 0.7],
  [3.3, 0.4],
  [3.55, 0.6],
];
/** Club orange, white, amber and teal, as on the rest of the panel. */
const COLORS = ['#ff5310', '#f8f9f7', '#ffb347', '#2bb3c0', '#ff8a5c'];
const ROCKET_SECONDS = 0.45;
const SPARK_SECONDS = 1.2;
const SPARKS_PER_BURST = 90;

interface Rocket {
  launchAt: number;
  x: number;
  burstY: number;
  color: string;
  burst: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  color: string;
}

export default function QualifierFireworks() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [inWindow, setInWindow] = useState(false);
  // Bumped to start (or restart) a show; 0 means nothing is playing.
  const [run, setRun] = useState(0);

  // Decided after mount: the date and motion setting are only known in the browser, not at build time.
  useEffect(() => {
    if (Date.now() > SHOW_UNTIL.getTime()) return;
    setInWindow(true);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setRun(1);
  }, []);

  useEffect(() => {
    if (!run) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;
    function resize() {
      if (!canvas || !context) return;
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    // Sizes scale with the screen, so a phone gets the same show in miniature.
    const scale = Math.min(1, Math.max(0.55, Math.min(width, height) / 700));
    const rockets: Rocket[] = LAUNCHES.map(([launchAt, across]) => ({
      launchAt,
      x: width * across,
      burstY: height * (0.15 + Math.random() * 0.3),
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      burst: false,
    }));
    const sparks: Spark[] = [];

    const stop = () => setRun(0);
    // Any tap, click or key skips the rest of the show.
    window.addEventListener('pointerdown', stop);
    window.addEventListener('keydown', stop);

    let frame = 0;
    const start = performance.now();
    let last = start;
    function draw(now: number) {
      if (!context) return;
      const elapsed = (now - start) / 1000;
      if (elapsed >= DURATION) {
        stop();
        return;
      }
      // Capped so a frame after a pause (hidden tab) doesn't fling the sparks.
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      context.clearRect(0, 0, width, height);
      context.lineCap = 'round';

      for (const rocket of rockets) {
        if (rocket.burst || elapsed < rocket.launchAt) continue;
        const progress = (elapsed - rocket.launchAt) / ROCKET_SECONDS;
        if (progress >= 1) {
          rocket.burst = true;
          for (let index = 0; index < SPARKS_PER_BURST; index += 1) {
            const angle = (index / SPARKS_PER_BURST) * Math.PI * 2 + Math.random() * 0.05;
            const speed = (120 + Math.random() * 260) * scale;
            sparks.push({
              x: rocket.x,
              y: rocket.burstY,
              vx: Math.cos(angle) * speed,
              vy: Math.sin(angle) * speed,
              born: elapsed,
              color: Math.random() < 0.25 ? COLORS[1] : rocket.color,
            });
          }
          continue;
        }
        // Eases out as it climbs, with a short fading tail.
        const eased = 1 - Math.pow(1 - progress, 3);
        const y = height + 10 - (height + 10 - rocket.burstY) * eased;
        context.globalAlpha = 0.5;
        context.strokeStyle = '#ffd9b0';
        context.lineWidth = 2;
        context.beginPath();
        context.moveTo(rocket.x, y + 28 * (1 - eased) + 6);
        context.lineTo(rocket.x, y);
        context.stroke();
        context.globalAlpha = 1;
        context.fillStyle = '#ffd9b0';
        context.beginPath();
        context.arc(rocket.x, y, 2.4, 0, Math.PI * 2);
        context.fill();
      }

      const drag = Math.exp(-2.6 * dt);
      for (let index = sparks.length - 1; index >= 0; index -= 1) {
        const spark = sparks[index];
        const age = (elapsed - spark.born) / SPARK_SECONDS;
        if (age >= 1) {
          sparks.splice(index, 1);
          continue;
        }
        spark.vx *= drag;
        spark.vy = spark.vy * drag + 140 * scale * dt;
        spark.x += spark.vx * dt;
        spark.y += spark.vy * dt;
        // A short streak behind each spark, in the direction it's moving.
        context.globalAlpha = 1 - age;
        context.strokeStyle = spark.color;
        context.lineWidth = 2.2 * scale + 0.6;
        context.beginPath();
        context.moveTo(spark.x - spark.vx * 0.035, spark.y - spark.vy * 0.035);
        context.lineTo(spark.x, spark.y);
        context.stroke();
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [run]);

  if (!inWindow) return null;

  return (
    <>
      {run > 0 && (
        // key restarts the card's CSS animation on every replay.
        <div key={run}>
          <canvas ref={canvasRef} className="ad-fireworks" aria-hidden="true" />
          <div className="ad-fireworks-card" role="status">
            <span className="ad-fireworks-card__label">{CARD_LABEL}</span>
            <span className="ad-fireworks-card__title">{CARD_TITLE}</span>
          </div>
        </div>
      )}
      <button
        type="button"
        className="ad-corner-button"
        // The window-level pointerdown would stop the show this click is about to restart; keep it from reaching there.
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setRun((current) => current + 1)}
      >
        <span aria-hidden="true">🎆</span> Replay
      </button>
    </>
  );
}
