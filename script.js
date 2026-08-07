const copyButton = document.querySelector('[data-copy-source]');
const lightbox = document.querySelector('.lightbox');
const lightboxTitle = document.querySelector('#lightbox-title');
const lightboxBody = document.querySelector('.lightbox-body');
const lightboxCaption = document.querySelector('.lightbox-caption');
const lightboxCloseTargets = document.querySelectorAll('[data-lightbox-close]');
const lightboxTriggers = document.querySelectorAll('.lightbox-trigger');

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
  lightboxCloseTargets[0]?.focus();
};

const closeLightbox = () => {
  if (!lightbox) {
    return;
  }

  lightbox.hidden = true;
  lightbox.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  lightboxBody?.replaceChildren();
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
  }
});

lightbox?.addEventListener('click', (event) => {
  if (event.target === lightbox) {
    closeLightbox();
  }
});

if (copyButton) {
  copyButton.addEventListener('click', async () => {
    const sourceId = copyButton.getAttribute('data-copy-source');
    const source = sourceId ? document.getElementById(sourceId) : null;
    const text = source?.textContent || '';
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