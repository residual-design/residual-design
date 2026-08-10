// Shared group -> display style mapping, used by both viewer.js (robot
// dropdown labels) and depth_plot.js (scatter trace labels/colors).

const GROUP_STYLES = {
  flat: { label: 'Dry Land', color: '#14990b' },
  flat_adapt: { label: 'Adapt Dry Land', color: '#56f24b' },
  fluid_mlp: { label: 'Residual Slush Ensemble', color: '#be671c' },
  fluid_mlp_adapt: { label: 'Adapt Residual Slush Ensemble', color: '#ff8f2d' },
  fluid_gt: { label: 'True Slush', color: '#59c2f6' },
};
