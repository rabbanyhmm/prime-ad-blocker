'use strict';

(function () {
  const MSG_SOURCE = 'prime-ad-blocker';
  let writeQueue = Promise.resolve();

  function enqueueStorage(task) {
    writeQueue = writeQueue.then(task).catch(() => {});
    return writeQueue;
  }

  function sendSyncToPage(stats, enabled) {
    window.postMessage({
      source: MSG_SOURCE,
      type: 'SYNC_STATE',
      stats,
      enabled: enabled !== false
    }, '*');
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.enabled) {
      window.postMessage({
        source: MSG_SOURCE,
        type: 'SET_ENABLED',
        enabled: changes.enabled.newValue !== false
      }, '*');
    }
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== MSG_SOURCE) {
      return;
    }

    const { type } = event.data;

    if (type === 'REQUEST_SYNC') {
      const legacy = event.data.legacyStats || {};
      enqueueStorage(async () => {
        const stored = await chrome.storage.local.get(['stats', 'statsInitialized', 'enabled']);
        const enabled = stored.enabled !== false;

        if (!stored.statsInitialized) {
          const adsSkipped = Math.max(0, Number(legacy.adsSkipped) || 0);
          let totalSecondsSaved = Math.max(0, Number(legacy.totalSecondsSaved) || 0);
          if (adsSkipped > 0 && totalSecondsSaved > adsSkipped * 240) {
            totalSecondsSaved = adsSkipped * 45;
          }
          const initialStats = {
            adsSkipped,
            totalSecondsSaved,
            lastEscapeTime: typeof legacy.lastEscapeTime === 'string' ? legacy.lastEscapeTime : '0.00s',
            lastAdDurationSeconds: Math.max(0, Number(legacy.lastAdDurationSeconds) || 0)
          };
          await chrome.storage.local.set({
            stats: initialStats,
            statsInitialized: true,
            enabled
          });
          sendSyncToPage(initialStats, enabled);
        } else {
          sendSyncToPage(
            stored.stats || { adsSkipped: 0, totalSecondsSaved: 0, lastEscapeTime: '0.00s', lastAdDurationSeconds: 0 },
            enabled
          );
        }
      });
      return;
    }

    if (type === 'RECORD_AD') {
      const deltaSkipped = Math.max(0, Number(event.data.deltaSkipped) || 0);
      const deltaSeconds = Math.max(0, Number(event.data.deltaSeconds) || 0);
      const lastEscapeTime = typeof event.data.lastEscapeTime === 'string' ? event.data.lastEscapeTime : null;
      const lastAdDurationSeconds = Math.max(0, Number(event.data.lastAdDurationSeconds) || 0);

      if (deltaSkipped === 0 && deltaSeconds === 0 && !lastEscapeTime && lastAdDurationSeconds === 0) {
        return;
      }

      enqueueStorage(async () => {
        const stored = await chrome.storage.local.get(['stats', 'enabled']);
        const current = stored.stats || { adsSkipped: 0, totalSecondsSaved: 0, lastEscapeTime: '0.00s', lastAdDurationSeconds: 0 };
        const updated = {
          adsSkipped: (Number(current.adsSkipped) || 0) + deltaSkipped,
          totalSecondsSaved: (Number(current.totalSecondsSaved) || 0) + deltaSeconds,
          lastEscapeTime: lastEscapeTime || current.lastEscapeTime || '0.00s',
          lastAdDurationSeconds: lastAdDurationSeconds > 0
            ? lastAdDurationSeconds
            : (Number(current.lastAdDurationSeconds) || 0)
        };
        await chrome.storage.local.set({ stats: updated, statsInitialized: true });
        sendSyncToPage(updated, stored.enabled !== false);
      });
    }
  });
})();
