const copyButton = document.querySelector('[data-copy-source]');
const lightbox = document.querySelector('.lightbox');
const lightboxTitle = document.querySelector('#lightbox-title');
const lightboxBody = document.querySelector('.lightbox-body');
const lightboxCaption = document.querySelector('.lightbox-caption');
const lightboxCloseTargets = document.querySelectorAll('[data-lightbox-close]');
const lightboxTriggers = document.querySelectorAll('.lightbox-trigger');

const getFirstElement = (nodeList) => {
  if (!nodeList || nodeList.length === 0) {
    return null;
  }
  return nodeList[0];
};

const copyTextToClipboard = async (text) => {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }

  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  textArea.style.left = '-9999px';
  document.body.append(textArea);
  textArea.focus();
  textArea.select();

  const copied = document.execCommand('copy');
  textArea.remove();
  return copied;
};

const openLightbox = (trigger) => {
  if (!lightbox || !lightboxBody || !lightboxTitle || !lightboxCaption) {
    return;
  }

  const src = trigger.getAttribute('data-lightbox-src');
  const type = trigger.getAttribute('data-lightbox-type') || 'img';
  const title = trigger.getAttribute('data-lightbox-title') || 'Figure';
  const caption = trigger.getAttribute('data-lightbox-caption') || '';

  if (!src) {
    return;
  }

  lightboxBody.replaceChildren();
  lightboxTitle.textContent = title;
  lightboxCaption.textContent = caption;

  if (type === 'pdf') {
    const frame = document.createElement('iframe');
    frame.src = src;
    frame.title = title;
    frame.loading = 'lazy';
    lightboxBody.append(frame);
  } else {
    const image = document.createElement('img');
    image.src = src;
    image.alt = title;
    lightboxBody.append(image);
  }

  lightbox.hidden = false;
  lightbox.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  const firstCloseButton = getFirstElement(lightboxCloseTargets);
  if (firstCloseButton) {
    firstCloseButton.focus();
  }
};

const closeLightbox = () => {
  if (!lightbox) {
    return;
  }

  lightbox.hidden = true;
  lightbox.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  if (lightboxBody) {
    lightboxBody.replaceChildren();
  }
};

lightboxTriggers.forEach((trigger) => {
  trigger.addEventListener('click', () => openLightbox(trigger));
  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openLightbox(trigger);
    }
  });
});

lightboxCloseTargets.forEach((target) => {
  target.addEventListener('click', closeLightbox);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && lightbox && !lightbox.hidden) {
    closeLightbox();
    return;
  }

  if (event.key === 'Escape' && focusModal && !focusModal.hidden) {
    closeInteractiveFocus();
  }
});

if (lightbox) {
  lightbox.addEventListener('click', (event) => {
    if (event.target === lightbox) {
      closeLightbox();
    }
  });
}

if (copyButton) {
  copyButton.addEventListener('click', async () => {
    const sourceId = copyButton.getAttribute('data-copy-source');
    const source = sourceId ? document.getElementById(sourceId) : null;
    const text = source ? source.textContent || '' : '';
    try {
      const copied = await copyTextToClipboard(text);
      if (!copied) {
        throw new Error('Copy command was rejected');
      }
      const original = copyButton.textContent;
      copyButton.textContent = 'Copied';
      setTimeout(() => {
        copyButton.textContent = original;
      }, 1400);
    } catch {
      copyButton.textContent = 'Copy failed';
    }
  });
}

const interactiveShell = document.querySelector('[data-interactive-shell]');
const focusModal = document.querySelector('.interactive-focus');
const focusTitle = document.querySelector('#interactive-focus-title');
const focusBody = document.querySelector('.interactive-focus-body');
const focusCloseTargets = document.querySelectorAll('[data-interactive-close]');
const focusButtons = document.querySelectorAll('[data-focus-panel]');

const callAdapter = (adapters, adapterKey, methodName, ...args) => {
  if (!adapters) {
    return;
  }

  const adapter = adapters[adapterKey];
  if (adapter && typeof adapter[methodName] === 'function') {
    return adapter[methodName](...args);
  }
};

const interactiveState = {
  activePanel: null,
  placeholder: null,
  originalParent: null,
  nextSibling: null,
  adapters: null,
};

const loadScriptOnce = (src) =>
  new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-interactive-src="${src}"]`)) {
      resolve();
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.interactiveSrc = src;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)));
    document.head.append(script);
  });

const normalizeProviderRoot = (root) => root.replace(/\/+$/, '');

const createLegacyAdapters = () => {
  const viewerAdapter = {
    init: async () => undefined,
    setSelection: async (selection) => {
      if (selection && selection.file && typeof window.selectRobotFile === 'function') {
        await window.selectRobotFile(selection.file);
      }
    },
    setPlayback: ({ playing, speed } = {}) => {
      const speedSelect = document.getElementById('speed-select');
      const playPauseBtn = document.getElementById('play-pause');

      if (speedSelect && Number.isFinite(speed)) {
        speedSelect.value = String(speed);
        speedSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }

      if (typeof playing === 'boolean' && playPauseBtn) {
        const expectsPauseLabel = playing;
        const isPlaying = (playPauseBtn.textContent || '').trim() === 'Pause';
        if (expectsPauseLabel !== isPlaying) {
          playPauseBtn.click();
        }
      }
    },
    resize: () => {
      window.dispatchEvent(new Event('resize'));
    },
    destroy: () => undefined,
  };

  const plotAdapter = {
    init: async () => undefined,
    setSelection: async () => undefined,
    setPlayback: () => undefined,
    resize: () => {
      if (window.Plotly) {
        const plot = document.getElementById('depth-plot');
        if (plot) {
          window.Plotly.Plots.resize(plot);
        }
      }
    },
    destroy: () => undefined,
  };

  return { viewer: viewerAdapter, plot: plotAdapter };
};

const loadInteractiveProviders = async () => {
  if (!interactiveShell) {
    return null;
  }

  const providerRoot = normalizeProviderRoot(
    interactiveShell.getAttribute('data-provider-root') || 'web_viewer',
  );
  const dataRoot = `${providerRoot}/data`;

  // Future providers can read these values; legacy providers ignore unknown keys.
  window.WebViewerConfig = {
    ...(window.WebViewerConfig || {}),
    providerRoot,
    dataRoot,
    manifestPath: `${dataRoot}/manifest.json`,
  };

  const providerFactory = window.InteractiveProviders && window.InteractiveProviders.createBundle;
  if (typeof providerFactory === 'function') {
    const adapters = providerFactory({ root: providerRoot, shell: interactiveShell });
    if (adapters && adapters.viewer && typeof adapters.viewer.init === 'function') {
      await adapters.viewer.init(interactiveShell, { autoplay: true });
    }
    if (adapters && adapters.plot && typeof adapters.plot.init === 'function') {
      await adapters.plot.init(interactiveShell, { interactive: true });
    }
    return adapters;
  }

  const scripts = [
    'https://cdn.plot.ly/plotly-2.35.2.min.js',
    `${providerRoot}/group_styles.js`,
    `${providerRoot}/viewer.js`,
    `${providerRoot}/depth_plot.js`,
  ];

  for (const src of scripts) {
    // Sequential loading preserves dependency order for non-module provider scripts.
    await loadScriptOnce(src);
  }

  return createLegacyAdapters();
};

const closeInteractiveFocus = () => {
  if (!focusModal || !focusBody || !interactiveState.activePanel) {
    return;
  }

  const { activePanel, placeholder, originalParent, nextSibling } = interactiveState;

  if (originalParent) {
    if (nextSibling && nextSibling.parentElement === originalParent) {
      originalParent.insertBefore(activePanel, nextSibling);
    } else {
      originalParent.appendChild(activePanel);
    }
  }

  if (placeholder) {
    placeholder.remove();
  }
  activePanel.classList.remove('is-focused');
  activePanel.querySelectorAll('.interactive-panel').forEach((child) => {
    child.classList.remove('is-focused');
  });

  focusModal.hidden = true;
  focusModal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';

  interactiveState.activePanel = null;
  interactiveState.placeholder = null;
  interactiveState.originalParent = null;
  interactiveState.nextSibling = null;

  callAdapter(interactiveState.adapters, 'viewer', 'resize');
  callAdapter(interactiveState.adapters, 'plot', 'resize');
};

const openInteractiveFocus = (panelId, title) => {
  if (!focusModal || !focusBody || !interactiveShell) {
    return;
  }

  const panel = document.getElementById(panelId);
  if (!panel || interactiveState.activePanel === panel) {
    return;
  }

  if (interactiveState.activePanel) {
    closeInteractiveFocus();
  }

  const placeholder = document.createElement('div');
  placeholder.className = 'interactive-focus-placeholder';
  placeholder.hidden = true;

  interactiveState.activePanel = panel;
  interactiveState.placeholder = placeholder;
  interactiveState.originalParent = panel.parentElement;
  interactiveState.nextSibling = panel.nextElementSibling;

  if (panel.parentElement) {
    panel.parentElement.insertBefore(placeholder, panel);
  }
  focusBody.replaceChildren(panel);
  panel.classList.add('is-focused');
  panel.querySelectorAll('.interactive-panel').forEach((child) => {
    child.classList.add('is-focused');
  });

  if (focusTitle) {
    focusTitle.textContent = title || 'Focused View';
  }

  focusModal.hidden = false;
  focusModal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  const firstFocusClose = getFirstElement(focusCloseTargets);
  if (firstFocusClose) {
    firstFocusClose.focus();
  }

  callAdapter(interactiveState.adapters, 'viewer', 'resize');
  callAdapter(interactiveState.adapters, 'plot', 'resize');
};

if (interactiveShell) {
  loadInteractiveProviders()
    .then((adapters) => {
      interactiveState.adapters = adapters;
      callAdapter(adapters, 'viewer', 'setPlayback', { playing: true });
      callAdapter(adapters, 'viewer', 'resize');
      callAdapter(adapters, 'plot', 'resize');
    })
    .catch((error) => {
      const statusMessage = document.getElementById('status-message');
      if (statusMessage) {
        statusMessage.textContent = `Failed to initialize interactive viewer: ${error.message}`;
      }
    });
}

focusButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const panelId = button.getAttribute('data-focus-panel');
    const title = button.getAttribute('data-focus-title');
    if (panelId) {
      openInteractiveFocus(panelId, title || 'Focused View');
    }
  });
});

focusCloseTargets.forEach((target) => {
  target.addEventListener('click', closeInteractiveFocus);
});

if (focusModal) {
  focusModal.addEventListener('click', (event) => {
    if (event.target === focusModal) {
      closeInteractiveFocus();
    }
  });
}