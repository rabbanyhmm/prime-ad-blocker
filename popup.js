'use strict';

(function () {
  const statusDot = document.getElementById('status-dot');
  const statusText = document.getElementById('status-text');
  const versionText = document.getElementById('version-text');
  const toggleEnabled = document.getElementById('toggle-enabled');
  const metricSkipped = document.getElementById('metric-skipped');
  const metricSaved = document.getElementById('metric-saved');
  const metricDurationLabel = document.getElementById('metric-duration-label');
  const metricDuration = document.getElementById('metric-duration');
  const metricEscape = document.getElementById('metric-escape');
  const updateLink = document.getElementById('update-link');

  let pollTimer = null;
  let isEnabled = true;
  let lastStoredStats = { adsSkipped: 0, totalSecondsSaved: 0, lastEscapeTime: '0.00s', lastAdDurationSeconds: 0 };

  versionText.textContent = `v${chrome.runtime.getManifest().version}`;

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (s < 60) return `${s}s`;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    if (h > 0) return `${h}h ${m}m`;
    return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  }

  function renderLastAdFallback() {
    metricDurationLabel.textContent = 'Last ad';
    metricDuration.textContent = lastStoredStats.lastAdDurationSeconds > 0
      ? formatDuration(lastStoredStats.lastAdDurationSeconds)
      : 'None';
  }

  function renderStats(stats) {
    const safe = stats || {};
    lastStoredStats = safe;
    metricSkipped.textContent = Number(safe.adsSkipped) || 0;
    metricSaved.textContent = formatDuration(safe.totalSecondsSaved);
    metricEscape.textContent = typeof safe.lastEscapeTime === 'string' ? safe.lastEscapeTime : '0.00s';
    if (!isEnabled || statusText.textContent !== 'Skipping ad') {
      renderLastAdFallback();
    }
  }

  function renderUpdateBanner(update) {
    if (update && update.version && update.url) {
      updateLink.textContent = `Update available: v${update.version}`;
      updateLink.href = update.url;
      updateLink.classList.remove('hidden');
    } else {
      updateLink.classList.add('hidden');
    }
  }

  function applyEnabledUI(enabled) {
    isEnabled = enabled !== false;
    toggleEnabled.checked = isEnabled;
    if (!isEnabled) {
      statusDot.className = 'dot dot-idle';
      statusText.textContent = 'Disabled';
      renderLastAdFallback();
    }
  }

  async function pushEnabledToOpenPrimeTabs(enabled) {
    try {
      const tabs = await chrome.tabs.query({ url: 'https://www.primevideo.com/*' });
      await Promise.all(tabs.map((tab) => {
        if (!tab.id) return Promise.resolve();
        return chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          args: [enabled],
          func: (nextEnabled) => {
            window.__primeAdBlocker?.setEnabled?.(nextEnabled);
          }
        }).catch(() => {});
      }));
    } catch (e) {}
  }

  async function loadStoredState() {
    const data = await chrome.storage.local.get(['stats', 'updateAvailable', 'enabled']);
    applyEnabledUI(data.enabled);
    renderStats(data.stats);
    renderUpdateBanner(data.updateAvailable);
  }

  async function pollActiveTab() {
    if (!isEnabled) {
      statusDot.className = 'dot dot-idle';
      statusText.textContent = 'Disabled';
      renderLastAdFallback();
      return;
    }

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || !tab.url || !tab.url.includes('primevideo.com')) {
        statusDot.className = 'dot dot-idle';
        statusText.textContent = 'Not on Prime Video';
        renderLastAdFallback();
        return;
      }

      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: () => window.__primeAdBlocker?.getLiveState?.() || null
      });

      const live = results?.[0]?.result;
      if (!live) {
        statusDot.className = 'dot dot-active';
        statusText.textContent = 'Ready on Prime Video';
        renderLastAdFallback();
        return;
      }

      const stored = await chrome.storage.local.get(['statsInitialized']);
      if (!stored.statsInitialized && live.stats) {
        renderStats(live.stats);
      }

      if (live.state?.isAdActive) {
        const rem = live.state.remainingSeconds ?? live.state.detectedDurationSeconds;
        metricDurationLabel.textContent = 'Current ad';
        metricDuration.textContent = rem != null ? `${rem}s` : 'Active';
        statusDot.className = 'dot dot-skipping';
        statusText.textContent = 'Skipping ad';
      } else {
        renderLastAdFallback();
        if (live.video && !live.video.paused) {
          statusDot.className = 'dot dot-active';
          statusText.textContent = 'Active on Prime Video';
        } else {
          statusDot.className = 'dot dot-active';
          statusText.textContent = live.video ? 'Paused' : 'Ready on Prime Video';
        }
      }
    } catch (e) {
      statusDot.className = 'dot dot-idle';
      statusText.textContent = 'Ready';
    }
  }

  toggleEnabled.addEventListener('change', async () => {
    const nextEnabled = toggleEnabled.checked;
    applyEnabledUI(nextEnabled);
    await chrome.storage.local.set({ enabled: nextEnabled });
    await pushEnabledToOpenPrimeTabs(nextEnabled);
    if (nextEnabled) {
      pollActiveTab();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.stats) renderStats(changes.stats.newValue);
    if (changes.updateAvailable) renderUpdateBanner(changes.updateAvailable.newValue);
    if (changes.enabled) {
      applyEnabledUI(changes.enabled.newValue);
      if (changes.enabled.newValue !== false) pollActiveTab();
    }
  });

  loadStoredState().then(pollActiveTab);
  pollTimer = setInterval(pollActiveTab, 250);

  window.addEventListener('unload', () => {
    if (pollTimer) clearInterval(pollTimer);
  });
})();
