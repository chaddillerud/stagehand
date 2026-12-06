import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

// A YouTube video that Practice Mode can drive like its <audio> element: play(), pause(), currentTime, muted.
// Uses YouTube's official IFrame Player API (online only; nothing is downloaded).

let apiPromise = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT); };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => { apiPromise = null; reject(new Error("YouTube player could not load")); };
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

// YouTube error codes: 101/150/153 = the owner does not allow playback outside youtube.com; 100 = removed/private.
export function blockedMessage(code) {
  if (code === 100) return "This YouTube video was removed or is private. Use another link.";
  if ([101, 150, 153].includes(code)) return "The owner of this YouTube video blocks playing it outside youtube.com (common for label \"Official\" uploads). Use a different upload of the song, such as a lyric video, live version or fan upload.";
  return "YouTube could not play this video here. Try another link.";
}

// Songs store YouTube links in one form: https://www.youtube.com/watch?v=<id> (the server normalizes them).
export function youtubeIdFromUrl(url) {
  const found = /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/.exec(url || "");
  return found ? found[1] : "";
}

const YouTubeTrack = forwardRef(function YouTubeTrack({ videoId, muted, onEnded, onError, title, className }, ref) {
  const host = useRef(null), player = useRef(null), ready = useRef(false), wantPlay = useRef(false), seekTo = useRef(null);
  const handlers = useRef({ onEnded, onError });
  handlers.current = { onEnded, onError };

  useEffect(() => {
    let cancelled = false;
    ready.current = false;
    loadApi().then((YT) => {
      if (cancelled || !host.current) return;
      const mount = document.createElement("div");
      host.current.replaceChildren(mount);
      player.current = new YT.Player(mount, {
        host: "https://www.youtube-nocookie.com",
        videoId,
        width: "100%",
        height: "100%",
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: (e) => {
            ready.current = true;
            e.target.getIframe().setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            if (muted) e.target.mute();
            if (seekTo.current !== null) { e.target.seekTo(seekTo.current, true); seekTo.current = null; }
            if (wantPlay.current) e.target.playVideo();
          },
          onStateChange: (e) => { if (e.data === YT.PlayerState.ENDED) handlers.current.onEnded?.(); },
          onError: (e) => handlers.current.onError?.(blockedMessage(e.data)),
        },
      });
    }).catch(() => handlers.current.onError?.("The YouTube player could not load. Check the internet connection."));
    return () => {
      cancelled = true;
      try { player.current?.destroy(); } catch { /* already gone */ }
      player.current = null;
      ready.current = false;
    };
    // muted is applied by its own effect; recreating the player on mute would restart the song.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  useEffect(() => {
    if (!ready.current || !player.current) return;
    if (muted) player.current.mute(); else player.current.unMute();
  }, [muted]);

  useImperativeHandle(ref, () => ({
    play() {
      wantPlay.current = true;
      if (ready.current) player.current.playVideo();
      return Promise.resolve();
    },
    pause() {
      wantPlay.current = false;
      if (ready.current) player.current.pauseVideo();
    },
    get currentTime() { return ready.current ? player.current.getCurrentTime() : 0; },
    set currentTime(seconds) {
      if (ready.current) player.current.seekTo(seconds, true); else seekTo.current = seconds;
    },
    get paused() { return !wantPlay.current; },
    get muted() { return !!muted; },
  }), [muted]);

  // Visible on purpose: some phones only start YouTube from a tap on the video itself.
  return <div ref={host} title={title} className={className || "w-48 sm:w-64 aspect-video bg-black rounded overflow-hidden shrink-0"} />;
});

export default YouTubeTrack;
