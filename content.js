'use strict';

(function () {
  if (window.__PV_SKIPPER_INTERVAL__) {
    clearInterval(window.__PV_SKIPPER_INTERVAL__);
    window.__PV_SKIPPER_INTERVAL__ = null;
  }
  if (window.__primeAdBlockerTimer) {
    clearInterval(window.__primeAdBlockerTimer);
    window.__primeAdBlockerTimer = null;
  }

  const MSG_SOURCE = 'prime-ad-blocker';
  const LEGACY_STORAGE_KEY = '__PV_TURBO_STATS__';

  function readLegacyStats() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
      if (parsed && typeof parsed === 'object') {
        const adsSkipped = Math.max(0, Number(parsed.adsSkipped) || 0);
        let totalSecondsSaved = Math.max(0, Number(parsed.totalSecondsSaved) || 0);
        if (adsSkipped > 0 && totalSecondsSaved > adsSkipped * 240) {
          totalSecondsSaved = adsSkipped * 45;
        }
        return {
          adsSkipped,
          totalSecondsSaved,
          lastEscapeTime: typeof parsed.lastEscapeTime === 'string' ? parsed.lastEscapeTime : '0.00s',
          lastAdDurationSeconds: Math.max(0, Number(parsed.lastAdDurationSeconds) || 0)
        };
      }
    } catch (e) {}
    return { adsSkipped: 0, totalSecondsSaved: 0, lastEscapeTime: '0.00s', lastAdDurationSeconds: 0 };
  }

  function cacheLegacyStats(stats) {
    try {
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(stats));
    } catch (e) {}
  }

  let isEnabled = true;
  let wasAdActive = false;
  let lastLeapTime = 0;
  let lastPreEntryKey = null;
  let suppressExitRecordUntil = 0;
  const stats = readLegacyStats();
  const liveState = {
    isAdActive: false,
    adStartTimestamp: null,
    detectedDurationSeconds: null,
    remainingSeconds: null,
    wasMutedByBlocker: false
  };

  function applyEnabledState(nextEnabled) {
    isEnabled = nextEnabled !== false;
    if (!isEnabled) {
      const video = document.querySelector('video');
      if (video) {
        if (video.playbackRate === 16.0) {
          video.playbackRate = 1.0;
        }
        if (video.muted && liveState.wasMutedByBlocker) {
          video.muted = false;
        }
      }
      liveState.isAdActive = false;
      liveState.adStartTimestamp = null;
      liveState.detectedDurationSeconds = null;
      liveState.remainingSeconds = null;
      liveState.wasMutedByBlocker = false;
      wasAdActive = false;
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== MSG_SOURCE) {
      return;
    }
    if (event.data.type === 'SYNC_STATE') {
      if (typeof event.data.enabled === 'boolean') {
        applyEnabledState(event.data.enabled);
      }
      if (event.data.stats) {
        stats.adsSkipped = Number(event.data.stats.adsSkipped) || 0;
        stats.totalSecondsSaved = Number(event.data.stats.totalSecondsSaved) || 0;
        stats.lastEscapeTime = event.data.stats.lastEscapeTime || '0.00s';
        stats.lastAdDurationSeconds = Number(event.data.stats.lastAdDurationSeconds) || 0;
        cacheLegacyStats(stats);
      }
    } else if (event.data.type === 'SET_ENABLED') {
      applyEnabledState(event.data.enabled);
    }
  });

  function requestInitialSync() {
    window.postMessage({
      source: MSG_SOURCE,
      type: 'REQUEST_SYNC',
      legacyStats: stats
    }, '*');
  }
  requestInitialSync();
  setTimeout(requestInitialSync, 500);

  function recordAdBreak(deltaSkipped, deltaSeconds, escapeTimeText, breakDurationSeconds) {
    stats.adsSkipped += deltaSkipped;
    if (deltaSeconds > 0) {
      stats.totalSecondsSaved += deltaSeconds;
    }
    if (escapeTimeText) {
      stats.lastEscapeTime = escapeTimeText;
    }
    if (breakDurationSeconds > 0) {
      stats.lastAdDurationSeconds = breakDurationSeconds;
    }
    cacheLegacyStats(stats);

    window.postMessage({
      source: MSG_SOURCE,
      type: 'RECORD_AD',
      deltaSkipped,
      deltaSeconds,
      lastEscapeTime: escapeTimeText || null,
      lastAdDurationSeconds: breakDurationSeconds > 0 ? breakDurationSeconds : null
    }, '*');
  }

  function parseIsoDurationMs(iso) {
    if (!iso || typeof iso !== 'string') return 0;
    const match = iso.match(/PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?/i);
    if (!match) return 0;
    const hours = parseFloat(match[1] || '0');
    const mins = parseFloat(match[2] || '0');
    const secs = parseFloat(match[3] || '0');
    return Math.round((hours * 3600 + mins * 60 + secs) * 1000);
  }

  function getAdPlaybackContext() {
    try {
      const root = document.getElementById('dv-web-player');
      if (!root || !root._reactRootContainer) return null;
      const internalRoot = root._reactRootContainer._internalRoot || root._reactRootContainer;
      let found = null;

      function walk(fiber, depth) {
        if (!fiber || found || depth > 45) return;
        if (fiber.stateNode && fiber.stateNode.context && fiber.stateNode.context.adPlayback) {
          found = fiber.stateNode.context.adPlayback;
          return;
        }
        let child = fiber.child;
        while (child && !found) {
          walk(child, depth + 1);
          child = child.sibling;
        }
      }

      walk(internalRoot.current, 0);
      return found;
    } catch (e) {
      return null;
    }
  }

  // Record ad lengths before clearing the playlist so Prime loads no ad periods.
  function installMidrollBlocker(adContext) {
    const abm = adContext?.player?.player?.seekInterceptorManager?.getAdAwareSeekInterceptor()?.adBreakManager;
    if (!abm) return null;

    const proto = Object.getPrototypeOf(abm);
    if (proto && typeof proto.insertIntoMediaRepresentation === 'function' && !proto.__primeAdBlockerPatched) {
      proto.__primeAdBlockerPatched = true;
      const origInsert = proto.insertIntoMediaRepresentation;

      proto.insertIntoMediaRepresentation = function (regolithResponse, xpIndex, breakNum) {
        try {
          if (isEnabled && regolithResponse && Array.isArray(regolithResponse.playlist) && regolithResponse.playlist.length > 0) {
            if (!this.__pvBlockedMidrolls) {
              this.__pvBlockedMidrolls = new Set();
            }
            const key = `${xpIndex}:${breakNum}`;
            if (!this.__pvBlockedMidrolls.has(key)) {
              this.__pvBlockedMidrolls.add(key);
              let totalMs = 0;
              for (const item of regolithResponse.playlist) {
                totalMs += parseIsoDurationMs(item?.description?.duration);
              }
              const realSeconds = Math.round(totalMs / 1000);
              recordAdBreak(1, realSeconds, '0.00s', realSeconds);
            }
            regolithResponse.playlist = [];
          }
        } catch (err) {}
        return origInsert.apply(this, arguments);
      };
    }

    return abm;
  }

  function unlockTimelineBreaks(adContext) {
    if (adContext?.midrollPositions?.positions) {
      for (const key of Object.keys(adContext.midrollPositions.positions)) {
        if (!adContext.midrollPositions.positions[key]) {
          adContext.midrollPositions.setWatched(Number(key));
        }
      }
    }

    const pe = adContext?.player?.player?.playlistEngine;
    const adInt = pe?.seekInterceptors?.find(s => s && s.adBreakInfos && s.viewedAdBreaks);
    if (adInt) {
      for (const info of adInt.adBreakInfos) {
        if (info?.breakId && !adInt.viewedAdBreaks[info.breakId]) {
          adInt.viewedAdBreaks[info.breakId] = true;
          if (typeof adInt.markAdBreakItemsAsWatched === 'function') {
            try { adInt.markAdBreakItemsAsWatched(info.breakId); } catch (e) {}
          }
        }
      }
    }

    const abm = installMidrollBlocker(adContext);
    if (abm && pe && typeof pe.getCurrentItemIndex === 'function' && abm.adBreakWatchTracker) {
      const curIdx = pe.getCurrentItemIndex();
      const items = pe.getItems ? pe.getItems() : [];
      if (curIdx != null) {
        let splicedMs = 0;
        let breaksToRemove = 0;
        for (const breakId of Object.keys(abm.adBreakWatchTracker)) {
          const tracker = abm.adBreakWatchTracker[breakId];
          const firstIdx = items.findIndex(it => it.breakId === breakId);
          if (tracker && !tracker.isRemoved && !tracker.hasViewed && firstIdx > curIdx) {
            tracker.hasViewed = true;
            breaksToRemove++;
            for (const it of items) {
              if (it.breakId === breakId && it.end != null && it.start != null) {
                splicedMs += (it.end - it.start);
              }
            }
          }
        }
        if (breaksToRemove > 0 && typeof abm.removeAdBreaksAheadOfPlayhead === 'function') {
          try {
            abm.removeAdBreaksAheadOfPlayhead(curIdx);
            const savedSecs = Math.round(splicedMs / 1000);
            recordAdBreak(breaksToRemove, savedSecs, '0.00s', savedSecs);
          } catch (e) {}
        }
      }
    }
  }

  // Jump past active ad clips via internalSeek so seek interceptors don't snap back.
  function leapPastActiveAd(adContext) {
    if (!adContext) return false;
    try {
      unlockTimelineBreaks(adContext);

      const pe = adContext.player?.player?.playlistEngine;
      if (pe && typeof pe.getItems === 'function' && typeof pe.getCurrentItemIndex === 'function') {
        const items = pe.getItems();
        const curIdx = pe.getCurrentItemIndex();
        if (curIdx != null && items[curIdx]) {
          // Already switched off the ad item; let the player finish buffering.
          if (items[curIdx].type !== 'Ad') {
            return true;
          }
          let targetIdx = curIdx + 1;
          let skippedMs = (items[curIdx].end != null && items[curIdx].start != null)
            ? (items[curIdx].end - items[curIdx].start)
            : 0;

          while (targetIdx < items.length && items[targetIdx]?.type === 'Ad') {
            if (items[targetIdx].end != null && items[targetIdx].start != null) {
              skippedMs += (items[targetIdx].end - items[targetIdx].start);
            }
            targetIdx++;
          }

          if (skippedMs > 0 && !liveState.detectedDurationSeconds) {
            liveState.detectedDurationSeconds = Math.round(skippedMs / 1000);
          }

          const targetItem = items[targetIdx];
          if (targetItem && typeof targetItem.start === 'number' && typeof pe.internalSeek === 'function') {
            adContext.hasBeenSkipped = true;
            pe.internalSeek(targetItem.start, targetIdx, true);
            return true;
          }
        }
      }
    } catch (e) {}
    return false;
  }

  function getPlaylistAdBreakSeconds(adContext) {
    try {
      const pe = adContext?.player?.player?.playlistEngine;
      if (!pe || typeof pe.getItems !== 'function' || typeof pe.getCurrentItemIndex !== 'function') {
        return null;
      }
      const items = pe.getItems();
      const curIdx = pe.getCurrentItemIndex();
      if (curIdx == null || items[curIdx]?.type !== 'Ad') return null;

      let totalMs = 0;
      let startIdx = curIdx;
      while (startIdx > 0 && items[startIdx - 1]?.type === 'Ad') {
        startIdx--;
      }
      for (let i = startIdx; i < items.length && items[i]?.type === 'Ad'; i++) {
        if (items[i].end != null && items[i].start != null) {
          totalMs += Math.max(0, items[i].end - items[i].start);
        }
      }
      return totalMs > 0 ? Math.round(totalMs / 1000) : null;
    } catch (e) {
      return null;
    }
  }

  function readActiveAdTimer(adContext) {
    let durationSeconds = null;
    let remainingSeconds = null;

    if (adContext) {
      const totalMs = adContext.currentAdBreakInfo?.durationMs
        || adContext.currentAdPeriod?.durationMs
        || adContext.currentAdClipInfo?.endPositionMs;

      if (totalMs && totalMs > 0) {
        durationSeconds = Math.round(totalMs / 1000);
        const clip = adContext.currentAdClipInfo;
        if (clip?.positionMs != null && clip?.endPositionMs != null) {
          remainingSeconds = Math.max(0, Math.round((clip.endPositionMs - clip.positionMs) / 1000));
        } else {
          remainingSeconds = durationSeconds;
        }
      }
    }

    if (durationSeconds == null) {
      const peDuration = getPlaylistAdBreakSeconds(adContext);
      if (peDuration && peDuration > 0) {
        durationSeconds = peDuration;
        if (remainingSeconds == null) {
          remainingSeconds = peDuration;
        }
      }
    }

    // Ignore values over 10 min so episode runtime isn't read as an ad.
    if (remainingSeconds == null) {
      const container = document.querySelector('.atvwebplayersdk-player-container');
      const text = container?.innerText || '';
      const match = text.match(/\bAd\b[\s\S]{0,20}?(\d+):(\d{2})\b/i);
      if (match) {
        const secs = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
        if (secs > 0 && secs <= 600) {
          remainingSeconds = secs;
          if (durationSeconds == null) {
            durationSeconds = secs;
          }
        }
      }
    }

    return { durationSeconds, remainingSeconds };
  }

  function isAdCurrentlyPlaying(adContext, video) {
    if (!video || video.ended) return false;
    if (adContext?.currentAdPeriod != null) return true;
    if (typeof adContext?.isAdTimerShowing === 'function' && adContext.isAdTimerShowing()) return true;

    const pe = adContext?.player?.player?.playlistEngine;
    const items = pe?.getItems ? pe.getItems() : null;
    const curIdx = pe?.getCurrentItemIndex ? pe.getCurrentItemIndex() : null;
    if (items && curIdx != null && items[curIdx]?.type === 'Ad') {
      return true;
    }

    return false;
  }

  window.__primeAdBlocker = {
    setEnabled(nextEnabled) {
      applyEnabledState(nextEnabled);
    },
    getLiveState() {
      const video = document.querySelector('video');
      return {
        enabled: isEnabled,
        stats: { ...stats },
        state: {
          isAdActive: liveState.isAdActive,
          detectedDurationSeconds: liveState.detectedDurationSeconds,
          remainingSeconds: liveState.remainingSeconds
        },
        video: video ? {
          paused: video.paused,
          playbackRate: video.playbackRate,
          muted: video.muted
        } : null
      };
    }
  };

  window.__primeAdBlockerTimer = setInterval(() => {
    try {
      if (!isEnabled) return;

      const video = document.querySelector('video');
      const adContext = getAdPlaybackContext();

      if (adContext) {
        unlockTimelineBreaks(adContext);

        const pe = adContext.player?.player?.playlistEngine;
        if (pe && typeof pe.getItems === 'function' && typeof pe.getCurrentItemIndex === 'function') {
          const items = pe.getItems();
          const curIdx = pe.getCurrentItemIndex();
          const curItem = curIdx != null ? items[curIdx] : null;
          const curPos = pe.getCurrentPosition ? pe.getCurrentPosition() : null;

          if (curItem && curItem.type === 'Main' && curItem.end != null && curPos != null && items[curIdx + 1]?.type === 'Ad') {
            if (curPos >= curItem.end - 250 && (performance.now() - lastLeapTime > 500)) {
              let targetIdx = curIdx + 1;
              let skippedMs = 0;
              while (targetIdx < items.length && items[targetIdx]?.type === 'Ad') {
                if (items[targetIdx].end != null && items[targetIdx].start != null) {
                  skippedMs += (items[targetIdx].end - items[targetIdx].start);
                }
                targetIdx++;
              }
              const targetItem = items[targetIdx];
              const leapKey = `${curItem.id || curIdx}:${targetIdx}:${items.length}`;
              if (targetItem && typeof targetItem.start === 'number' && typeof pe.internalSeek === 'function' && leapKey !== lastPreEntryKey) {
                lastPreEntryKey = leapKey;
                lastLeapTime = performance.now();
                suppressExitRecordUntil = performance.now() + 2500;
                const savedSecs = Math.round(skippedMs / 1000);
                recordAdBreak(1, savedSecs, '0.00s', savedSecs);
                pe.internalSeek(targetItem.start, targetIdx, true);
              }
            }
          }
        }
      }

      const adActive = isAdCurrentlyPlaying(adContext, video);

      if (adActive) {
        const timer = readActiveAdTimer(adContext);
        if (timer.durationSeconds != null) {
          liveState.detectedDurationSeconds = timer.durationSeconds;
        }
        liveState.remainingSeconds = timer.remainingSeconds;

        if (!wasAdActive) {
          liveState.isAdActive = true;
          liveState.adStartTimestamp = performance.now();
          lastLeapTime = performance.now();
          leapPastActiveAd(adContext);
        } else if (performance.now() - lastLeapTime > 450) {
          lastLeapTime = performance.now();
          leapPastActiveAd(adContext);
        }

        if (video) {
          if (!video.muted) {
            video.muted = true;
            liveState.wasMutedByBlocker = true;
          }
          if (video.playbackRate !== 16.0) {
            try { video.playbackRate = 16.0; } catch (e) {}
          }
        }
      } else {
        if (wasAdActive) {
          liveState.isAdActive = false;

          if (video && performance.now() > suppressExitRecordUntil) {
            const elapsed = liveState.adStartTimestamp
              ? `${((performance.now() - liveState.adStartTimestamp) / 1000).toFixed(2)}s`
              : stats.lastEscapeTime;
            const dur = liveState.detectedDurationSeconds || 0;
            recordAdBreak(1, dur, elapsed, dur);
          }

          liveState.detectedDurationSeconds = null;
          liveState.remainingSeconds = null;
          liveState.adStartTimestamp = null;

          if (video && video.playbackRate !== 1.0) {
            video.playbackRate = 1.0;
          }
          if (video && video.muted && liveState.wasMutedByBlocker) {
            video.muted = false;
            liveState.wasMutedByBlocker = false;
          }
        } else if (liveState.wasMutedByBlocker && video) {
          if (video.playbackRate !== 1.0) video.playbackRate = 1.0;
          if (video.muted) video.muted = false;
          liveState.wasMutedByBlocker = false;
        }
      }

      wasAdActive = adActive;
    } catch (e) {}
  }, 50);
})();
