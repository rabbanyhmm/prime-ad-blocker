<p align="center">
  <img src="icons/icon128.png" alt="Prime Ad Blocker" width="72" height="72" />
</p>

<h1 align="center">Prime Ad Blocker</h1>

<p align="center">
  Chrome extension that blocks and skips ads on <a href="https://www.primevideo.com/">Amazon Prime Video</a> and Amazon MX Player.
</p>

<p align="center">
  <a href="https://github.com/rabbanyhmm/prime-ad-blocker/releases/latest">
    <img src="https://img.shields.io/github/v/release/rabbanyhmm/prime-ad-blocker?style=flat-square&label=Release" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Manifest-V3-2563eb?style=flat-square" alt="Manifest V3" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-16a34a?style=flat-square" alt="MIT License" />
  </a>
</p>

---

## What it does

- Stops midroll ads from loading before they reach the player
- Skips pre-roll ads on playback start, with a muted 16x fallback while buffering
- Tracks ads skipped, watch time saved, and ad duration in a simple popup
- Live red skip counter on the toolbar icon and a quick on/off toggle
- Checks [GitHub Releases](https://github.com/rabbanyhmm/prime-ad-blocker/releases/latest) for newer versions

## Install

1. Download **`prime-ad-blocker-v2.5.1.zip`** from the [Latest Release](https://github.com/rabbanyhmm/prime-ad-blocker/releases/latest) and unzip it, or clone the repo:
   ```bash
   git clone https://github.com/rabbanyhmm/prime-ad-blocker.git
   ```
2. Open `chrome://extensions/` in Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and pick the extracted folder.
4. Open [primevideo.com](https://www.primevideo.com/) and play a video.

> [!TIP]
> Pin the extension to Chrome's toolbar to see the skip count badge and reach the toggle quickly.

## Permissions

| Permission | Why it's needed |
| --- | --- |
| `storage` | Save skip counts, time saved, and on/off state |
| `scripting`, `activeTab` | Read player status for the popup and apply toggle changes live |
| `alarms` | Check GitHub releases periodically |
| `https://www.primevideo.com/*` | Run on Prime Video pages |
| `https://api.github.com/*` | Check latest release version on GitHub |

## Issues

If an ad slips through or something breaks, open an issue on [GitHub Issues](https://github.com/rabbanyhmm/prime-ad-blocker/issues/new).

> [!NOTE]
> Ad-supported Amazon MX Player titles on Prime Video appear to be limited to India. This project is maintained independently for Prime Video's web player.

## License

[MIT License](LICENSE)
