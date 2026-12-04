# Raspberry Pi stage display (wedge monitor): setup and acceptance

Target: floor wedge with a 21.5" LCD, Raspberry Pi, Chromium in kiosk mode, Bluetooth page-turner pedal.
First live use: The Drunk Uncles, 2027-01-01. **Nothing below has been verified on the hardware yet.**
Commands are for Raspberry Pi OS (Bookworm). Check them against the installed OS version.

## 1. Before the show (while connected)

1. Open `https://stagehand-dillerud.fly.dev/` in Chromium on the Pi, sign in, and reload once so the offline app installs.
2. **Settings** → set the stage lyric size; pair the pedal (OS Bluetooth settings) and press **Test input** for every pedal.
3. **Shows → Show preparation**: prepare every set offline (or from each setlist: *Prepare offline*), then **Check local cache** until it passes.
4. Disable Wi-Fi, open **Perform** → each saved set, page through every song, then tick *Open every prepared set with Wi-Fi disabled*.
5. Confirm the readiness summary shows **Device verified** and **Offline content** as ready.

## 2. Kiosk launch

Start Chromium on boot directly into Perform (works with no network):

```
chromium-browser --kiosk --noerrdialogs --disable-session-crashed-bubble --no-first-run \
  --check-for-update-interval=31536000 https://stagehand-dillerud.fly.dev/offline
```

On Bookworm with the labwc compositor, put that line in `~/.config/labwc/autostart` with a trailing `&`. On wayfire, use the `[autostart]` section of `~/.config/wayfire.ini`.

Screen blanking: `sudo raspi-config` → Display Options → Screen Blanking → **No**. Stagehand also requests a screen wake lock while a set is open, but the OS setting is the backstop.

## 3. Known risk: login prompt after reboot (decision needed)

The site is behind HTTP basic auth. Chromium does not keep basic-auth credentials across restarts. If the Pi reboots **with** a network, navigating to `/offline` reaches the server, gets 401, and shows a login dialog that needs a keyboard. With **no** network, the service worker serves the offline app without a prompt.

Mitigations (choose before the show):
- Keep a small keyboard at the wedge for the first launch after a reboot, or
- On show day keep the Pi off Wi-Fi so it always starts offline, or
- A longer-term change to how the stage device authenticates (security decision, not made here).

## 4. Behaviour to expect

- The current song survives refresh, browser restart and device restart (for 8 hours). The offline player resumes only at the exact position in the same saved copy.
- In the online teleprompter, a dropped connection shows a banner with **Switch to saved copy**. Loaded lyrics and charts keep working; PDF pages may not.
- App updates never interrupt an open performance; a new version activates after all Stagehand tabs close.

## 5. Physical acceptance checklist

- [ ] Readable from playing position: lyric size, contrast, viewing angle and glare under stage lights
- [ ] Fullscreen kiosk with no browser UI, error dialogs or restore bubbles after an unclean power-off
- [ ] Pedal: next/previous/scroll each once per press; still works after a Bluetooth reconnect and after the screen sleeps and wakes
- [ ] Wi-Fi off: every set and song opens; PDFs that were prepared show
- [ ] Power-cut mid-set: Pi reboots into Perform and resumes the same song
- [ ] Screen never blanks during a 90-minute set
- [ ] Auto-scroll speed predictable at the chosen font size
- [ ] Login prompt behaviour after reboot (section 3) handled
