'use strict';

const GITHUB_REPO = 'rabbanyhmm/prime-ad-blocker';
const UPDATE_ALARM = 'github-update-check';
const ICON_PATHS = { 16: 'icons/icon16.png', 24: 'icons/icon48.png', 32: 'icons/icon48.png' };

const bitmapCache = {};
let lastRenderedLabel = null;
let renderSequence = 0;

async function loadBaseBitmap(size) {
  const path = ICON_PATHS[size];
  if (bitmapCache[path]) return bitmapCache[path];
  const res = await fetch(chrome.runtime.getURL(path));
  return (bitmapCache[path] = await createImageBitmap(await res.blob()));
}

function fillRoundRect(ctx, x, y, w, h, r, color) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function formatIconCount(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return n === 0 ? '' : (n > 99 ? '99+' : String(n));
}

async function renderIconWithTopLeftBadge(size, label) {
  const bitmap = await loadBaseBitmap(size);
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  if (!label) {
    ctx.drawImage(bitmap, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size);
  }

  const pad = size >= 32 ? 2 : 1;
  ctx.drawImage(bitmap, pad, pad, size - pad, size - pad);

  const isLarge = size >= 24;
  const h = isLarge ? (size >= 32 ? 12 : 10) : 8;
  const w = label.length === 1
    ? h
    : (isLarge ? Math.round(h * (label.length === 2 ? 1.32 : 1.66)) : (label.length === 2 ? 10 : 12));
  const r = isLarge ? Math.round(h * 0.42) : 3;
  const fontSize = isLarge ? (size >= 32 ? 9 : 7.5) : 6.5;

  if (isLarge) {
    fillRoundRect(ctx, 0, 0, w, h, r, '#ffffff');
    fillRoundRect(ctx, 1, 1, w - 2, h - 2, Math.max(1, r - 1), '#dc2626');
  } else {
    fillRoundRect(ctx, 0, 0, w, h, r, '#dc2626');
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 0.5);

  return ctx.getImageData(0, 0, size, size);
}

async function updatePinIconCount(count) {
  const label = formatIconCount(count);
  if (label === lastRenderedLabel) return;
  const seq = ++renderSequence;

  if (!label) {
    await chrome.action.setIcon({
      path: { 16: 'icons/icon16.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' }
    });
    if (seq === renderSequence) lastRenderedLabel = label;
    return;
  }

  try {
    const [img16, img24, img32] = await Promise.all([
      renderIconWithTopLeftBadge(16, label),
      renderIconWithTopLeftBadge(24, label),
      renderIconWithTopLeftBadge(32, label)
    ]);
    if (seq !== renderSequence) return;
    await chrome.action.setIcon({ imageData: { 16: img16, 24: img24, 32: img32 } });
    lastRenderedLabel = label;
  } catch (err) {
    if (seq !== renderSequence) return;
    await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    await chrome.action.setBadgeText({ text: label });
    lastRenderedLabel = label;
  }
}

async function syncIconFromStorage() {
  try {
    const data = await chrome.storage.local.get(['stats', 'enabled']);
    await updatePinIconCount(data.enabled === false ? 0 : (data.stats?.adsSkipped || 0));
  } catch (err) {}
}

function compareSemver(remote, local) {
  const parse = (v) => String(v || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const r = parse(remote), l = parse(local);
  for (let i = 0; i < Math.max(r.length, l.length); i++) {
    if ((r[i] || 0) !== (l[i] || 0)) return (r[i] || 0) > (l[i] || 0) ? 1 : -1;
  }
  return 0;
}

async function checkForUpdates() {
  try { chrome.runtime.requestUpdateCheck?.(() => {}); } catch (e) {}
  if (!GITHUB_REPO) return;

  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!res.ok) return;

    const release = await res.json();
    const latest = String(release.tag_name || '').replace(/^v/i, '').trim();
    if (latest && compareSemver(latest, chrome.runtime.getManifest().version) > 0) {
      await chrome.storage.local.set({
        updateAvailable: { version: latest, url: release.html_url || `https://github.com/${GITHUB_REPO}/releases/latest` }
      });
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
    } else {
      await chrome.storage.local.remove('updateAvailable');
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {}
}

async function injectIntoOpenPrimeTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://www.primevideo.com/*' });
    for (const tab of tabs) {
      if (!tab.id) continue;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['bridge.js'] });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', files: ['content.js'] });
      } catch (e) {}
    }
  } catch (err) {}
}

function boot() {
  chrome.alarms.get(UPDATE_ALARM, (a) => { if (!a) chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 720 }); });
  syncIconFromStorage();
  checkForUpdates();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.stats || changes.enabled)) syncIconFromStorage();
});
chrome.runtime.onUpdateAvailable.addListener(() => chrome.runtime.reload());
chrome.runtime.onInstalled.addListener(() => { boot(); injectIntoOpenPrimeTabs(); });
chrome.runtime.onStartup.addListener(boot);
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === UPDATE_ALARM) checkForUpdates(); });

syncIconFromStorage();
