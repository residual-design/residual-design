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
const showTrajectoryCheckbox = document.getElementById('show-trajectory') || { checked: true };
const showJointsCheckbox = document.getElementById('show-joints') || { checked: false };
const scrubber = document.getElementById('scrubber');
const frameLabel = document.getElementById('frame-label');
// const fitnessLabel = document.getElementById('fitness-label');
const statusMessage = document.getElementById('status-message');
const trackButtonsContainer = document.getElementById('track-buttons');
const hoverInfo = document.getElementById('hover-info');
let debugStatsEl = null;

// Extra-trace visibility toggles, keyed by track group key (e.g. 'ensemble'
// or a track id). Persists across robot switches so a toggle made on one
// robot carries over to the next; groups not seen yet default to visible.
const trackVisibilityPrefs = new Map();

// Manifest robot entries keyed by file path, used to build human-readable
// labels (e.g. for the loading status message) without a visible <select>.
const robotLabels = new Map();

function labelForRobot(r) {
  const groupLabel = (GROUP_STYLES[r.group] || {}).label || r.group;
  const seed = String(r.seed).padStart(2, '0');
  const depth = r.puddle_depth.toFixed(1).padStart(3, ' ');
  const fit = r.fitness.toFixed(2).padStart(6, ' ');
  return `Optimized with ${groupLabel}\nseed: ${seed} | depth: ${depth}m | fit: ${fit}m`;
}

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

function setStatusMessage(text) {
  statusMessage.textContent = '';
  String(text).split('\n').forEach((line, i) => {
    if (i > 0) statusMessage.appendChild(document.createElement('br'));
    statusMessage.appendChild(document.createTextNode(line));
  });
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
      setStatusMessage(`No robots found in ${MANIFEST_PATH}.`);
      return;
    }
    for (const r of manifest.robots) {
      robotLabels.set(r.file, labelForRobot(r));
    }
    if (robotSelect) {
        for (const r of manifest.robots) {
            const opt = document.createElement('option');
            opt.value = r.file;
            opt.textContent = robotLabels.get(r.file);
            robotSelect.appendChild(opt);
      }
    }
    await loadRobot(manifest.robots[0].file);
  } catch (err) {
    setStatusMessage(`Failed to load ${MANIFEST_PATH}: ${err.message}`);
  }
}

async function loadRobot(file) {
  stopPlayback();
  const label = robotLabels.get(file) || file;
  setStatusMessage(label);
  const resolvedFile = resolveDataPath(file);
  try {
    const res = await fetch(resolvedFile);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    currentData = await res.json();
    setStatusMessage(label);
  } catch (err) {
    setStatusMessage(`Failed to load ${resolvedFile}: ${err.message}`);
    currentData = null;
    return;
  }
  if (robotSelect) {
    robotSelect.value = file;
  }
  currentFrame = 0;
  const frameCount = getFrameCount(currentData);
  if (scrubber) {
    scrubber.max = Math.max(0, frameCount - 1);
    scrubber.value = 0;
  }
//   fitnessLabel.textContent = `Fitness: ${currentData.fitness.toFixed(2)} m`;
  renderTrackControls();
  computeViewBounds();
  drawFrame(0);
  playing = true;
  startPlayback();
}

function getTrackEntries(data) {
  if (!data) return [];
  if (Array.isArray(data.tracks)) {
    const tracks = data.tracks.filter(Boolean);
    if (tracks.length > 0) {
      return tracks;
    }
  }
  data.tracks = [{
    id: 'primary',
    label: 'primary',
    kind: 'primary',
    visible: true,
    alpha: 1.0,
    hatch: false,
    frames: Array.isArray(data.frames) ? data.frames : [],
  }];
  return data.tracks;
}

function getVisibleTracks(data) {
  return getTrackEntries(data).filter((track) => track.visible !== false);
}

function isPrimaryTrack(track) {
  return track.kind === 'primary' || track.id === 'primary';
}

// Draw order should place the primary track last so it always renders on top
// of ensemble/comparison traces.
function getVisibleTracksDrawOrder(data) {
  const visible = getVisibleTracks(data);
  const nonPrimary = visible.filter((track) => !isPrimaryTrack(track));
  const primary = visible.filter((track) => isPrimaryTrack(track));
  return [...nonPrimary, ...primary];
}

function getPrimaryTrack(data) {
  const tracks = getVisibleTracks(data);
  return tracks.find((track) => track.kind === 'primary' || track.id === 'primary') || tracks[0] || null;
}

function getNonPrimaryTracks(data) {
  return getTrackEntries(data).filter((track) => track.kind !== 'primary' && track.id !== 'primary');
}

function getTrackLabel(track) {
  if (!track) return 'trace';
  return track.label || track.id || 'trace';
}

function getTrackControlGroups(data) {
  const groups = [];
  const groupedTracks = new Map();

  for (const track of getNonPrimaryTracks(data)) {
    const key = track.kind === 'ensemble' ? 'ensemble' : track.id;
    if (!groupedTracks.has(key)) {
      groupedTracks.set(key, []);
      groups.push(key);
    }
    groupedTracks.get(key).push(track);
  }

  return groups.map((key) => {
    const tracks = groupedTracks.get(key) || [];
    return {
      key,
      tracks,
      label: key === 'ensemble' ? 'Ensemble' : getTrackLabel(tracks[0]),
    };
  });
}

function getFrameCount(data) {
  const primaryTrack = getPrimaryTrack(data);
  if (primaryTrack && Array.isArray(primaryTrack.frames)) {
    return primaryTrack.frames.length;
  }
  return Array.isArray(data && data.frames) ? data.frames.length : 0;
}

function trackBBox(track) {
  const frames = Array.isArray(track.frames) ? track.frames : [];
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (const frame of frames) {
    for (const [x, y] of frame) {
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  if (xMin > xMax || yMin > yMax) return null;
  return { xMin, xMax, yMin, yMax };
}

function computeViewBounds() {
  const d = currentData;
  // Base the camera on whichever visible trace spans the largest area,
  // rather than the union of every visible trace (a single far-flung
  // ensemble member shouldn't zoom the whole view out).
  let best = null;
  let bestArea = -Infinity;
  for (const track of getVisibleTracks(d)) {
    const bbox = trackBBox(track);
    if (!bbox) continue;
    const area = (bbox.xMax - bbox.xMin) * (bbox.yMax - bbox.yMin);
    if (area > bestArea) {
      bestArea = area;
      best = bbox;
    }
  }
  let { xMin, xMax, yMin, yMax } = best || { xMin: -5, xMax: 15, yMin: -6, yMax: 5 };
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

// Tallest track-buttons row height seen since the last resize/reload. The
// row is only allowed to grow from switching robots, never shrink, so the
// canvas doesn't jump when hovering onto a robot with fewer/no extra tracks;
// it's reset in the resize handler so it can shrink to fit the new layout.
let trackRowMinHeight = 0;

function renderTrackControls() {
  if (!trackButtonsContainer) return;
  const controlGroups = getTrackControlGroups(currentData);
  trackButtonsContainer.innerHTML = '';
  trackButtonsContainer.style.minHeight = '';
  controlGroups.forEach((group) => {
    // Apply any remembered preference for this group; otherwise fall back to
    // the data's own default visibility and remember that as the baseline.
    let isVisible;
    if (trackVisibilityPrefs.has(group.key)) {
      isVisible = trackVisibilityPrefs.get(group.key);
      group.tracks.forEach((track) => {
        track.visible = isVisible;
      });
    } else {
      isVisible = group.tracks.some((track) => track.visible !== false);
      trackVisibilityPrefs.set(group.key, isVisible);
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'track-toggle-btn';
    button.textContent = isVisible ? `Click to hide ${group.label} behavior` : `Click to show ${group.label} behavior`;
    button.dataset.trackId = group.key;
    if (isVisible) {
      button.classList.add('active');
    }
    button.addEventListener('click', () => {
      const nextVisible = !isVisible;
      group.tracks.forEach((track) => {
        track.visible = nextVisible;
      });
      trackVisibilityPrefs.set(group.key, nextVisible);
      renderTrackControls();
      computeViewBounds();
      drawFrame(currentFrame);
    });
    trackButtonsContainer.appendChild(button);
  });
  trackRowMinHeight = Math.max(trackRowMinHeight, trackButtonsContainer.offsetHeight);
  trackButtonsContainer.style.minHeight = `${trackRowMinHeight}px`;
}

function clearHoverInfo() {
  if (hoverInfo) {
    hoverInfo.textContent = 'Hovering over: None';
  }
}

function getHoveredTrackLabels(mouseX, mouseY, frameIdx) {
  if (!currentData || !viewBounds) return [];
  const labels = [];
  const visibleTracks = getVisibleTracks(currentData);
  const clampedFrameIdx = Math.max(0, Math.min(frameIdx, Math.max(0, getFrameCount(currentData) - 1)));
  const scale = worldScale();
  const seen = new Set();

  visibleTracks.forEach((track) => {
    const trackFrame = Array.isArray(track.frames) ? track.frames[clampedFrameIdx] : null;
    if (!trackFrame) return;
    for (let limbIdx = 0; limbIdx < currentData.n_limbs; limbIdx++) {
      const [x, y, theta] = trackFrame[limbIdx];
      const gene = currentData.limbs[limbIdx];
      const [px, py] = worldToPx(x, y);
      const wPx = gene.width * scale;
      const hPx = gene.length * scale;
      const localMouseX = mouseX - px;
      const localMouseY = mouseY - py;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const rotatedX = localMouseX * cos - localMouseY * sin;
      const rotatedY = localMouseX * sin + localMouseY * cos;
      const hit = rotatedX >= -wPx / 2 && rotatedX <= wPx / 2 && rotatedY >= -hPx / 2 && rotatedY <= hPx / 2;
      if (hit) {
        const label = getTrackLabel(track);
        if (!seen.has(label)) {
          seen.add(label);
          labels.push(label);
        }
      }
    }
  });

  return labels;
}

function updateHoverInfoFromEvent(event) {
  if (!currentData || !hoverInfo) return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
  const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
  const mouseX = (event.clientX - rect.left) * scaleX;
  const mouseY = (event.clientY - rect.top) * scaleY;
  const labels = getHoveredTrackLabels(mouseX, mouseY, currentFrame);
//   console.log('[viewer hover]', {
//     clientX: event.clientX,
//     clientY: event.clientY,
//     canvasX: mouseX,
//     canvasY: mouseY,
//     frame: currentFrame,
//     labels,
//   });
  if (labels.length > 0) {
    hoverInfo.textContent = 'Hovering over: ' + labels.join(' • ');
  } else {
    hoverInfo.textContent = 'Hovering over: None';
  }
}

function drawRectWorld(xLeft, xRight, yTop, yBottom, color, alpha) {
  const [px1, py1] = worldToPx(xLeft, yTop);
  const [px2, py2] = worldToPx(xRight, yBottom);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(Math.min(px1, px2), Math.min(py1, py2), Math.abs(px2 - px1), Math.abs(py2 - py1));
  ctx.globalAlpha = 1.0;
}

function drawHatchedRect(x, y, width, height, alpha) {
  const spacing = Math.max(20, Math.min(width, height) * 0.18);
  const lineWidth = Math.max(8, spacing * 0.3);
  const diagonalLength = Math.hypot(width, height) + spacing;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.globalAlpha = Math.max(0.2, alpha * 0.45);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let offset = -diagonalLength; offset < width + diagonalLength; offset += spacing) {
    ctx.moveTo(x + offset, y);
    ctx.lineTo(x + offset + diagonalLength, y + diagonalLength);
  }
  ctx.stroke();
  ctx.restore();
}

function drawFrame(frameIdx) {
  const d = currentData;
  const frameCount = getFrameCount(d);
  const clampedFrameIdx = Math.max(0, Math.min(frameIdx, Math.max(0, frameCount - 1)));
  const visibleTracks = getVisibleTracksDrawOrder(d);
  const scale = worldScale();

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const fallY = d.ground_height + d.floor_thickness;
  drawRectWorld(viewBounds.xMin, viewBounds.xMax, d.water_surface_y, fallY, WATER_COLOR, 0.3);
  drawRectWorld(viewBounds.xMin, viewBounds.xMax, fallY, viewBounds.yMin, LAND_COLOR, 0.5);

  if (showTrajectoryCheckbox.checked) {
    ctx.lineWidth = 1.5;
    for (const track of visibleTracks) {
      const trailAlpha = typeof track.alpha === 'number' ? Math.max(0.1, track.alpha * 0.4) : 0.4;
      const frames = Array.isArray(track.frames) ? track.frames : [];
      for (let limbIdx = 0; limbIdx < d.n_limbs; limbIdx++) {
        ctx.strokeStyle = LIMB_COLORS[limbIdx % LIMB_COLORS.length];
        ctx.globalAlpha = trailAlpha;
        ctx.beginPath();
        for (let t = 0; t <= clampedFrameIdx; t++) {
          const frameAtT = frames[t];
          if (!frameAtT) continue;
          const [x, y] = frameAtT[limbIdx];
          const [px, py] = worldToPx(x, y);
          if (t === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1.0;
  }

  for (const track of visibleTracks) {
    const trackFrame = Array.isArray(track.frames) ? track.frames[clampedFrameIdx] : null;
    if (!trackFrame) continue;
    const alpha = typeof track.alpha === 'number' ? track.alpha : 1.0;
    for (let limbIdx = 0; limbIdx < d.n_limbs; limbIdx++) {
      const [x, y, theta] = trackFrame[limbIdx];
      const gene = d.limbs[limbIdx];
      const [px, py] = worldToPx(x, y);
      const wPx = gene.width * scale;
      const hPx = gene.length * scale;

      ctx.save();
      ctx.translate(px, py);
      // World is y-up (CCW theta); canvas is y-down, so rotate by -theta.
      ctx.rotate(-theta);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = LIMB_COLORS[limbIdx % LIMB_COLORS.length];
      ctx.strokeStyle = 'black';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(-wPx / 2, -hPx / 2, wPx, hPx);
      ctx.fill();
      ctx.stroke();
      if (track.hatch) {
        drawHatchedRect(-wPx / 2, -hPx / 2, wPx, hPx, alpha);
      }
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
  }

  currentFrame = clampedFrameIdx;
  frameLabel.textContent = `Frame ${clampedFrameIdx + 1} / ${frameCount}`;
  if (scrubber) {
    scrubber.value = clampedFrameIdx;
  }
}

function startPlayback() {
  lastFrameTime = performance.now();
  resetStatsWindow(lastFrameTime);
  playPauseBtn.textContent = 'Pause';
  playPauseBtn.classList.add('active');
  animHandle = requestAnimationFrame(playbackLoop);
}

function stopPlayback() {
  playing = false;
  if (animHandle) cancelAnimationFrame(animHandle);
  playPauseBtn.textContent = 'Play';
  playPauseBtn.classList.remove('active');
}

function playbackLoop(now) {
  if (!playing || !currentData) return;
  const speed = parseFloat(speedSelect.value);
  const framerate = currentData.framerate || DEFAULT_FRAMERATE;
  const targetFps = framerate * speed;
  const frameInterval = 1000 / targetFps;
  const elapsed = now - lastFrameTime;
  const frameCount = getFrameCount(currentData);

  if (elapsed >= frameInterval) {
    // How many target frames have elapsed since we last drew? If the canvas
    // can't keep up, jump straight to the frame we should be on instead of
    // drawing every intermediate one, so playback speed stays correct.
    const framesElapsed = Math.max(1, Math.floor(elapsed / frameInterval));
    const skipped = framesElapsed - 1;
    const next = frameCount > 0 ? (currentFrame + framesElapsed) % frameCount : 0;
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

if (scrubber) {
  scrubber.addEventListener('input', () => {
    stopPlayback();
    drawFrame(parseInt(scrubber.value, 10));
  });
}

if (robotSelect) {
  robotSelect.addEventListener('change', () => loadRobot(robotSelect.value));
}
canvas.addEventListener('mousemove', updateHoverInfoFromEvent);
canvas.addEventListener('mouseleave', clearHoverInfo);

window.addEventListener('resize', () => {
  setCanvasResolution();
  trackRowMinHeight = 0;
  renderTrackControls();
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
