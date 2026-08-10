// Client-side viewer for robot trajectories exported by
// residual_box2d/rss_plotting/web_export.py.
//
// Coordinate conventions mirror robot_video_utils.render_robot_frame:
// - World space is y-up, meters. Limb rectangles are centered at (x, y),
//   half-extents (width/2, length/2), rotated CCW by theta.
// - Ground is a flat rect from `ground_height + floor_thickness` down.
// - Water is a flat rect from `water_surface_y` (0) down to the ground rect.

const LIMB_COLORS = [
  '#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd',
  '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf',
];
const WATER_COLOR = '#add8e6';
const LAND_COLOR = '#8b4513';
const DEFAULT_FRAMERATE = 60;
const STATS_INTERVAL_MS = 500;

const VIEWER_CONFIG = window.WebViewerConfig || {};
const DATA_ROOT = (VIEWER_CONFIG.dataRoot || 'data').replace(/\/+$/, '');
const MANIFEST_PATH = VIEWER_CONFIG.manifestPath || `${DATA_ROOT}/manifest.json`;

function resolveDataPath(path) {
  if (!path) return path;
  if (/^(https?:)?\/\//.test(path) || path.startsWith('/')) return path;
  if (path.startsWith('data/')) {
    return `${DATA_ROOT}/${path.slice(5)}`;
  }
  return path;
}

// Enable via `?debug` in the URL (e.g. index.html?debug), or at runtime from
// the browser console with `setDebug(true)` / `setDebug(false)`.
let DEBUG = new URLSearchParams(window.location.search).has('debug');

const canvas = document.getElementById('viewer-canvas');
const ctx = canvas.getContext('2d');
const robotSelect = document.getElementById('robot-select');
const playPauseBtn = document.getElementById('play-pause');
const speedSelect = document.getElementById('speed-select');
const showTrajectoryCheckbox = document.getElementById('show-trajectory');
const showJointsCheckbox = document.getElementById('show-joints');
const scrubber = document.getElementById('scrubber');
const frameLabel = document.getElementById('frame-label');
const fitnessLabel = document.getElementById('fitness-label');
const statusMessage = document.getElementById('status-message');
let debugStatsEl = null;

let currentData = null;
let currentFrame = 0;
let playing = false;
let lastFrameTime = 0;
let animHandle = null;
let viewBounds = { xMin: -5, xMax: 15, yMin: -6, yMax: 5 };

// Rolling counters for the debug FPS/skip overlay, reset every STATS_INTERVAL_MS.
let statsWindowStart = 0;
let drawsInWindow = 0;
let framesSkippedInWindow = 0;

function ensureDebugStatsOverlay() {
  if (!DEBUG || debugStatsEl) return;
  debugStatsEl = document.createElement('div');
  debugStatsEl.id = 'debug-stats';
  document.body.appendChild(debugStatsEl);
}

window.setDebug = (enabled) => {
  DEBUG = !!enabled;
  if (DEBUG) {
    ensureDebugStatsOverlay();
    resetStatsWindow(performance.now());
  } else if (debugStatsEl) {
    debugStatsEl.remove();
    debugStatsEl = null;
  }
  console.log(`[viewer] debug ${DEBUG ? 'enabled' : 'disabled'}`);
};

function resetStatsWindow(now) {
  statsWindowStart = now;
  drawsInWindow = 0;
  framesSkippedInWindow = 0;
}

function reportStats(now, targetFps) {
  const elapsedS = (now - statsWindowStart) / 1000;
  if (elapsedS <= 0) return;
  const actualFps = drawsInWindow / elapsedS;
  const skipRate = framesSkippedInWindow / elapsedS;
  const text = `FPS: ${actualFps.toFixed(1)} / target ${targetFps.toFixed(1)}  |  skipped: ${skipRate.toFixed(1)}/s`;
  if (debugStatsEl) debugStatsEl.textContent = text;
  console.log(`[viewer] ${text}`);
  resetStatsWindow(now);
}

function setCanvasResolution() {
  // Keep backing resolution crisp regardless of the CSS-scaled display size.
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round((rect.width * 9 / 16) * dpr);
}

async function loadManifest() {
  try {
    const res = await fetch(MANIFEST_PATH);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = await res.json();
    if (!manifest.robots || manifest.robots.length === 0) {
      statusMessage.textContent = `No robots found in ${MANIFEST_PATH}.`;
      return;
    }
    for (const r of manifest.robots) {
      const opt = document.createElement('option');
      opt.value = r.file;
      const groupLabel = (GROUP_STYLES[r.group] || {}).label || r.group;
      opt.textContent = `Optimized with ${groupLabel} (seed: ${r.seed}) depth: ${r.puddle_depth}m, fit: ${r.fitness.toFixed(2)}m`;
      robotSelect.appendChild(opt);
    }
    await loadRobot(manifest.robots[0].file);
  } catch (err) {
    statusMessage.textContent = `Failed to load ${MANIFEST_PATH}: ${err.message}`;
  }
}

async function loadRobot(file) {
  stopPlayback();
  statusMessage.textContent = 'Loading...';
  const resolvedFile = resolveDataPath(file);
  try {
    const res = await fetch(resolvedFile);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    currentData = await res.json();
    statusMessage.textContent = '';
  } catch (err) {
    statusMessage.textContent = `Failed to load ${resolvedFile}: ${err.message}`;
    currentData = null;
    return;
  }
  robotSelect.value = file;
  currentFrame = 0;
  scrubber.max = currentData.frames.length - 1;
  scrubber.value = 0;
  fitnessLabel.textContent = `Fitness: ${currentData.fitness.toFixed(2)} m`;
  computeViewBounds();
  drawFrame(0);
  playing = true;
  startPlayback();
}

function computeViewBounds() {
  const d = currentData;
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const frame of d.frames) {
    for (const [x, y] of frame) {
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  const pad = 2;
  yMin = Math.min(yMin, d.ground_height) - pad;
  yMax += pad;
  xMin -= pad;
  xMax += pad;

  // Match canvas aspect ratio so limb rectangles aren't stretched.
  const canvasAspect = canvas.width / canvas.height;
  const dataAspect = (xMax - xMin) / (yMax - yMin);
  if (dataAspect > canvasAspect) {
    const targetHeight = (xMax - xMin) / canvasAspect;
    const extra = targetHeight - (yMax - yMin);
    yMin -= extra / 2;
    yMax += extra / 2;
  } else {
    const targetWidth = (yMax - yMin) * canvasAspect;
    const extra = targetWidth - (xMax - xMin);
    xMin -= extra / 2;
    xMax += extra / 2;
  }
  viewBounds = { xMin, xMax, yMin, yMax };
}

function worldToPx(x, y) {
  const { xMin, xMax, yMin, yMax } = viewBounds;
  const px = ((x - xMin) / (xMax - xMin)) * canvas.width;
  const py = canvas.height - ((y - yMin) / (yMax - yMin)) * canvas.height;
  return [px, py];
}

function worldScale() {
  return canvas.width / (viewBounds.xMax - viewBounds.xMin);
}

function drawRectWorld(xLeft, xRight, yTop, yBottom, color, alpha) {
  const [px1, py1] = worldToPx(xLeft, yTop);
  const [px2, py2] = worldToPx(xRight, yBottom);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(Math.min(px1, px2), Math.min(py1, py2), Math.abs(px2 - px1), Math.abs(py2 - py1));
  ctx.globalAlpha = 1.0;
}

function drawFrame(frameIdx) {
  const d = currentData;
  const frame = d.frames[frameIdx];
  const scale = worldScale();

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const fallY = d.ground_height + d.floor_thickness;
  drawRectWorld(viewBounds.xMin, viewBounds.xMax, d.water_surface_y, fallY, WATER_COLOR, 0.3);
  drawRectWorld(viewBounds.xMin, viewBounds.xMax, fallY, viewBounds.yMin, LAND_COLOR, 0.5);

  if (showTrajectoryCheckbox.checked) {
    ctx.lineWidth = 1.5;
    for (let limbIdx = 0; limbIdx < d.n_limbs; limbIdx++) {
      ctx.strokeStyle = LIMB_COLORS[limbIdx % LIMB_COLORS.length];
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      for (let t = 0; t <= frameIdx; t++) {
        const [x, y] = d.frames[t][limbIdx];
        const [px, py] = worldToPx(x, y);
        if (t === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.globalAlpha = 1.0;
    }
  }

  for (let limbIdx = 0; limbIdx < d.n_limbs; limbIdx++) {
    const [x, y, theta] = frame[limbIdx];
    const gene = d.limbs[limbIdx];
    const [px, py] = worldToPx(x, y);
    const wPx = gene.width * scale;
    const hPx = gene.length * scale;

    ctx.save();
    ctx.translate(px, py);
    // World is y-up (CCW theta); canvas is y-down, so rotate by -theta.
    ctx.rotate(-theta);
    ctx.fillStyle = LIMB_COLORS[limbIdx % LIMB_COLORS.length];
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.rect(-wPx / 2, -hPx / 2, wPx, hPx);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (showJointsCheckbox.checked && gene.parent_idx >= 0) {
      const localJointY = -gene.joint_rel_self * gene.length * 0.5;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const jx = x + (-localJointY * sin);
      const jy = y + (localJointY * cos);
      const [jpx, jpy] = worldToPx(jx, jy);
      ctx.beginPath();
      ctx.arc(jpx, jpy, 4, 0, Math.PI * 2);
      ctx.fillStyle = 'black';
      ctx.fill();
    }
  }

  currentFrame = frameIdx;
  frameLabel.textContent = `Frame ${frameIdx + 1} / ${d.frames.length}`;
  scrubber.value = frameIdx;
}

function startPlayback() {
  lastFrameTime = performance.now();
  resetStatsWindow(lastFrameTime);
  playPauseBtn.textContent = 'Pause';
  animHandle = requestAnimationFrame(playbackLoop);
}

function stopPlayback() {
  playing = false;
  if (animHandle) cancelAnimationFrame(animHandle);
  playPauseBtn.textContent = 'Play';
}

function playbackLoop(now) {
  if (!playing || !currentData) return;
  const speed = parseFloat(speedSelect.value);
  const framerate = currentData.framerate || DEFAULT_FRAMERATE;
  const targetFps = framerate * speed;
  const frameInterval = 1000 / targetFps;
  const elapsed = now - lastFrameTime;

  if (elapsed >= frameInterval) {
    // How many target frames have elapsed since we last drew? If the canvas
    // can't keep up, jump straight to the frame we should be on instead of
    // drawing every intermediate one, so playback speed stays correct.
    const framesElapsed = Math.max(1, Math.floor(elapsed / frameInterval));
    const skipped = framesElapsed - 1;
    const next = (currentFrame + framesElapsed) % currentData.frames.length;
    drawFrame(next);
    // Advance by the consumed intervals (not `now`) to avoid accumulating drift.
    lastFrameTime += framesElapsed * frameInterval;

    if (DEBUG) {
      drawsInWindow++;
      framesSkippedInWindow += skipped;
      if (now - statsWindowStart >= STATS_INTERVAL_MS) reportStats(now, targetFps);
    }
  }
  animHandle = requestAnimationFrame(playbackLoop);
}

playPauseBtn.addEventListener('click', () => {
  if (!currentData) return;
  if (playing) {
    stopPlayback();
  } else {
    playing = true;
    startPlayback();
  }
});

scrubber.addEventListener('input', () => {
  if (!currentData) return;
  stopPlayback();
  drawFrame(parseInt(scrubber.value, 10));
});

robotSelect.addEventListener('change', () => loadRobot(robotSelect.value));

window.addEventListener('resize', () => {
  setCanvasResolution();
  if (currentData) {
    computeViewBounds();
    drawFrame(currentFrame);
  }
});

// Hook for depth_plot.js: select a robot (by its manifest `file` path) from
// the fitness-vs-depth plot without re-fetching the manifest.
window.selectRobotFile = (file) => loadRobot(file);

setCanvasResolution();
ensureDebugStatsOverlay();
loadManifest();
