import {toggleFullscreen} from '../fullscreen.mjs';
import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import {rememberWork} from "../home.mjs";
import axios from "axios";
import { toast } from "sonner";
import {prepareOfflineSet} from "../offlineScores.mjs";
import {readSnapshot} from "../offlineStore.mjs";
import {shellReady,performanceSnapshotSource} from "../offlineShell.mjs";
import {readPosition,writePosition,restoreOnlineIndex,restoreMessage} from "../performanceSession.mjs";
import ConnectionBadge from "../components/ConnectionBadge";
import {useBandFocus} from "../components/BandFocus";
import ChordChart from "../components/ChordChart";
import SongStructure from "../components/SongStructure";
import {songTiming,timePoints,yAt,tAt} from "../lineTiming.mjs";
import TabView from "../components/TabView";
import ScoreView from "../components/ScoreView";
import {DISPLAY_OPTIONS,resolveDisplay,displayName} from "../performanceDisplay.mjs";
import usePedalControls from "../components/usePedalControls";
import PedalSettings from "../components/PedalSettings";
import {isScroll,scrollElement} from "../pedals.mjs";
import {scrollFrameSeconds,songScrollSpeed,scrollSeconds,expectedSeconds,learnFromPlay} from "../scrollTiming.mjs";
import buildInfo from "../buildInfo.json";
import { normalizeKey, compatibleKeys, chartOptions } from "../chords.mjs";
import YouTubeTrack, {youtubeIdFromUrl} from "../components/YouTubeTrack";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Square,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Settings,
  X,
  Monitor,
  Smartphone,
  Music,
  Volume2,
  VolumeX,
  Edit3,
  Save,
  XCircle
} from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

// Only non-sensitive display preferences are saved across browser sessions.
function readPreference(key, fallback, allowed) {
  try {
    const value = localStorage.getItem(`stagehand.display.${key}`);
    return allowed.includes(value) ? value : fallback;
  } catch { return fallback; }
}

export default function Teleprompter() {
  const focus=useBandFocus();
  const { setlistId } = useParams();
  const [setlist, setSetlist] = useState(null);
  const [songs, setSongs] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [totalTime, setTotalTime] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [displayMode, setDisplayMode] = useState(() => readPreference('displayMode', 'default', ['default', 'high-contrast', 'stage-red', 'daylight'])); // default, high-contrast, stage-red, daylight
  const [orientation, setOrientation] = useState(() => readPreference('orientation', 'landscape', ['landscape', 'portrait'])); // landscape, portrait
  const [autoScrollEnabled, setAutoScrollEnabled] = useState(true); // Default ON
  const [scrollSpeed, setScrollSpeed] = useState(1.0); // 1.0 = 100% baseline
  const [fontSize, setFontSize] = useState(() => readPreference('fontSize', 'large', ['small', 'medium', 'large', 'xlarge'])); // small, medium, large, xlarge
  const [showSettings, setShowSettings] = useState(false);
  const [displayOverride,setDisplayOverride]=useState("song");
  const [preparingOffline,setPreparingOffline]=useState(false);
  const [chartNotation, setChartNotation] = useState('chords');
  const [chordScale, setChordScale] = useState(0.8);
  const [showStructure, setShowStructure] = useState(() => localStorage.getItem('stagehand.structureBox') !== 'off');
  const [stageView,setStageView]=useState(false);
  const [stageLocked,setStageLocked]=useState(false);
  const [manualMode,setManualMode]=useState(false);
  const [jumpOpen,setJumpOpen]=useState(false);
  const [stageMargin,setStageMargin]=useState(()=>Number(readPreference('stageMargin','24',['12','24','48','72'])));
  const [practiceMode, setPracticeMode] = useState(false); // Practice mode with audio playback
  const [audioMuted, setAudioMuted] = useState(false);
  // Songs whose recording file is missing (reported by the server, or failed to load): Practice Mode uses the YouTube link.
  const [missingAudio, setMissingAudio] = useState({});
  const trackOf = (song) => song?.audio_file && !missingAudio[song.id] ? 'file' : youtubeIdFromUrl(song?.source_url) ? 'link' : '';
  const [clickTrackEnabled, setClickTrackEnabled] = useState(false); // Click track / metronome
  const [clickSoundMuted, setClickSoundMuted] = useState(false); // Mute sound but keep visual pulse
  const [clickSound, setClickSound] = useState('click'); // Sound type: click, woodblock, cowbell, tambo
  const [countIn, setCountIn] = useState('none'); // none, 4, 8 beats
  const [isCountingIn, setIsCountingIn] = useState(false);
  const [countInBeats, setCountInBeats] = useState(0);
  const [countInTotal, setCountInTotal] = useState(4);
  // The song clock for lyrics timed to a recording (seconds into the song); kept across scroll-loop restarts.
  const timedClockRef = useRef({songId: null, seconds: 0});
  const [scrollPaused, setScrollPaused] = useState(false); // For [Solo:8] style pauses
  const [editMode, setEditMode] = useState(false); // Edit lyrics on the fly
  const [editingLyrics, setEditingLyrics] = useState(""); // Temp lyrics while editing
  const [savingLyrics, setSavingLyrics] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadedSetlistId, setLoadedSetlistId] = useState(null);
  const countInTimerRef = useRef(null);
  const timerRef = useRef(null);
  const controlsTimeoutRef = useRef(null);
  const clockRef = useRef(null);
  const lyricsRef = useRef(null);
  const touchStartX = useRef(null);
  const touchStartY = useRef(null);
  const autoScrollIntervalRef = useRef(null);
  const audioRef = useRef(null);
  const audioContextRef = useRef(null);
  const clickIntervalRef = useRef(null);
  const clickActionRef = useRef(null);
  const pauseTimeoutRef = useRef(null);
  const lastPauseMarkerRef = useRef(null); // Track which marker we last paused at
  // What the current song's play looks like so far, to learn its scroll speed and real length when Next is pressed.
  const playTraceRef = useRef({songId: null, playing: 0, scrolling: 0, paused: 0, pauseTotal: 0});
  const speedSaveRef = useRef(null);
  const freshTrace = (songId) => { playTraceRef.current = {songId: songId || null, playing: 0, scrolling: 0, paused: 0, pauseTotal: 0}; };

  useEffect(() => {
    const loadSetList = async (signal) => {
    setLoadError('');
    setLoadedSetlistId(null);
    setSetlist(null);
    setSongs([]);
    setIsPlaying(false);
    setElapsedTime(0);
    clearInterval(countInTimerRef.current);
    countInTimerRef.current = null;
    setIsCountingIn(false);
    setCountInBeats(0);
    try {
      const { data } = await axios.get(`${API}/setlists/${setlistId}/performance`, { signal, timeout: 15000 });
      if (signal?.aborted) return;
      const orderedSongs = data.songs;
      setMissingAudio(Object.fromEntries((data.missing_audio || []).map(id => [id, true])));
      // Survives refresh and browser/device restart; the musician is told about any non-obvious resume.
      const restored = restoreOnlineIndex(orderedSongs, readPosition(`stagehand.session.${setlistId}`));
      setCurrentIndex(restored.index);
      const notice = restoreMessage(restored.how, restored.index, orderedSongs[restored.index]);
      if (notice) toast[notice.level](notice.text);
      setSetlist(data.setlist);
      rememberWork("setlist",data.setlist.id);
      setSongs(orderedSongs);
      setLoadedSetlistId(setlistId);
      if (data.missing_song_ids?.length) toast.warning('Some songs in this setlist are missing.');
    } catch (error) {
      if (signal?.aborted || axios.isCancel(error)) return;
      setLoadError('Could not load the setlist. Check your connection and retry.');
      console.error('Error loading set list:', error);
    }
  };
    const controller = new AbortController();
    loadSetList(controller.signal);
    return () => controller.abort();
  }, [setlistId]);

  useEffect(() => {
    try {
      localStorage.setItem('stagehand.display.displayMode', displayMode);
      localStorage.setItem('stagehand.display.orientation', orientation);
      localStorage.setItem('stagehand.display.fontSize', fontSize);
    } catch { /* storage may be unavailable */ }
  }, [displayMode, orientation, fontSize]);

  useEffect(() => {
    if (loadedSetlistId !== setlistId || !songs[currentIndex]) return;
    writePosition(`stagehand.session.${setlistId}`, {songId: songs[currentIndex].id, index: currentIndex});
  }, [setlistId, loadedSetlistId, currentIndex, songs]);

  // A tapped or clicked button keeps keyboard focus, so a pedal that sends Space would press it again
  // (e.g. Next twice) instead of play/pause. Drop focus after pointer clicks; keyboard activation (detail 0) keeps it.
  useEffect(() => {
    const blurAfterClick = (e) => { if (e.detail > 0) e.target?.closest?.('button')?.blur(); };
    document.addEventListener('click', blurAfterClick, true);
    return () => document.removeEventListener('click', blurAfterClick, true);
  }, []);

  // A new song on screen starts a new play (song changes and the set arriving from the server).
  useEffect(() => {
    const id = songs[currentIndex]?.id || null;
    if (playTraceRef.current.songId !== id) freshTrace(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- freshTrace only writes a ref
  }, [currentIndex, songs]);

  useEffect(() => () => {
    clearInterval(countInTimerRef.current);
    clearTimeout(speedSaveRef.current);
    clearTimeout(controlsTimeoutRef.current);
    clearTimeout(pauseTimeoutRef.current);
  }, []);

  useEffect(() => {

    // Start clock
    clockRef.current = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => { if (clockRef.current) clearInterval(clockRef.current); };
  }, []);

  // Keep the display awake while the teleprompter is open, where supported.
  useEffect(() => {
    let disposed = false;
    let lock = null;
    let pending = false;
    const acquire = async () => {
      if (disposed || pending || !navigator.wakeLock || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      pending = true;
      try {
        const nextLock = await navigator.wakeLock.request("screen");
        if (disposed) await nextLock.release();
        else lock = nextLock;
      } catch (error) {
        console.debug("Screen wake lock unavailable", error);
      } finally {
        pending = false;
      }
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", acquire);
      if (lock && !lock.released) lock.release().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (isPlaying) {
      const started = performance.now();
      let reported = 0, last = started;
      timerRef.current = setInterval(() => {
        const now = performance.now();
        playTraceRef.current.playing += Math.min(1, (now - last) / 1000);
        last = now;
        const elapsed = Math.floor((now - started) / 1000);
        const delta = elapsed - reported;
        reported = elapsed;
        if (delta > 0) setElapsedTime(prev => prev + delta);
      }, 250);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [isPlaying]);

  // Auto-scroll effect - Uses requestAnimationFrame with time-based accumulator
  // Supports [Solo:8] style pause markers (bars) in lyrics
  useEffect(() => {
    // Clear any existing animation
    if (autoScrollIntervalRef.current) {
      cancelAnimationFrame(autoScrollIntervalRef.current);
      autoScrollIntervalRef.current = null;
    }

    // Early exit conditions
    if (manualMode || !autoScrollEnabled || !isPlaying || !lyricsRef.current || songs.length === 0 || scrollPaused) {
      return;
    }

    const currentSong = songs[currentIndex];
    if (!currentSong || resolveDisplay(currentSong,displayOverride)==="pdf") {
      return;
    }

    // Parse duration (MM:SS format) - returns seconds
    const parseDuration = (durationStr) => {
      if (!durationStr) return 0;
      const parts = durationStr.split(':');
      if (parts.length === 2) {
        return parseInt(parts[0]) * 60 + parseInt(parts[1]);
      }
      return 0;
    };

    // Get BPM for bar calculations
    const bpm = currentSong.tempo ? parseInt(currentSong.tempo) : 0;

    // Convert bars to seconds: bars × 4 beats × (60 / BPM)
    const barsToSeconds = (bars) => {
      if (bpm <= 0) return 0;
      return bars * 4 * (60 / bpm);
    };

    // Parse pause markers from lyrics - returns array of {text, bars, seconds, lineIndex}
    const parsePauseMarkers = (lyrics) => {
      if (!lyrics) return [];
      const markers = [];
      const lines = lyrics.split('\n');
      const markerRegex = /\[([^\]:]+):(\d+)\]/gi;

      lines.forEach((line, lineIndex) => {
        let match;
        while ((match = markerRegex.exec(line)) !== null) {
          const bars = parseInt(match[2]);
          const seconds = barsToSeconds(bars);
          if (seconds > 0) {
            markers.push({
              text: match[0],
              label: match[1],
              bars,
              seconds,
              lineIndex
            });
          }
        }
      });
      return markers;
    };

    void parseDuration; // kept for reference; lengths now come from scrollTiming (shared with the offline player)

    // Calculate scroll parameters
    const container = lyricsRef.current;
    const totalScrollHeight = container.scrollHeight - container.clientHeight;

    if (totalScrollHeight <= 0) {
      return; // Nothing to scroll
    }

    // Parse pause markers
    const usingChart = resolveDisplay(currentSong,displayOverride)!=="lyrics";
    // Chart scrolling is duration-based; lyric-specific timed markers are not applied.
    const pauseMarkers = usingChart ? [] : parsePauseMarkers(currentSong.lyrics);

    // Lyrics timed to the song's recording: the line being sung stays near the top third, on the song's own clock
    // (the practice track's position while it plays). Scrolling by hand or pedal moves the clock to match.
    const timing = usingChart ? null : songTiming(currentSong);
    if (timing) {
      const box = container.getBoundingClientRect();
      const tops = [];
      container.querySelectorAll('[data-lyric-line]').forEach(node => { tops[Number(node.dataset.lyricLine)] = node.getBoundingClientRect().top - box.top + container.scrollTop; });
      const points = timePoints(tops, timing.times);
      if (points.length >= 2) {
        const clock = timedClockRef.current;
        if (clock.songId !== currentSong.id) { clock.songId = currentSong.id; clock.seconds = 0; }
        const focus = container.clientHeight * 0.35;
        let last = performance.now(), placed = container.scrollTop;
        const timedStep = (now) => {
          const el = lyricsRef.current;
          if (el) {
            const dt = scrollFrameSeconds(last, now, document.visibilityState);
            last = now;
            const audio = practiceMode && audioRef.current && !audioRef.current.paused ? audioRef.current : null;
            if (audio) clock.seconds = audio.currentTime;
            else if (Math.abs(el.scrollTop - placed) > 24) clock.seconds = tAt(points, el.scrollTop + focus);
            else clock.seconds += dt;
            if (playTraceRef.current.songId === currentSong.id) playTraceRef.current.scrolling += dt;
            const y = yAt(points, clock.seconds);
            const target = y === null ? 0 : Math.max(0, Math.min(el.scrollHeight - el.clientHeight, y - focus));
            el.scrollTop += (target - el.scrollTop) * Math.min(1, dt * 5);
            placed = el.scrollTop;
          }
          autoScrollIntervalRef.current = requestAnimationFrame(timedStep);
        };
        autoScrollIntervalRef.current = requestAnimationFrame(timedStep);
        return () => {
          if (autoScrollIntervalRef.current) {
            cancelAnimationFrame(autoScrollIntervalRef.current);
            autoScrollIntervalRef.current = null;
          }
        };
      }
    }

    // Calculate approximate scroll position for each marker based on line position
    const lyricsLines = (currentSong.lyrics || '').split('\n').length;
    const pixelsPerLine = totalScrollHeight / Math.max(lyricsLines, 1);

    const markerPositions = pauseMarkers.map(marker => ({
      ...marker,
      scrollPosition: marker.lineIndex * pixelsPerLine
    }));

    // The lyrics take the song's length minus its [Solo:n] pauses (the scroll stands still during those),
    // so the page ends with the song instead of late by the total pause time.
    const pauseTotal = pauseMarkers.reduce((sum, m) => sum + m.seconds, 0);
    if (playTraceRef.current.songId === currentSong.id) playTraceRef.current.pauseTotal = pauseTotal;
    const effectiveDuration = scrollSeconds(currentSong, pauseTotal);
    const basePixelsPerSecond = totalScrollHeight / effectiveDuration;
    const pixelsPerSecond = basePixelsPerSecond * scrollSpeed;


    // Use requestAnimationFrame with time-based scrolling for accuracy
    let lastTime = performance.now();
    let accumulatedScroll = 0;

    const scrollStep = (currentTime) => {
      const el = lyricsRef.current;
      if (!el) {
        autoScrollIntervalRef.current = requestAnimationFrame(scrollStep);
        return;
      }

      const deltaTime = scrollFrameSeconds(lastTime, currentTime, document.visibilityState);
      lastTime = currentTime;
      if (deltaTime === 0) {
        accumulatedScroll = 0;
        autoScrollIntervalRef.current = requestAnimationFrame(scrollStep);
        return;
      }

      // Check if we've hit a pause marker
      const currentScroll = el.scrollTop;
      for (const marker of markerPositions) {
        // Check if we're within 5px of the marker and haven't already paused at it
        if (Math.abs(currentScroll - marker.scrollPosition) < 5 &&
            lastPauseMarkerRef.current !== `${currentIndex}-${marker.lineIndex}`) {

          if (playTraceRef.current.songId === currentSong.id) playTraceRef.current.paused += marker.seconds;
          lastPauseMarkerRef.current = `${currentIndex}-${marker.lineIndex}`;
          setScrollPaused(true);

          // Resume after calculated seconds
          pauseTimeoutRef.current = setTimeout(() => {
            setScrollPaused(false);
          }, marker.seconds * 1000);

          return; // Stop scrolling
        }
      }

      if (playTraceRef.current.songId === currentSong.id) playTraceRef.current.scrolling += deltaTime;
      // Accumulate scroll amount
      accumulatedScroll += pixelsPerSecond * deltaTime;

      // Only scroll when we have at least 1 pixel accumulated
      if (accumulatedScroll >= 1) {
        const scrollAmount = Math.floor(accumulatedScroll);
        accumulatedScroll -= scrollAmount;

        const maxScroll = el.scrollHeight - el.clientHeight;
        if (el.scrollTop < maxScroll) {
          el.scrollTop += scrollAmount;
        }
      }

      autoScrollIntervalRef.current = requestAnimationFrame(scrollStep);
    };

    // Start the animation loop
    autoScrollIntervalRef.current = requestAnimationFrame(scrollStep);

    // Cleanup - only cancel animation frame, NOT the pause timeout
    return () => {
      if (autoScrollIntervalRef.current) {
        cancelAnimationFrame(autoScrollIntervalRef.current);
        autoScrollIntervalRef.current = null;
      }
      // Don't clear pauseTimeoutRef here - let the resume timeout complete
    };
  }, [manualMode, stageView, stageLocked, stageMargin, isPlaying, autoScrollEnabled, currentIndex, scrollSpeed, songs, scrollPaused, displayOverride, chartNotation, chordScale, fontSize, orientation, practiceMode, showStructure]);

  useEffect(() => {
    // Calculate total time for set list
    let total = 0;
    songs.forEach(song => { total += expectedSeconds(song); }); // the band's real lengths once learned
    setTotalTime(total);
  }, [songs]);

  useEffect(() => {
    // Reset scroll and pause state when song changes
    if (lyricsRef.current) {
      lyricsRef.current.scrollTop = 0;
    }

    lastPauseMarkerRef.current = null;
    setScrollPaused(false);
    if (pauseTimeoutRef.current) {
      clearTimeout(pauseTimeoutRef.current);
      pauseTimeoutRef.current = null;
    }
  }, [currentIndex]);

  // Auto-play audio when song changes in practice mode
  useEffect(() => {
    if (!practiceMode || !audioRef.current || songs.length === 0) return;

    const currentSong = songs[currentIndex];
    if (!trackOf(currentSong)) return;

    // If playing, auto-play the new song's audio
    if (isPlaying) {
      playTrack();
    }
    // trackOf changes with missingAudio: a missing file switches to the link, which should keep playing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIndex, practiceMode, songs, isPlaying, missingAudio]);

  // Count songs with audio for practice mode indicator
  const songsWithAudio = songs.filter(s => trackOf(s)).length;

  // Phones refuse to start audio that was not started by a tap (count-in timers, auto-advance). Say so instead of failing silently.
  const playTrack = () => {
    const el = audioRef.current;
    if (!el) return;
    Promise.resolve(el.play()).catch((error) => {
      if (error?.name === 'AbortError') return; // replaced by the next song's track
      toast.error(error?.name === 'NotAllowedError' ? 'The phone blocked the practice track. Tap Play to start it.' : 'The practice track could not play.', {id: 'track-play'});
    });
  };

  // Initialize Audio Context for click track
  const initAudioContext = () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioContextRef.current;
  };

  // Play a metronome click sound
  const playClick = (isAccent = false) => {
    // Skip sound if muted (visual pulse still works)
    if (clickSoundMuted) return;

    const ctx = initAudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }

    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    // Different sounds based on selection
    switch (clickSound) {
      case 'woodblock':
        // Wood block: short, sharp, high-pitched
        oscillator.frequency.value = isAccent ? 900 : 700;
        oscillator.type = 'triangle';
        gainNode.gain.setValueAtTime(0.6, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.05);
        break;

      case 'cowbell':
        // Cowbell: metallic, longer decay
        oscillator.frequency.value = isAccent ? 560 : 500;
        oscillator.type = 'square';
        gainNode.gain.setValueAtTime(0.3, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.15);
        break;

      case 'tambo':
        // Tambourine: noise-like, shimmery
        oscillator.frequency.value = isAccent ? 5000 : 4000;
        oscillator.type = 'sawtooth';
        gainNode.gain.setValueAtTime(0.2, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.08);
        break;

      case 'hihat':
        // Hi-hat: crisp, high frequency
        oscillator.frequency.value = isAccent ? 8000 : 6000;
        oscillator.type = 'sawtooth';
        gainNode.gain.setValueAtTime(0.15, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.05);
        break;

      case 'click':
      default:
        // Classic metronome: higher pitch for accent (beat 1), lower for others
        oscillator.frequency.value = isAccent ? 1000 : 800;
        oscillator.type = 'sine';
        gainNode.gain.setValueAtTime(0.5, ctx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.1);
        oscillator.start(ctx.currentTime);
        oscillator.stop(ctx.currentTime + 0.1);
        break;
    }
  };

  // Stop click track
  const stopClickTrack = () => {
    if (clickIntervalRef.current) {
      clearInterval(clickIntervalRef.current);
      clickIntervalRef.current = null;
    }
  };

  // Handle count-in before starting
  const cancelCountIn = () => {
    clearInterval(countInTimerRef.current);
    countInTimerRef.current = null;
    setIsCountingIn(false);
    setCountInBeats(0);
  };

  const doCountIn = (bpm, numBeats, callback) => {
    cancelCountIn();
    if (!bpm || bpm <= 0 || numBeats <= 0) {
      callback();
      return;
    }

    setIsCountingIn(true);
    setCountInBeats(numBeats);
    setCountInTotal(numBeats);
    const click = clickTrackEnabled ? playClick : () => {};

    const msPerBeat = 60000 / bpm;
    let beatsRemaining = numBeats;

    // Play first beat immediately
    click(true);
    beatsRemaining--;
    setCountInBeats(beatsRemaining);

    countInTimerRef.current = setInterval(() => {
      if (beatsRemaining <= 0) {
        clearInterval(countInTimerRef.current);
        countInTimerRef.current = null;
        setIsCountingIn(false);
        setCountInBeats(0);
        callback();
        return;
      }

      const isAccent = (numBeats - beatsRemaining) % 4 === 0;
      click(isAccent);
      beatsRemaining--;
      setCountInBeats(beatsRemaining);
    }, msPerBeat);
  };

  useEffect(() => { clickActionRef.current = playClick; });

  // Keep one timer per playing song, and compensate for delayed callbacks.
  const activeBpm = Number.parseInt(songs[currentIndex]?.tempo, 10);
  useEffect(() => {
    if (!clickTrackEnabled || !isPlaying || isCountingIn || !(activeBpm > 0)) return;
    const period = 60000 / activeBpm;
    let beat = 0;
    let due = performance.now();
    let timer;
    const tick = () => {
      const now = performance.now();
      if (now - due >= period) { const skipped = Math.floor((now-due)/period); beat += skipped; due += skipped*period; }
      try { clickActionRef.current?.(beat % 4 === 0); } catch (error) { console.debug("Click audio unavailable", error); }
      beat++;
      due += period;
      timer = setTimeout(tick, Math.max(0,due-performance.now()));
      clickIntervalRef.current = timer;
    };
    tick();
    return () => { clearTimeout(timer); clickIntervalRef.current = null; };
  }, [clickTrackEnabled, isPlaying, currentIndex, activeBpm, isCountingIn]);

  const prepareOffline = async () => {
    if(preparingOffline)return;
    if (!window.confirm('Save the saved setlist order, text and original PDF page images on this device? Anyone using this browser profile may read them. Audio is not included. Unsaved on-screen reordering is not included.')) return;
    setPreparingOffline(true);
    try {
      if (!navigator.serviceWorker || !window.caches) throw new Error('Offline support unavailable in this browser');
      if (!(await shellReady({version:buildInfo.version}))) throw new Error('Offline app is not ready. Reload while connected and retry.');
      // Prepare from the saved setlist on the server, never from this screen's local (possibly reordered) list.
      const {data:perf}=await axios.get(`${API}/setlists/${encodeURIComponent(setlistId)}/performance`,{timeout:15000});
      const source=performanceSnapshotSource(perf,focus.gigs);
      try{await prepareOfflineSet(source.setlist,source.songs,{api:API,onProgress:(n,total)=>{if(n===1||n===total||n%10===0)toast.info(`Saving PDF pages ${n}/${total}`);}});}
      catch(error){if(!window.confirm(`${error.message}\n\nSave a text-only offline copy instead?`))throw error;await prepareOfflineSet(source.setlist,source.songs,{api:API,withScores:false});}
      toast.success('Offline set saved. Test with Wi-Fi off before the show.');
    } catch (error) { toast.error(error.message || 'Unable to save offline copy'); }
    finally{setPreparingOffline(false);}
  };

  const downloadEmergencySetlist = () => {
    const content = [setlist.name, ...songs.map((song, index) =>
      `${index + 1}. ${song.name}\nKey: ${song.key || '-'} | BPM: ${song.tempo || '-'} | Duration: ${song.duration || '-'}\n${song.notes || ''}\n\n${song.lyrics || '(No lyrics)'}\n`
    )].join('\n\n========================================\n\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'stagehand-emergency-setlist.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('Offline lyric sheet downloaded');
  };

  const handleMouseMove = () => {
    setShowControls(true);

    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
    }

    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying) {
        setShowControls(false);
      }
    }, 3000);
  };

  const handleTouchStart = (e) => {
    if (stageLocked || showSettings || jumpOpen || editMode || e.target.closest?.('button,input,select,textarea,a')) {touchStartX.current=null;touchStartY.current=null;return;}
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e) => {
    if (stageLocked || showSettings || jumpOpen || editMode) {touchStartX.current=null;touchStartY.current=null;return;}
    if (touchStartX.current === null || touchStartY.current === null) return;

    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;

    const deltaX = touchEndX - touchStartX.current;
    const deltaY = touchEndY - touchStartY.current;

    // Only register swipe if horizontal movement is greater than vertical
    if (Math.abs(deltaX) > Math.abs(deltaY)) {
      const minSwipeDistance = 50; // minimum pixels for a swipe

      if (deltaX > minSwipeDistance) {
        // Swipe right = Previous song
        previous();
      } else if (deltaX < -minSwipeDistance) {
        // Swipe left = Next song
        next();
      }
    }

    touchStartX.current = null;
    touchStartY.current = null;
  };

  // Starts the song on screen (song 1 at the top of a set, or wherever the set was resumed).
  // Going back to song 1 is a deliberate choice (Jump list or Previous), never a stray Home key.
  const start = () => {
    const currentSong = songs[currentIndex];
    const bpm = currentSong?.tempo ? parseInt(currentSong.tempo) : 0;

    // Determine count-in beats
    const countInBeatsNum = countIn === '4' ? 4 : countIn === '8' ? 8 : 0;

    // Reset this song's timer and scroll
    freshTrace(currentSong?.id);
    timedClockRef.current = {songId: currentSong?.id, seconds: 0};
    setElapsedTime(0);
    setScrollPaused(false);
    lastPauseMarkerRef.current = null;
    if (lyricsRef.current) {
      lyricsRef.current.scrollTop = 0;
    }

    // If count-in is enabled and we have BPM, do count-in first
    // The count-in is visual (silent to the audience); it clicks only when the click track is on.
    if (countInBeatsNum > 0 && bpm > 0) {
      doCountIn(bpm, countInBeatsNum, () => {
        // After count-in, start playing
        setIsPlaying(true);
        // Play audio if practice mode enabled
        if (practiceMode && audioRef.current) {
          audioRef.current.currentTime = 0;
          playTrack();
        }
      });
    } else {
      // No count-in, start immediately
      setIsPlaying(true);
      // Play audio if practice mode enabled
      if (practiceMode && audioRef.current) {
        audioRef.current.currentTime = 0;
        playTrack();
      }
    }
  };

  // Stops and rewinds the current song; the place in the set is kept (Esc on a keyboard used to jump to song 1).
  const stop = () => {
    cancelCountIn();
    timedClockRef.current = {songId: songs[currentIndex]?.id, seconds: 0};
    freshTrace(songs[currentIndex]?.id);
    setIsPlaying(false);
    setElapsedTime(0);
    setIsCountingIn(false);
    setCountInBeats(0);
    setScrollPaused(false);
    lastPauseMarkerRef.current = null;
    stopClickTrack();
    // Clear any pending pause timeout
    if (pauseTimeoutRef.current) {
      clearTimeout(pauseTimeoutRef.current);
      pauseTimeoutRef.current = null;
    }
    // Reset scroll position
    if (lyricsRef.current) {
      lyricsRef.current.scrollTop = 0;
    }
    // Stop audio
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  const togglePlayPause = () => {
    if (isCountingIn) return; // Don't allow pause during count-in

    const newIsPlaying = !isPlaying;
    setIsPlaying(newIsPlaying);

    // Sync audio with play/pause
    if (practiceMode && audioRef.current) {
      if (newIsPlaying) {
        playTrack();
      } else {
        audioRef.current.pause();
      }
    }
  };

  const previous = () => {
    cancelCountIn();
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
      // Reset scroll position for new song
      if (lyricsRef.current) {
        lyricsRef.current.scrollTop = 0;
      }
      // Reset audio for new song
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }
  };

  // Moving on from a song that was played through teaches its scroll speed and its real length (see learnFromPlay).
  const learnFromCurrentPlay = () => {
    const song = songs[currentIndex], trace = playTraceRef.current;
    if (!song || trace.songId !== song.id || !trace.playing) return;
    const learned = learnFromPlay(song, {playingSeconds: trace.playing, scrollingSeconds: trace.scrolling,
      autoSeconds: trace.scrolling + trace.paused, pauseSeconds: trace.pauseTotal}, scrollSpeed);
    const changes = {}, at = new Date().toISOString();
    const timed = resolveDisplay(song, displayOverride) === "lyrics" && !!songTiming(song); // scrolls on the song's clock, not a speed
    if (learned.scroll && !timed) {
      changes.scroll_speeds = {...(song.scroll_speeds || {}), [fontSize]: learned.scroll.speed};
      changes.scroll_learned = {...learned.scroll, at};
    }
    if (learned.observed) changes.observed_seconds = {...learned.observed, at};
    if (!Object.keys(changes).length) return;
    setSongs(prev => prev.map(s => s.id === song.id ? {...s, ...changes} : s));
    axios.put(`${API}/songs/${song.id}`, changes).catch(() => {}); // offline: the next play learns again
  };

  const next = () => {
    cancelCountIn();
    if (currentIndex < songs.length - 1) {
      if (isPlaying) learnFromCurrentPlay();
      setCurrentIndex(currentIndex + 1);
      // Reset scroll position for new song
      if (lyricsRef.current) {
        lyricsRef.current.scrollTop = 0;
      }
      // Reset audio for new song
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }
  };

  const skipTo = (index) => {
    cancelCountIn();
    setCurrentIndex(index);
    // Reset scroll position for new song
    if (lyricsRef.current) {
      lyricsRef.current.scrollTop = 0;
    }
    // Reset audio for new song
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  // Edit lyrics functions
  const startEditing = () => {
    const currentSong = songs[currentIndex];
    if (currentSong) {
      setEditingLyrics(currentSong.lyrics || "");
      setEditMode(true);
    }
  };

  const cancelEditing = () => {
    setEditMode(false);
    setEditingLyrics("");
  };

  const saveLyrics = async () => {
    const currentSong = songs[currentIndex];
    if (!currentSong) return;

    setSavingLyrics(true);
    try {
      await axios.put(`${API}/songs/${currentSong.id}`, {
        lyrics: editingLyrics
      });

      // Update local state
      const updatedSongs = [...songs];
      updatedSongs[currentIndex] = { ...currentSong, lyrics: editingLyrics };
      setSongs(updatedSongs);

      setEditMode(false);
      setEditingLyrics("");
      toast.success("Lyrics saved!");
    } catch (error) {
      console.error("Error saving lyrics:", error);
      toast.error("Failed to save lyrics");
    } finally {
      setSavingLyrics(false);
    }
  };

  // Save scroll settings for current song (immediate save, no debounce)
  const saveScrollSettings = async (songId, speed, autoScroll, currentFontSize) => {
    if (!songId) return;

    try {
      // Get current song's scroll_speeds or create default
      const currentSong = songs.find(s => s.id === songId);
      const currentScrollSpeeds = currentSong?.scroll_speeds || { small: 1.0, medium: 1.0, large: 1.0, xlarge: 1.0 };

      // Update the speed for current font size
      const updatedScrollSpeeds = {
        ...currentScrollSpeeds,
        [currentFontSize]: speed
      };

      await axios.put(`${API}/songs/${songId}`, {
        scroll_speeds: updatedScrollSpeeds,
        auto_scroll: autoScroll
      });

      // Update local state - find song by ID to handle index changes
      setSongs(prevSongs => prevSongs.map(s =>
        s.id === songId
          ? { ...s, scroll_speeds: updatedScrollSpeeds, auto_scroll: autoScroll }
          : s
      ));
    } catch (error) {
      console.error("Error saving scroll settings:", error);
    }
  };

  // Track which song's settings we've loaded to avoid reloading on every render
  const loadedSongIdRef = useRef(null);
  const loadedFontSizeRef = useRef(null);

  // Load song-specific scroll settings when switching songs OR font size
  useEffect(() => {
    const currentSong = songs[currentIndex];
    if (currentSong && (currentSong.id !== loadedSongIdRef.current || fontSize !== loadedFontSizeRef.current)) {
      loadedSongIdRef.current = currentSong.id;
      loadedFontSizeRef.current = fontSize;

      // Load song-specific settings for current font size
      setScrollSpeed(songScrollSpeed(currentSong, fontSize));
      setAutoScrollEnabled(currentSong.auto_scroll ?? true);
    }
  }, [currentIndex, songs, fontSize]);

  // Save scroll speed immediately when changed
  // Saved once the slider (or the faster/slower pedal) settles, not on every 0.1 step.
  const handleScrollSpeedChange = (newSpeed) => {
    setScrollSpeed(newSpeed);
    const currentSong = songs[currentIndex];
    if (currentSong) {
      clearTimeout(speedSaveRef.current);
      const id = currentSong.id, auto = autoScrollEnabled, size = fontSize;
      speedSaveRef.current = setTimeout(() => saveScrollSettings(id, newSpeed, auto, size), 700);
    }
  };

  // Save auto-scroll setting immediately when toggled
  const handleAutoScrollToggle = () => {
    const newValue = !autoScrollEnabled;
    setAutoScrollEnabled(newValue);
    const currentSong = songs[currentIndex];
    if (currentSong) {
      saveScrollSettings(currentSong.id, scrollSpeed, newValue, fontSize);
    }
  };

  const handleSongDragStart = (e, index) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', index);
  };

  const handleSongDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleSongDrop = (e, dropIndex) => {
    e.preventDefault();
    const dragIndex = parseInt(e.dataTransfer.getData('text/html'));

    if (!Number.isInteger(dragIndex) || dragIndex < 0 || dragIndex >= songs.length || dropIndex < 0 || dropIndex >= songs.length || dragIndex === dropIndex) return;

    const newSongs = [...songs];
    const draggedSong = newSongs[dragIndex];
    newSongs.splice(dragIndex, 1);
    newSongs.splice(dropIndex, 0, draggedSong);

    // Adjust current index if needed
    if (currentIndex === dragIndex) {
      setCurrentIndex(dropIndex);
    } else if (dragIndex < currentIndex && dropIndex >= currentIndex) {
      setCurrentIndex(currentIndex - 1);
    } else if (dragIndex > currentIndex && dropIndex <= currentIndex) {
      setCurrentIndex(currentIndex + 1);
    }

    setSongs(newSongs);
  };

  const formatTime = (seconds) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };

  const formatCurrentTime = () => {
    return currentTime.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  };

  const calculateEndTime = () => {
    const endTime = new Date(currentTime.getTime() + (totalTime - elapsedTime) * 1000);
    return endTime.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  };

  const getDisplayModeStyles = () => {
    const modes = {
      'default': {
        bg: 'bg-black',
        text: 'text-white',
        headerBg: 'bg-zinc-900/95',
        controlsBg: 'bg-zinc-900/95',
        secondaryText: 'text-zinc-400',
        accent: 'text-yellow-400'
      },
      'high-contrast': {
        bg: 'bg-black',
        text: 'text-white',
        headerBg: 'bg-black',
        controlsBg: 'bg-black',
        secondaryText: 'text-white',
        accent: 'text-white'
      },
      'stage-red': {
        bg: 'bg-black',
        text: 'text-red-500',
        headerBg: 'bg-black',
        controlsBg: 'bg-black',
        secondaryText: 'text-red-400',
        accent: 'text-red-500'
      },
      'daylight': {
        bg: 'bg-white',
        text: 'text-black',
        headerBg: 'bg-white border-b-2 border-black',
        controlsBg: 'bg-white border-t-2 border-black',
        secondaryText: 'text-zinc-700',
        accent: 'text-black'
      }
    };
    return modes[displayMode] || modes.default;
  };

  const styles = getDisplayModeStyles();

  const getOrientationStyles = () => {
    if (orientation === 'portrait') {
      return {
        container: 'flex-col',
        header: 'flex-col gap-4 text-center',
        lyrics: getFontSizeClass(fontSize, true),
        songTitle: getSongTitleSizeClass(fontSize, true),
        controls: 'flex-col gap-3',
        songNav: 'flex-col max-h-48 overflow-y-auto',
        mainControls: 'grid grid-cols-2 gap-3 w-full'
      };
    }
    return {
      container: 'flex-col',
      header: 'flex-row justify-between gap-8',
      lyrics: getFontSizeClass(fontSize, false),
      songTitle: getSongTitleSizeClass(fontSize, false),
      controls: 'flex-col',
      songNav: 'flex-row overflow-x-auto',
      mainControls: 'flex gap-4'
    };
  };

  const getFontSizeClass = (size, isPortrait) => {
    const sizes = {
      'small': isPortrait ? 'text-2xl md:text-3xl lg:text-4xl' : 'text-xl md:text-2xl lg:text-3xl',
      'medium': isPortrait ? 'text-3xl md:text-4xl lg:text-5xl' : 'text-2xl md:text-3xl lg:text-4xl',
      'large': isPortrait ? 'text-3xl md:text-5xl lg:text-7xl' : 'text-3xl md:text-4xl lg:text-6xl',
      'xlarge': isPortrait ? 'text-5xl md:text-6xl lg:text-8xl' : 'text-4xl md:text-6xl lg:text-8xl'
    };
    return sizes[size] || sizes.large;
  };

  const getSongTitleSizeClass = (size, isPortrait) => {
    const sizes = {
      'small': isPortrait ? 'text-3xl md:text-4xl' : 'text-3xl md:text-4xl lg:text-5xl',
      'medium': isPortrait ? 'text-4xl md:text-5xl' : 'text-4xl md:text-5xl lg:text-6xl',
      'large': isPortrait ? 'text-5xl md:text-7xl' : 'text-4xl md:text-6xl lg:text-8xl',
      'xlarge': isPortrait ? 'text-6xl md:text-8xl' : 'text-5xl md:text-7xl lg:text-9xl'
    };
    return sizes[size] || sizes.large;
  };

  useEffect(()=>{try{localStorage.setItem('stagehand.display.stageMargin',String(stageMargin));}catch{}},[stageMargin]);
  const pedal=usePedalControls({enabled:!!setlist&&songs.length>0&&!loadError,blocked:editMode||jumpOpen,panelOpen:showSettings,onAction:(action,profile)=>{
    if(isScroll(action)){scrollElement(lyricsRef.current,action,profile);return;}
    if(action==='next')next();else if(action==='previous')previous();else if(action==='toggle')togglePlayPause();
    else if(action==='manual'||(action==='stop'&&stageLocked))setManualMode(true);
    else if(action==='faster')handleScrollSpeedChange(Math.min(3,Math.round((scrollSpeed+0.1)*10)/10));
    else if(action==='slower')handleScrollSpeedChange(Math.max(0.5,Math.round((scrollSpeed-0.1)*10)/10));
    else if(!stageLocked){if(action==='start')start();else if(action==='stop')stop();else if(action==='settings'){setStageView(false);setShowSettings(v=>!v);}}
  }});
  const enterStage=()=>{setShowSettings(false);setJumpOpen(false);setStageView(true);};
  const unlockStage=()=>{setStageLocked(false);setStageView(false);setShowControls(true);};

  const orientStyles = getOrientationStyles();

  // The set's offline copy, if one was saved on this device: offered while loading and when loading fails
  // (venue wifi that is connected but has no internet only fails after the timeout).
  const savedCopy = (!songs.length) ? readSnapshot(setlistId) : null;
  if (loadError || !setlist || songs.length === 0) {
    return (
      <div className="stagehand-player flex items-center justify-center bg-black text-white">
        <div className="text-center">
          <div className="text-2xl font-mono mb-2">{loadError || (setlist ? 'SET LIST IS EMPTY' : 'LOADING SET LIST...')}</div>
          <div className="flex flex-wrap justify-center gap-3">
            {(loadError || setlist) && <button className="p-3 border border-zinc-500" onClick={() => window.location.reload()}>Retry</button>}
            {savedCopy && !songs.length && <a className="p-3 border border-amber-400 text-amber-300" href={`/offline/${setlistId}`} data-testid="open-saved-copy">Open saved copy ({savedCopy.songs.length} songs)</a>}
          </div>
          {savedCopy && !songs.length && !loadError && <p className="mt-3 text-sm text-zinc-400">No signal? The saved copy works without the internet.</p>}
        </div>
      </div>
    );
  }

  const currentSong = songs[currentIndex];
  const chartSourceKey = normalizeKey(currentSong.chart_key);
  const chartTargetKey = compatibleKeys(chartSourceKey, currentSong.key) ? normalizeKey(currentSong.key) : chartSourceKey;
  const resolvedDisplay=resolveDisplay(currentSong,displayOverride);
  const showingScore=resolvedDisplay==="pdf", showingTab=resolvedDisplay==="tab", showingChart=resolvedDisplay==="chart";
  // Calculate pulse animation duration based on BPM
  const bpm = parseInt(currentSong?.tempo) || 120;
  const pulseDuration = 60 / bpm; // seconds per beat

  return (
    <div
      data-stagehand-performance={stageView||stageLocked?"true":"false"}
      className={`stagehand-player w-full ${styles.bg} ${styles.text} overflow-hidden flex flex-col relative`}
      onMouseMove={handleMouseMove}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <ConnectionBadge setlistId={setlistId} setlist={setlist} songs={songs}/>
      {/* Pulsating BPM Ring - only when click track is on and playing */}
      {clickTrackEnabled && isPlaying && currentSong?.tempo && (
        <div
          className="absolute inset-0 pointer-events-none z-50"
          style={{
            boxShadow: 'inset 0 0 30px 8px rgba(239, 68, 68, 0.7)',
            animation: `bpmPulse ${pulseDuration}s ease-in-out infinite`,
          }}
        />
      )}

      <style>{`
        @keyframes bpmPulse {
          0%, 100% {
            box-shadow: inset 0 0 20px 4px rgba(239, 68, 68, 0.3);
          }
          50% {
            box-shadow: inset 0 0 40px 12px rgba(239, 68, 68, 0.8);
          }
        }
      `}</style>

      {(stageView || stageLocked) && <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-2 border-b border-zinc-700 text-xs">
        <span className="font-bold">{stageLocked?'LOCKED STAGE':'STAGE VIEW'} · {currentIndex+1}/{songs.length}</span>
        <span className="flex-1 truncate">Next: {songs[currentIndex+1]?.name||'End of set'} {songs[currentIndex+1]?.key?` · ${songs[currentIndex+1].key}`:''} {songs[currentIndex+1]?.capo?` · Capo ${songs[currentIndex+1].capo}`:''}</span>
        {manualMode&&<span className="font-bold">MANUAL</span>}
        {!stageLocked&&<><button className="border rounded px-2 py-1" onClick={previous}>Prev</button><button className="border rounded px-2 py-1" onClick={next}>Next</button><button className="border rounded px-2 py-1" onClick={togglePlayPause}>{isPlaying?'Pause':'Play'}</button><button className="border rounded px-2 py-1" onClick={()=>setManualMode(v=>!v)}>{manualMode?'Resume auto-scroll':'Manual scroll'}</button><button className="border rounded px-2 py-1" onClick={()=>setStageLocked(true)}>Lock</button></>}
        <button className="border rounded px-2 py-1" onClick={unlockStage}>{stageLocked?'Unlock':'Exit stage view'}</button>
      </div>}
      {/* Header - Fixed */}
      <div
        className={`${stageView||stageLocked?'hidden':''} ${styles.headerBg} backdrop-blur-sm border-b border-zinc-800 p-2 md:p-4 transition-all duration-300 ${
          showControls ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        {/* Mobile: Compact 2-row layout, Desktop: Full layout */}
        <div className="flex items-center justify-between gap-2 md:gap-4">
          {/* Left: Setlist name (hidden on small mobile) */}
          <div className="hidden sm:block min-w-0">
            <div className="text-xs font-oswald uppercase tracking-wider text-zinc-500">
              Set List
            </div>
            <div className={`text-lg md:text-xl font-oswald font-bold uppercase ${styles.accent} truncate`}>
              {setlist.name}
            </div>
          </div>

          {/* Center: Current Time - prominent on all screens */}
          <div className="text-center flex-shrink-0">
            <div className="hidden md:block text-xs font-oswald uppercase tracking-wider text-zinc-500">
              Current Time
            </div>
            <div className={`text-xl md:text-3xl font-mono font-bold ${styles.text}`} data-testid="current-time">
              {formatCurrentTime()}
            </div>
          </div>

          {/* Right: Performance time - compact on mobile */}
          <div className="text-right flex-shrink-0">
            <div className="hidden md:block text-xs font-oswald uppercase tracking-wider text-zinc-500">
              Performance Time
            </div>
            <div className={`text-sm md:text-2xl font-mono font-bold ${styles.accent}`}>
              <span className="hidden md:inline">[</span>{formatTime(elapsedTime)}<span className="hidden md:inline">] / [{formatTime(totalTime)}]</span>
              <span className="md:hidden">/{formatTime(totalTime)}</span>
            </div>
            <div className={`hidden md:block text-sm font-mono ${styles.secondaryText} mt-1`}>
              Est. End: {calculateEndTime()}
            </div>
          </div>

          <button type="button" onClick={prepareOffline} disabled={preparingOffline} className="hidden md:inline-flex text-xs text-yellow-400 border border-zinc-700 p-2 disabled:opacity-50">{preparingOffline?'Preparing…':'Prepare offline'}</button>
          <a href="/offline" className="hidden md:inline-flex text-xs text-yellow-400 border border-zinc-700 p-2">Offline player</a>
          <button type="button" onClick={downloadEmergencySetlist} title="Download an offline lyric sheet" className="hidden md:inline-flex text-xs text-yellow-400 border border-zinc-700 p-2">Offline sheet</button>
          {manualMode&&<span className="text-xs font-bold text-amber-400">MANUAL</span>}
          <button type="button" disabled={editMode} onClick={enterStage} className="hidden sm:inline-flex items-center text-xs border border-zinc-700 px-3 min-h-11">Stage view</button>
          <button type="button" disabled={editMode} onClick={()=>setJumpOpen(v=>!v)} className="text-xs border border-zinc-700 px-3 min-h-11">Jump to song</button>
          <button
            data-testid="settings-toggle"
            aria-label="Settings" aria-expanded={showSettings}
            onClick={() => setShowSettings(!showSettings)}
            className="text-zinc-500 hover:text-yellow-400 transition-colors min-w-11 min-h-11 inline-flex items-center justify-center"
          >
            <Settings size={20} className="md:w-6 md:h-6" strokeWidth={1.5} />
          </button>
        </div>

        {/* Quick Controls Bar - Scroll Speed & Practice Mode */}
        <div className={`flex items-center gap-3 md:gap-6 mt-2 md:mt-3 pt-2 md:pt-3 border-t border-zinc-800 ${showControls ? '' : 'hidden'}`}>
          {/* Scroll Speed */}
          <div className="flex items-center gap-2 md:gap-3 flex-1">
            <span className="text-xs font-oswald uppercase tracking-wider text-zinc-500 whitespace-nowrap hidden sm:inline">
              Scroll
            </span>
            <input
              type="range"
              min="0.5"
              max="3.0"
              step="0.1"
              value={scrollSpeed}
              onChange={(e) => handleScrollSpeedChange(parseFloat(e.target.value))}
              className="flex-1 accent-yellow-400 h-2 min-w-16"
              data-testid="scroll-speed-slider-main"
            />
            <span className="text-sm font-mono font-bold text-yellow-400 w-14 text-right">
              {Math.round(scrollSpeed * 100)}%
            </span>
          </div>

          {/* Practice Mode Toggle */}
          <div className="flex items-center gap-2">
            <Music size={16} className={practiceMode ? 'text-green-500' : 'text-zinc-600'} />
            <span className="text-xs font-oswald uppercase tracking-wider text-zinc-500">
              Practice
            </span>
            <button
              data-testid="practice-mode-toggle-main"
              role="switch" aria-checked={practiceMode} aria-label="Practice mode (play recordings)"
              onClick={() => setPracticeMode(!practiceMode)}
              className={`w-10 h-5 rounded-full transition-all relative ${
                practiceMode ? 'bg-green-600' : 'bg-zinc-700'
              }`}
            >
              <div className={`w-4 h-4 bg-white rounded-full absolute top-0.5 transition-all ${
                practiceMode ? 'right-0.5' : 'left-0.5'
              }`} />
            </button>
          </div>

          {/* Auto-Scroll Toggle */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-oswald uppercase tracking-wider text-zinc-500">
              Auto
            </span>
            <button
              data-testid="auto-scroll-toggle-main"
              role="switch" aria-checked={autoScrollEnabled} aria-label="Auto-scroll"
              onClick={handleAutoScrollToggle}
              className={`w-10 h-5 rounded-full transition-all relative ${
                autoScrollEnabled ? 'bg-green-600' : 'bg-zinc-700'
              }`}
            >
              <div className={`w-4 h-4 bg-white rounded-full absolute top-0.5 transition-all ${
                autoScrollEnabled ? 'right-0.5' : 'left-0.5'
              }`} />
            </button>
          </div>
        </div>
      </div>

      {/* Count-In Overlay */}
      {/* A bar across the top, so the first lines stay readable while the beat is shown. */}
      {isCountingIn && (
        <div role="status" aria-label={`Count-in, beat ${countInTotal - countInBeats} of ${countInTotal}`}
          className="fixed inset-x-0 top-0 z-50 pointer-events-none flex items-center justify-center gap-3 bg-black/85 py-3 border-b border-yellow-400/40">
          {Array.from({ length: countInTotal }, (_, i) => {
            const done = i < countInTotal - countInBeats, current = i === countInTotal - countInBeats - 1;
            return <span key={i} className={`rounded-full transition-all ${current ? 'w-10 h-10 bg-yellow-400' : done ? 'w-6 h-6 bg-yellow-400/60' : 'w-6 h-6 border-2 border-zinc-600'}`} />;
          })}
          <span className="ml-3 text-sm text-zinc-400 font-oswald uppercase tracking-wider">Count in</span>
        </div>
      )}

      {/* Lyrics Display - Scrollable */}
      <div
        ref={lyricsRef}
        className="flex-1 min-h-0 overflow-y-auto"
        style={{padding:stageMargin}}
        data-testid="lyrics-display"
      >
        <div className={`mx-auto ${orientation === 'portrait' ? 'max-w-4xl' : 'max-w-7xl'}`}>
          {/* Current Song Info */}
          <div className="mb-8">
            <h1 className={`${orientStyles.songTitle} font-mono font-bold leading-tight mb-4 ${styles.text}`}>
              {currentSong.name}
            </h1>
            {currentSong.artist && (
              <div className={`${orientation === 'portrait' ? 'text-xl md:text-2xl' : 'text-2xl md:text-3xl'} ${styles.secondaryText} mb-4`}>
                {currentSong.artist}
              </div>
            )}
            <div className={`flex ${orientation === 'portrait' ? 'flex-col gap-2' : 'gap-4'} text-sm font-mono ${styles.secondaryText}`}>
              <span data-testid="song-position">
                Song {currentIndex + 1} of {songs.length}
              </span>
              {showingScore ? <span>ORIGINAL PDF · PEDAL SCROLL</span> : showingTab ? <span>TABLATURE · ORIGINAL FINGERING</span> : showingChart ? <span>CHART: {chartTargetKey || 'original key unspecified'}{chartNotation === 'numbers' ? ' · NASHVILLE' : ''}{currentSong.key && chartTargetKey !== normalizeKey(currentSong.key) ? ` (library: ${currentSong.key})` : ''}</span> : currentSong.key && <span>KEY: {currentSong.key}</span>}
              {currentSong.tempo && <span>BPM: {currentSong.tempo}</span>}
              {resolvedDisplay === "lyrics" && songTiming(currentSong) && <span title="Lines scroll in time with the song's recording">TIMED TO RECORDING</span>}
              {currentSong.duration && <span>DUR: {currentSong.duration}</span>}
            </div>

            {/* Edit Lyrics Button */}
            {!editMode && !stageView && !stageLocked && (
              <button
                data-testid="edit-lyrics-btn"
                onClick={startEditing}
                className="text-zinc-500 hover:text-yellow-400 transition-colors p-1"
                title="Edit lyrics"
              >
                <Edit3 size={16} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {/* Lyrics - View or Edit Mode */}
          {editMode ? (
            <div className="flex flex-col h-full">
              <textarea
                value={editingLyrics}
                onChange={(e) => setEditingLyrics(e.target.value)}
                className={`flex-1 w-full bg-zinc-950 border-2 border-yellow-400 p-4 font-mono ${orientStyles.lyrics} leading-snug resize-none focus:outline-none ${styles.text}`}
                placeholder="Enter lyrics... Use [Solo:8] for 8-bar pause markers"
                autoFocus
              />
              <div className="flex gap-2 mt-4">
                <button
                  data-testid="save-lyrics-btn"
                  onClick={saveLyrics}
                  disabled={savingLyrics}
                  className="flex-1 flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white font-oswald uppercase tracking-wider py-3 px-4 transition-colors disabled:opacity-50"
                >
                  <Save size={18} />
                  {savingLyrics ? 'Saving...' : 'Save'}
                </button>
                <button
                  data-testid="cancel-edit-btn"
                  onClick={cancelEditing}
                  disabled={savingLyrics}
                  className="flex-1 flex items-center justify-center gap-2 bg-zinc-700 hover:bg-zinc-600 text-white font-oswald uppercase tracking-wider py-3 px-4 transition-colors disabled:opacity-50"
                >
                  <XCircle size={18} />
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <>
              {showStructure && !showingScore && !showingTab && currentSong.chord_chart && <SongStructure chart={currentSong.chord_chart} options={chartOptions(chartSourceKey, chartTargetKey, 0, chartNotation)} light={displayMode === 'daylight'} />}
              {/* Lyrics Display */}
              <div className={`${orientStyles.lyrics} font-mono font-bold leading-snug whitespace-pre-wrap break-words hyphens-auto`}>
                {showingScore ? <ScoreView song={currentSong}/> : showingTab ? <TabView text={currentSong.tab_text} font={{small:18,medium:24,large:30,xlarge:36}[fontSize]||24}/> : showingChart ? (
                  <ChordChart source={currentSong.chord_chart} sourceKey={chartSourceKey} targetKey={chartTargetKey} mode={chartNotation} chordScale={chordScale} light={displayMode === 'daylight'} />
                ) : currentSong.lyrics ? (
                  // Render lyrics with highlighted pause markers
                  // One element per line (timed scrolling finds each line's position); pause markers highlighted.
                  currentSong.lyrics.replace(/\r\n?/g, '\n').split('\n').map((line, lineIndex) => (
                    <div key={lineIndex} data-lyric-line={lineIndex}>
                      {line ? line.split(/(\[[^\]:]+:\d+\])/gi).map((part, index) =>
                        /^\[[^\]:]+:\d+\]$/i.test(part)
                          ? <span key={index} className="text-yellow-400 bg-yellow-400/20 px-2 py-0.5 rounded">{part}</span>
                          : <span key={index}>{part}</span>) : ' '}
                    </div>
                  ))
                ) : (
                  <div className={`${displayMode === 'daylight' ? 'text-zinc-300' : 'text-zinc-700'} italic`}>No lyrics available</div>
                )}
              </div>

              {/* Notes */}
              {currentSong.notes && (
                <div className={`mt-8 p-6 ${displayMode === 'daylight' ? 'bg-zinc-100 border-2 border-zinc-300' : 'bg-zinc-900/50 border border-zinc-800'}`}>
                  <div className={`text-sm font-oswald uppercase tracking-wider ${styles.accent} mb-2`}>
                    Notes:
                  </div>
                  <div className={`text-lg ${styles.secondaryText} whitespace-pre-wrap`}>
                    {currentSong.notes}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {jumpOpen&&!stageLocked&&<div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"><section role="dialog" aria-label="Jump to song" className="max-h-[80vh] overflow-y-auto bg-zinc-900 text-white border border-zinc-600 p-4 w-full max-w-lg rounded-lg"><div className="flex justify-between mb-3"><h2 className="font-bold">Set order</h2><button className="border px-3 py-1 rounded" onClick={()=>setJumpOpen(false)}>Close</button></div>{songs.map((song,index)=><button key={`${song.id}-${index}`} className={`block text-left w-full p-3 border-b border-zinc-700 ${index===currentIndex?'text-amber-400':''}`} onClick={()=>{skipTo(index);setJumpOpen(false);}}>{index+1}. {song.name} · {song.key||'Key TBD'}</button>)}</section></div>}
      {/* Settings Panel */}
      {showSettings && !stageLocked && (
        <div className="fixed top-20 right-4 bg-zinc-900 border-2 border-yellow-400 rounded-none p-6 z-50 w-80 max-h-[calc(100vh-120px)] overflow-y-auto">
          <div className="flex items-center justify-between mb-4 sticky top-0 bg-zinc-900 pb-2 border-b border-zinc-800">
            <h3 className="text-xl font-oswald font-bold uppercase text-yellow-400">
              Display Settings
            </h3>
            <button
              onClick={() => setShowSettings(false)}
              className="text-zinc-400 hover:text-white"
            >
              <X size={20} />
            </button>
          </div>

          <section className="md:hidden space-y-2 mb-4 border border-zinc-700 p-3 text-zinc-300">
            <h3 className="font-bold text-amber-400">Offline</h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={prepareOffline} disabled={preparingOffline} className="border border-zinc-600 px-3 min-h-11 text-sm text-yellow-400 disabled:opacity-50">{preparingOffline?'Preparing…':'Prepare offline'}</button>
              <a href="/offline" className="border border-zinc-600 px-3 min-h-11 inline-flex items-center text-sm text-yellow-400">Offline player</a>
              <button type="button" onClick={downloadEmergencySetlist} className="border border-zinc-600 px-3 min-h-11 text-sm text-yellow-400">Offline sheet</button>
            </div>
          </section>
          <PedalSettings pedal={pedal}/>
          <section className="space-y-3 my-4 border border-zinc-700 p-3 text-zinc-300">
            <h3 className="font-bold text-amber-400">Stage display</h3>
            <label className="block text-sm">Display preset<select value="" className="block w-full bg-zinc-900 border border-zinc-600 p-2" disabled={isPlaying||isCountingIn||editMode||scrollPaused} onChange={e=>{const v=e.target.value;if(v==='floor'){setFontSize('xlarge');setOrientation('landscape');setDisplayMode('high-contrast');setStageMargin(24);}else if(v==='tablet'){setFontSize('medium');setOrientation('portrait');setDisplayMode('default');setStageMargin(12);}else if(v==='dark'){setFontSize('large');setOrientation('landscape');setDisplayMode('stage-red');setStageMargin(48);}}}><option value="">Choose a preset</option><option value="floor">Floor monitor / Raspberry Pi</option><option value="tablet">Portrait tablet</option><option value="dark">Dark stage</option></select></label>
            <label className="block text-sm">Margins<select value={stageMargin} disabled={isPlaying||isCountingIn||editMode||scrollPaused} className="block w-full bg-zinc-900 border border-zinc-600 p-2" onChange={e=>setStageMargin(Number(e.target.value))}>{[12,24,48,72].map(n=><option key={n} value={n}>{n}px</option>)}</select></label>
            <button className="border p-2 rounded text-sm" onClick={()=>setManualMode(v=>!v)}>{manualMode?'Resume auto-scroll':'Emergency manual scroll'}</button>
            <button className="border p-2 rounded text-sm ml-1" disabled={editMode} onClick={enterStage}>Stage view</button>
            <button className="border p-2 rounded text-sm" onClick={async()=>{if(!await toggleFullscreen())toast.error('Fullscreen unavailable');}}>Toggle fullscreen</button>
            {(currentSong?.scroll_learned||currentSong?.observed_seconds)&&<p className="text-xs text-zinc-400" data-testid="learned-from-use">Learned from playing this song:{currentSong.scroll_learned?` scroll ${Math.round(currentSong.scroll_learned.speed*100)}% (${currentSong.scroll_learned.plays} correction${currentSong.scroll_learned.plays===1?'':'s'})`:''}{currentSong.scroll_learned&&currentSong.observed_seconds?' ·':''}{currentSong.observed_seconds?` real length ${formatTime(currentSong.observed_seconds.seconds)} (${currentSong.observed_seconds.plays} play${currentSong.observed_seconds.plays===1?'':'s'})`:''}</p>}
            <p className="text-xs">Stagehand v{buildInfo.version} · {(process.env.REACT_APP_BUILD_SHA||'unknown').slice(0,7)}</p>
          </section>

          {/* Display Mode Selection */}
          <div className="mb-4">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Display Mode
            </label>
            <div className="space-y-2">
              {[
                { value: 'default', label: 'Default (Dark)', desc: 'Yellow accent, low light' },
                { value: 'high-contrast', label: 'High Contrast', desc: 'Pure white on black' },
                { value: 'stage-red', label: 'Stage Red', desc: 'Preserves night vision' },
                { value: 'daylight', label: 'Daylight', desc: 'Black on white' }
              ].map(mode => (
                <button
                  key={mode.value}
                  data-testid={`display-mode-${mode.value}`}
                  onClick={() => setDisplayMode(mode.value)}
                  className={`w-full text-left p-3 rounded-none border-2 transition-all ${
                    displayMode === mode.value
                      ? 'border-yellow-400 bg-yellow-400/10'
                      : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                  }`}
                >
                  <div className="font-bold text-white text-sm">{mode.label}</div>
                  <div className="text-xs text-zinc-500">{mode.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Orientation Selection */}
          <div className="mb-4">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Orientation
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                data-testid="orientation-landscape"
                onClick={() => setOrientation('landscape')}
                className={`p-3 rounded-none border-2 transition-all ${
                  orientation === 'landscape'
                    ? 'border-yellow-400 bg-yellow-400/10'
                    : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                }`}
              >
                <div className="font-bold text-white text-sm flex items-center justify-center gap-2">
                  <Monitor size={16} />
                  Landscape
                </div>
                <div className="text-xs text-zinc-500 text-center mt-1">Desktop/Laptop</div>
              </button>
              <button
                data-testid="orientation-portrait"
                onClick={() => setOrientation('portrait')}
                className={`p-3 rounded-none border-2 transition-all ${
                  orientation === 'portrait'
                    ? 'border-yellow-400 bg-yellow-400/10'
                    : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                }`}
              >
                <div className="font-bold text-white text-sm flex items-center justify-center gap-2">
                  <Smartphone size={16} />
                  Portrait
                </div>
                <div className="text-xs text-zinc-500 text-center mt-1">Mobile/Tablet</div>
              </button>
            </div>
          </div>

          {/* Auto-Scroll Settings */}
          <div className="mb-4 pt-4 border-t border-zinc-800">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Auto-Scroll
            </label>

            <div className="flex items-center justify-between mb-3 p-3 bg-zinc-950 border border-zinc-800">
              <div>
                <div className="text-white font-bold text-sm">Enable Auto-Scroll</div>
                <div className="text-xs text-zinc-500">
                  {autoScrollEnabled ? 'Scrolls based on song duration' : 'Manual control only'}
                </div>
              </div>
              <button
                data-testid="auto-scroll-toggle"
                onClick={handleAutoScrollToggle}
                className={`w-12 h-6 rounded-full transition-all relative ${
                  autoScrollEnabled ? 'bg-green-600' : 'bg-zinc-700'
                }`}
              >
                <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all ${
                  autoScrollEnabled ? 'right-0.5' : 'left-0.5'
                }`} />
              </button>
            </div>

            {autoScrollEnabled && (
              <div className="p-3 bg-zinc-950 border border-zinc-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs text-zinc-400">Scroll Speed</span>
                  <span className="text-sm font-mono font-bold text-yellow-400">
                    {Math.round(scrollSpeed * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.5"
                  max="3.0"
                  step="0.1"
                  value={scrollSpeed}
                  onChange={(e) => handleScrollSpeedChange(parseFloat(e.target.value))}
                  className="w-full accent-yellow-400"
                  data-testid="scroll-speed-slider"
                />
                <div className="flex justify-between text-xs text-zinc-600 mt-1">
                  <span>50%</span>
                  <span>100%</span>
                  <span>300%</span>
                </div>
                <div className="text-xs text-zinc-500 mt-2">
                  💡 100% = Scroll finishes with song duration
                  {songs[currentIndex]?.duration ? (
                    <div className="text-green-500 mt-1">✓ Using duration: {songs[currentIndex].duration}</div>
                  ) : (
                    <div className="text-yellow-500 mt-1">⚠ No duration set (using 60s default)</div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Practice Mode Settings */}
          <div className="mb-4 pt-4 border-t border-zinc-800">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Practice Mode
            </label>

            <div className="flex items-center justify-between mb-3 p-3 bg-zinc-950 border border-zinc-800">
              <div>
                <div className="text-white font-bold text-sm flex items-center gap-2">
                  <Music size={16} className={practiceMode ? 'text-green-500' : 'text-zinc-500'} />
                  Enable Practice Mode
                </div>
                <div className="text-xs text-zinc-500">
                  {practiceMode ? 'Audio plays with each song' : 'Lyrics only'}
                </div>
              </div>
              <button
                data-testid="practice-mode-toggle"
                onClick={() => setPracticeMode(!practiceMode)}
                className={`w-12 h-6 rounded-full transition-all relative ${
                  practiceMode ? 'bg-green-600' : 'bg-zinc-700'
                }`}
              >
                <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all ${
                  practiceMode ? 'right-0.5' : 'left-0.5'
                }`} />
              </button>
            </div>

            <div className="text-xs text-zinc-500 p-2 bg-zinc-950 border border-zinc-800">
              {songsWithAudio > 0 ? (
                <div className="text-green-500">✓ {songsWithAudio} of {songs.length} songs have practice tracks</div>
              ) : (
                <div className="text-yellow-500">⚠ No songs have practice tracks uploaded</div>
              )}
            </div>
          </div>

          {/* Click Track Settings */}
          <div className="mb-4 pt-4 border-t border-zinc-800">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Click Track (Metronome)
            </label>

            {/* Enable Click Track Toggle */}
            <div className="flex items-center justify-between mb-3 p-3 bg-zinc-950 border border-zinc-800">
              <div>
                <div className="text-white font-bold text-sm">Enable Click Track</div>
                <div className="text-xs text-zinc-500">
                  {clickTrackEnabled ? 'Metronome plays with BPM' : 'No metronome'}
                </div>
              </div>
              <button
                data-testid="click-track-toggle"
                onClick={() => setClickTrackEnabled(!clickTrackEnabled)}
                className={`w-12 h-6 rounded-full transition-all relative ${
                  clickTrackEnabled ? 'bg-green-600' : 'bg-zinc-700'
                }`}
              >
                <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all ${
                  clickTrackEnabled ? 'right-0.5' : 'left-0.5'
                }`} />
              </button>
            </div>

                {/* Count-In */}
                <div className="p-3 bg-zinc-950 border border-zinc-800">
                  <div className="text-sm text-white mb-2">Count-In <span className="text-zinc-500">(visual; clicks only with the click track)</span></div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { value: 'none', label: 'None' },
                      { value: '4', label: '4 Beats' },
                      { value: '8', label: '8 Beats' }
                    ].map(option => (
                      <button
                        key={option.value}
                        data-testid={`count-in-${option.value}`}
                        onClick={() => setCountIn(option.value)}
                        className={`py-2 px-3 text-xs font-mono transition-all border ${
                          countIn === option.value
                            ? 'border-yellow-400 bg-yellow-400/20 text-yellow-400'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <div className="text-xs text-zinc-500 mt-2">
                    {songs[currentIndex]?.tempo ? (
                    <span className="text-green-500">✓ Current song: {songs[currentIndex].tempo} BPM</span>
                  ) : (
                    <span className="text-yellow-500">⚠ Current song has no BPM set</span>
                  )}
                </div>
              </div>
            {/* Count-In Selection */}
            {clickTrackEnabled && (
              <>
                {/* Mute Sound Toggle */}
                <div className="flex items-center justify-between mb-3 p-3 bg-zinc-950 border border-zinc-800">
                  <div>
                    <div className="text-white font-bold text-sm">Mute Sound</div>
                    <div className="text-xs text-zinc-500">
                      {clickSoundMuted ? 'Visual pulse only (no audio)' : 'Audio click enabled'}
                    </div>
                  </div>
                  <button
                    data-testid="click-mute-toggle"
                    onClick={() => setClickSoundMuted(!clickSoundMuted)}
                    className={`w-12 h-6 rounded-full transition-all relative ${
                      clickSoundMuted ? 'bg-amber-600' : 'bg-zinc-700'
                    }`}
                  >
                    <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-all ${
                      clickSoundMuted ? 'right-0.5' : 'left-0.5'
                    }`} />
                  </button>
                </div>

                {/* Click Sound Selection */}
                {!clickSoundMuted && (
                  <div className="p-3 bg-zinc-950 border border-zinc-800 mb-3">
                    <div className="text-sm text-white mb-2">Click Sound</div>
                    <div className="grid grid-cols-5 gap-2">
                      {[
                        { value: 'click', label: 'Click' },
                        { value: 'woodblock', label: 'Wood' },
                        { value: 'cowbell', label: 'Cowbell' },
                        { value: 'tambo', label: 'Tambo' },
                        { value: 'hihat', label: 'Hi-Hat' }
                      ].map(option => (
                        <button
                          key={option.value}
                          data-testid={`sound-${option.value}`}
                          onClick={() => {
                            setClickSound(option.value);
                            // Play a preview
                            playClick(true);
                          }}
                          className={`py-2 px-2 text-xs font-mono transition-all border ${
                            clickSound === option.value
                              ? 'border-amber-400 bg-amber-400/20 text-amber-400'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-zinc-600'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              </>
            )}
          </div>

          <div className="mb-4 pt-4 border-t border-zinc-800 space-y-3 text-sm text-zinc-300">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showStructure} onChange={e=>{setShowStructure(e.target.checked);localStorage.setItem('stagehand.structureBox',e.target.checked?'on':'off');}}/>Song structure box (parts and chords above the chart, for charts that label their parts)</label>
            <label className="block">Performance display<select className="block w-full bg-zinc-900 border border-zinc-700 p-2 mt-1" value={displayOverride} disabled={isPlaying||scrollPaused||isCountingIn||editMode} onChange={e=>{setDisplayOverride(e.target.value);if(lyricsRef.current)lyricsRef.current.scrollTop=0;}}><option value="song">Use each song's preference</option>{DISPLAY_OPTIONS.map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
            <p className="text-xs text-zinc-400">Currently displaying: {displayName(resolvedDisplay)}. Override applies to this performance only. Original PDFs use manual/pedal scrolling; missing formats fall back to available content.</p>
            {showingChart&&<><label className="flex flex-wrap gap-2 items-center">Notation <select className="bg-zinc-900 border border-zinc-700 p-2" value={chartNotation} disabled={isPlaying||scrollPaused||isCountingIn||editMode} onChange={e=>setChartNotation(e.target.value)}><option value="chords">Chords</option><option value="numbers">Nashville numbers</option></select></label><label className="flex gap-2 items-center">Chord size <input type="range" min="0.55" max="1.2" step="0.05" value={chordScale} disabled={isPlaying||scrollPaused||isCountingIn||editMode} onChange={e=>setChordScale(Number(e.target.value))}/></label></>}
          </div>

          {/* Font Size Settings */}
          <div className="mb-4 pt-4 border-t border-zinc-800">
            <label className="block text-sm font-oswald uppercase tracking-wider text-zinc-400 mb-3">
              Font Size
            </label>

            <div className="grid grid-cols-2 gap-2">
              {[
                { value: 'small', label: 'Small', sample: 'Aa' },
                { value: 'medium', label: 'Medium', sample: 'Aa' },
                { value: 'large', label: 'Large', sample: 'Aa' },
                { value: 'xlarge', label: 'X-Large', sample: 'Aa' }
              ].map(size => (
                <button
                  key={size.value}
                  data-testid={`font-size-${size.value}`}
                  onClick={() => setFontSize(size.value)}
                  className={`p-3 rounded-none border-2 transition-all ${
                    fontSize === size.value
                      ? 'border-yellow-400 bg-yellow-400/10'
                      : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                  }`}
                >
                  <div className={`font-bold text-white mb-1 ${
                    size.value === 'small' ? 'text-sm' :
                    size.value === 'medium' ? 'text-base' :
                    size.value === 'large' ? 'text-lg' : 'text-xl'
                  }`}>
                    {size.sample}
                  </div>
                  <div className="text-xs text-zinc-500">{size.label}</div>
                </button>
              ))}
            </div>
            <div className="text-xs text-zinc-500 mt-2 p-2 bg-zinc-950 border border-zinc-800">
              💡 Adjust for your screen distance and viewing comfort
            </div>
          </div>

          {/* Keyboard Shortcuts */}
          <div className="mt-6 pt-4 border-t border-zinc-800">
            <div className="text-xs font-oswald uppercase tracking-wider text-zinc-500 mb-2">
              Keyboard Shortcuts
            </div>
            <div className="text-xs text-zinc-400 space-y-1">
              <div><kbd className="bg-zinc-800 px-1 rounded">Space</kbd> Play/Pause</div>
              <div><kbd className="bg-zinc-800 px-1 rounded">→</kbd> Next Song</div>
              <div><kbd className="bg-zinc-800 px-1 rounded">←</kbd> Previous Song</div>
              <div><kbd className="bg-zinc-800 px-1 rounded">Home</kbd> Start this song</div>
              <div><kbd className="bg-zinc-800 px-1 rounded">Esc</kbd> Stop this song</div>
              <div><kbd className="bg-zinc-800 px-1 rounded">S</kbd> Settings</div>
            </div>
          </div>

          {/* Touch Gestures */}
          <div className="mt-4 pt-4 border-t border-zinc-800">
            <div className="text-xs font-oswald uppercase tracking-wider text-zinc-500 mb-2">
              Touch Gestures
            </div>
            <div className="text-xs text-zinc-400 space-y-1">
              <div>👈 Swipe Left → Next Song</div>
              <div>👉 Swipe Right → Previous Song</div>
            </div>
          </div>
        </div>
      )}

      {/* Controls - Fixed Bottom */}
      <div
        className={`${stageView||stageLocked?'hidden':''} ${styles.controlsBg} backdrop-blur-sm border-t border-zinc-800 p-2 md:p-4 transition-all duration-300 ${
          showControls ? 'translate-y-0' : 'translate-y-full'
        }`}
        data-testid="teleprompter-controls"
      >
        <div className="max-w-4xl mx-auto">
          {/* Song Navigation - Hidden on mobile when more than 4 songs */}
          <div className="mb-2 md:mb-4 hidden sm:block">
            <div className="text-xs font-oswald uppercase tracking-wider text-zinc-500 mb-2 text-center">
              Song Order (Drag to Reorder)
            </div>
            <div className={`flex gap-2 pb-2 ${orientStyles.songNav}`}>
              {songs.map((song, index) => (
                <button
                  key={`${song.id}-${index}`}
                  data-testid={`skip-to-song-${index}`}
                  draggable
                  onDragStart={(e) => handleSongDragStart(e, index)}
                  onDragOver={handleSongDragOver}
                  onDrop={(e) => handleSongDrop(e, index)}
                  onClick={() => skipTo(index)}
                  className={`flex-shrink-0 px-4 py-2 rounded-none font-oswald uppercase text-xs border-2 transition-all cursor-move ${
                    index === currentIndex
                      ? 'bg-yellow-400 text-black border-yellow-400'
                      : 'bg-zinc-800 text-zinc-400 border-zinc-700 hover:border-zinc-600'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <GripVertical size={12} strokeWidth={1.5} />
                    <span>{index + 1}. {song.name}</span>
                    {trackOf(song) && practiceMode && (
                      <Music size={12} className={index === currentIndex ? 'text-black' : 'text-green-500'} />
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Audio Player - Practice Mode */}
          {practiceMode && (
            <div className="mb-4 p-3 bg-zinc-950/80 border border-zinc-800 rounded-none">
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <Music size={18} className={trackOf(currentSong) ? 'text-green-500' : 'text-zinc-600'} />
                  <span className="text-xs font-oswald uppercase text-zinc-400">Practice Mode</span>
                </div>

                {trackOf(currentSong) === 'file' ? (
                  <>
                    <audio
                      ref={audioRef}
                      src={`${API}/audio/${encodeURIComponent(currentSong.audio_file)}`}
                      onError={() => {
                        const id = currentSong.id;
                        setMissingAudio(old => ({ ...old, [id]: true }));
                        if (!youtubeIdFromUrl(currentSong.source_url)) toast.error(`"${currentSong.name}": the recording could not be loaded. Fix it on the song's Audio tab.`);
                      }}
                      muted={audioMuted}
                      onEnded={() => {
                        // Auto-advance to next song when audio ends
                        if (currentIndex < songs.length - 1) {
                          next();
                        }
                      }}
                      className="hidden"
                    />
                    <div className="flex-1 flex items-center gap-3">
                      <span className="text-xs text-green-500 font-mono">♪ Track loaded</span>
                    </div>
                    <button
                      data-testid="audio-mute-toggle"
                      onClick={() => setAudioMuted(!audioMuted)}
                      className={`p-2 rounded-none transition-colors ${
                        audioMuted ? 'text-red-500 bg-red-500/10' : 'text-zinc-400 hover:text-white'
                      }`}
                      title={audioMuted ? 'Unmute' : 'Mute'}
                    >
                      {audioMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                  </>
                ) : trackOf(currentSong) === 'link' ? (
                  <>
                    <YouTubeTrack
                      key={currentSong.id}
                      ref={audioRef}
                      videoId={youtubeIdFromUrl(currentSong.source_url)}
                      title={`${currentSong.name} on YouTube`}
                      muted={audioMuted}
                      onEnded={() => { if (currentIndex < songs.length - 1) next(); }}
                      onError={(why) => toast.error(`"${currentSong.name}": ${why}`, { duration: 10000 })}
                    />
                    <div className="flex-1 flex items-center gap-3">
                      <span className="text-xs text-green-500 font-mono">♪ Playing from YouTube (needs internet)</span>
                    </div>
                    <button
                      onClick={() => setAudioMuted(!audioMuted)}
                      className={`p-2 rounded-none transition-colors ${audioMuted ? 'text-red-500 bg-red-500/10' : 'text-zinc-400 hover:text-white'}`}
                      title={audioMuted ? 'Unmute' : 'Mute'}
                    >
                      {audioMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                  </>
                ) : (
                  <div className="flex-1 text-xs text-zinc-500 font-mono">
                    No practice track. Add a recording or YouTube link on the song's Audio tab.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Mobile Song Counter */}
          <div className="sm:hidden text-center mb-2">
            <span className="text-xs font-oswald uppercase text-zinc-500">
              Song {currentIndex + 1} of {songs.length}
            </span>
          </div>

          {/* Main Controls - Mobile optimized with larger touch targets */}
          <div className="flex items-center justify-center gap-2 md:gap-4">
            <button
              data-testid="teleprompter-start"
              onClick={start}
              disabled={isPlaying && currentIndex === 0}
              className="hidden md:flex rounded-none font-oswald uppercase tracking-wider font-bold bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95 border-2 border-transparent px-6 py-3 items-center justify-center gap-2"
            >
              <Play size={20} strokeWidth={2.5} />
              Start
            </button>

            <button
              data-testid="teleprompter-prev"
              onClick={previous}
              disabled={currentIndex === 0}
              className="rounded-lg md:rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95 border-2 border-zinc-700 px-4 md:px-6 py-3 md:py-3 flex items-center justify-center gap-1 md:gap-2 min-w-[60px] md:min-w-0"
            >
              <ChevronLeft size={24} className="md:w-5 md:h-5" strokeWidth={1.5} />
              <span className="hidden md:inline">Prev</span>
            </button>

            <button
              data-testid="teleprompter-play-pause"
              onClick={togglePlayPause}
              className="rounded-lg md:rounded-none font-oswald uppercase tracking-wider font-bold bg-amber-400 text-black hover:bg-amber-500 transition-all active:scale-95 border-2 border-transparent px-6 md:px-8 py-4 md:py-3 flex items-center justify-center gap-2 min-w-[100px] md:min-w-0"
            >
              {isPlaying ? (
                <>
                  <Pause size={24} className="md:w-5 md:h-5" strokeWidth={2.5} />
                  <span className="hidden sm:inline">Pause</span>
                </>
              ) : (
                <>
                  <Play size={24} className="md:w-5 md:h-5" strokeWidth={2.5} />
                  <span className="hidden sm:inline">Play</span>
                </>
              )}
            </button>

            <button
              data-testid="teleprompter-next"
              onClick={next}
              disabled={currentIndex === songs.length - 1}
              className="rounded-lg md:rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all active:scale-95 border-2 border-zinc-700 px-4 md:px-6 py-3 md:py-3 flex items-center justify-center gap-1 md:gap-2 min-w-[60px] md:min-w-0"
            >
              <span className="hidden md:inline">Next</span>
              <ChevronRight size={24} className="md:w-5 md:h-5" strokeWidth={1.5} />
            </button>

            <button
              data-testid="teleprompter-stop"
              onClick={stop}
              className="hidden md:flex rounded-none font-oswald uppercase tracking-wider font-bold bg-red-600 text-white hover:bg-red-700 transition-all active:scale-95 border-2 border-transparent px-6 py-3 items-center justify-center gap-2"
            >
              <Square size={20} strokeWidth={2.5} />
              Stop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
