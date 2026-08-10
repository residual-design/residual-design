# web_viewer

Static, client-side viewer for robot trajectories, deployable as-is to GitHub
Pages (no build step, no server-side code).

## Usage

1. Generate trajectories with `residual_box2d.rss_plotting.web_export`:

   ```python
   from residual_box2d.rss_plotting.web_export import export_sim_result, write_manifest

   entries = []
   for robot_id, sim_result in my_sim_results.items():
       entries.append(export_sim_result(
           sim_result, out_dir='web_viewer', robot_id=robot_id,
           frame_skip=3,       # decimate frames to control file size / playback speed
           floor_thickness=1.0,
       ))
   write_manifest(entries, out_dir='web_viewer')
   ```

   This writes `web_viewer/data/<robot_id>.json` per trajectory plus
   `web_viewer/data/manifest.json` (the index the page loads first).

2. Serve the folder locally to test: `python3 -m http.server` from inside
   `web_viewer/`, then open `http://localhost:8000`.

3. Publish `web_viewer/` as the GitHub Pages root (or copy its contents into
   your `*.github.io` repo).

## Data format

`data/manifest.json`:
```json
{"robots": [{"id": "...", "label": "...", "fitness": 1.23, "n_frames": 400, "file": "data/robotA.json"}]}
```

`data/<robot_id>.json` — one exported trajectory:
```json
{
  "id": "robotA", "label": "Robot A", "fitness": 1.23, "n_limbs": 5,
  "ground_height": -4.0, "floor_thickness": 1.0, "water_surface_y": 0.0,
  "framerate": 20.0,
  "limbs": [
    {"parent_idx": -1, "joint_rel_parent": 1.0, "joint_rel_self": -1.0,
     "length": 2.1, "width": 0.476, "angle0": 0.0, "motor_enabled": true},
    "... one entry per limb, matches RobotGenome.morph_genome ordering ..."
  ],
  "frames": [
    "[[x, y, theta], ... one triple per limb] -- one entry per exported frame",
    "..."
  ]
}
```

Frame `(x, y)` values are already centered (`x_offset` subtracted at export
time), matching `robot_video_utils.render_robot_frame`'s convention, so the
client never needs `x_offset`. Limb rectangles are centered at `(x, y)` with
half-extents `(width/2, length/2)`, rotated CCW by `theta` — identical to
`get_rectangle_corners` in `evolution/rect_numba_utils.py`.

## Scaling to hundreds of trajectories

- Only `data/manifest.json` loads on page load; individual trajectory files
  fetch lazily when selected from the dropdown, so total dataset size isn't
  bounded by browser memory the way it would be with an eagerly-loaded bundle.
- Use `frame_skip` at export time (e.g. 3-5) to cut file size/bandwidth;
  `framerate` is auto-adjusted so playback speed stays real-time.
- `decimals` (default 4) rounds floats before JSON serialization to shave
  bytes without visibly affecting rendering.
- If a few hundred trajectories at full resolution ever approach GitHub's
  per-file/repo size limits, the next step would be swapping the per-frame
  JSON arrays for a binary format (e.g. `Float32Array` written to a `.bin`
  file, fetched with `ArrayBuffer` + `DataView`), but plain JSON has been
  left as the default for simplicity since GitHub Pages serves gzip/brotli
  transfer encoding automatically for text content.
