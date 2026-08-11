// Fitness-vs-slush-depth plot (Plotly.js), driven by the same manifest.json
// as viewer.js. Each manifest entry with a `group`/`puddle_depth` field
// (written by export_web_batch_adapt.py) becomes one jittered scatter point;
// hovering or clicking a point loads its trajectory in the canvas above via
// `window.selectRobotFile` (exposed by viewer.js).

// GROUP_STYLES is defined in group_styles.js (loaded before this file).
const DEFAULT_COLORS = ['#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22'];
const JITTER_WIDTH = 0.15;
const HIDDEN_BASELINE_GROUPS = new Set(['flat', 'fluid_mlp']);
const GROUP_RENDER_PRIORITY = new Map([
  ['flat_adapt', 0],
  ['fluid_gt', 1],
  ['fluid_mlp_adapt', 2],
]);

const DEPTH_PLOT_CONFIG = window.WebViewerConfig || {};
const DEPTH_DATA_ROOT = (DEPTH_PLOT_CONFIG.dataRoot || 'data').replace(/\/+$/, '');
const DEPTH_MANIFEST_PATH = DEPTH_PLOT_CONFIG.manifestPath || `${DEPTH_DATA_ROOT}/manifest.json`;

function robotPointKey(robot) {
  if (robot.id) return String(robot.id);
  if (robot.file) return String(robot.file);
  const seed = robot.seed !== undefined && robot.seed !== null ? robot.seed : 'seed';
  const puddleDepth =
    robot.puddle_depth !== undefined && robot.puddle_depth !== null
      ? robot.puddle_depth
      : 'depth';
  return `${robot.group || 'group'}-${seed}-${puddleDepth}`;
}

// Deterministic string hash -> [0, 1), so jitter is stable across reloads.
function hashUnit(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

async function buildDepthPlot() {
  const plotDiv = document.getElementById('depth-plot');
  if (!plotDiv) return;

  if (!window.Plotly || typeof window.Plotly.newPlot !== 'function') {
    plotDiv.textContent = 'Plotly failed to load.';
    return;
  }

  let manifest;
  try {
    const res = await fetch(DEPTH_MANIFEST_PATH);
    manifest = await res.json();
  } catch (err) {
    plotDiv.textContent = `Failed to load ${DEPTH_MANIFEST_PATH}: ${err.message}`;
    return;
  }

  const robots = (manifest.robots || []).filter(
    (r) => r.group !== undefined && r.puddle_depth !== undefined);
  if (robots.length === 0) {
    plotDiv.textContent = `No plottable (group/puddle_depth) entries in ${DEPTH_MANIFEST_PATH}.`;
    return;
  }

  const byGroup = new Map();
  for (const r of robots) {
    if (!byGroup.has(r.group)) byGroup.set(r.group, []);
    byGroup.get(r.group).push(r);
  }

  const groupedEntries = [...byGroup.entries()].sort(([groupA], [groupB]) => {
    const priorityA = GROUP_RENDER_PRIORITY.has(groupA)
      ? GROUP_RENDER_PRIORITY.get(groupA)
      : -1;
    const priorityB = GROUP_RENDER_PRIORITY.has(groupB)
      ? GROUP_RENDER_PRIORITY.get(groupB)
      : -1;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return String(groupA).localeCompare(String(groupB));
  });

  const traces = [];
  let colorIdx = 0;
  for (const [group, groupRobots] of groupedEntries) {
    const style = GROUP_STYLES[group] || {
      label: group,
      color: DEFAULT_COLORS[colorIdx++ % DEFAULT_COLORS.length],
    };
    const baselineHidden = HIDDEN_BASELINE_GROUPS.has(group);
    const initialVisibility = baselineHidden ? 'legendonly' : true;

    const scatterX = groupRobots.map(
      (r) => r.puddle_depth + (hashUnit(robotPointKey(r)) - 0.5) * JITTER_WIDTH);
    traces.push({
      type: 'scatter',
      mode: 'markers',
      visible: initialVisibility,
      name: style.label,
      legendgroup: group,
      x: scatterX,
      y: groupRobots.map((r) => r.fitness),
      customdata: groupRobots.map((r) => r.file),
      text: groupRobots.map((r) => labelForRobot(r).replace('\n', '<br>')),
      hovertemplate: '%{text}<extra></extra>',
      marker: { color: style.color, size: 7, opacity: 0.65 },
    });

    // Mean-per-depth trend line, overlaid on the jittered scatter.
    const byDepth = new Map();
    for (const r of groupRobots) {
      if (!byDepth.has(r.puddle_depth)) byDepth.set(r.puddle_depth, []);
      byDepth.get(r.puddle_depth).push(r.fitness);
    }
    const depths = [...byDepth.keys()].sort((a, b) => a - b);
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: `${style.label} (mean)`,
      legendgroup: group,
      showlegend: false,
      visible: initialVisibility,
      x: depths,
      y: depths.map((d) => {
        const vals = byDepth.get(d);
        return vals.reduce((a, b) => a + b, 0) / vals.length;
      }),
      line: { color: style.color, width: 2.5 },
      hoverinfo: 'skip',
    });
  }

  const isNarrow = window.innerWidth < 600;
  const layout = {
    xaxis: { title: 'Slush Depth (m)' },
    yaxis: { title: 'Fitness (m)' },
    hovermode: 'closest',
    height: 500,
    margin: isNarrow ? { t: 20, b: 100, l: 45, r: 15 } : { t: 20, b: 100 },
    legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: -0.2 },

  };
  try {
    await Plotly.newPlot(plotDiv, traces, layout, { responsive: true });
  } catch (err) {
    plotDiv.textContent = `Failed to render plot: ${err.message}`;
    return;
  }

  const selectFromPoint = (evt) => {
    const point = evt.points && evt.points[0];
    if (!point || !point.customdata) return;
    window.selectRobotFile(point.customdata);
  };
  plotDiv.on('plotly_hover', selectFromPoint);
  plotDiv.on('plotly_click', selectFromPoint);
}

buildDepthPlot();
