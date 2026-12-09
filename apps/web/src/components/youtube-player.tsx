'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Subtitles, Maximize, Minimize, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';

/**
 * A YouTube lesson player with our own controls and no YouTube chrome.
 *
 * YouTube's embed always shows its title, channel, logo, "Watch on YouTube"
 * and a "More videos" panel when paused. None of that is clickable or visible
 * here:
 *  - the embed runs with `controls=0`, so YouTube draws no control bar or logo;
 *  - a transparent layer sits over the iframe, so nothing inside it can be
 *    hovered or clicked (no title bar on hover, no outbound links);
 *  - whenever the video is not playing (before start, paused, ended) a cover
 *    hides the frame, which is when YouTube shows its title, "More videos"
 *    and end-screen suggestions.
 * Captions are drawn by YouTube inside the frame; with the pause panel
 * covered they no longer collide with it.
 */

type YTPlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  loadModule(name: string): void;
  unloadModule(name: string): void;
  setOption(module: string, option: string, value: unknown): void;
  destroy(): void;
};

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: unknown) => YTPlayer; PlayerState: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error('Could not load the YouTube player')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const MIN_FRAME_WIDTH = 720;
/** Extra frame height above and below the visible area, as a share of it. */
const CROP_MARGIN = 0.25;
const PLAYING = 1;
const BUFFERING = 3;
const ENDED = 0;

function clock(total: number): string {
  const s = Math.max(0, Math.floor(total || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export interface YouTubePlayerProps {
  videoId: string;
  title: string;
  /** Seconds to start from (resume position). */
  startAt?: number;
  /** Called once with the video's real length. */
  onDuration?: (seconds: number) => void;
  /** Called about every half second while playing. */
  onProgress?: (current: number, duration: number) => void;
  onEnded?: () => void;
}

export default function YouTubePlayer({ videoId, title, startAt = 0, onDuration, onProgress, onEnded }: YouTubePlayerProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const cbRef = useRef({ onDuration, onProgress, onEnded });
  cbRef.current = { onDuration, onProgress, onEnded };

  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState(-1);
  const [started, setStarted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  // Below ~640px wide YouTube switches to its small-screen layout, which shows
  // its title, logo and play button even with controls=0. So the frame is
  // always laid out at least this wide and scaled down to fit.
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setReady(false); setFailed(false); setState(-1); setStarted(false); setCurrent(0); setDuration(0);
    loadYouTubeApi()
      .then(() => {
        if (cancelled || !mountRef.current || !window.YT) return;
        const el = document.createElement('div');
        mountRef.current.innerHTML = '';
        mountRef.current.appendChild(el);
        playerRef.current = new window.YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            modestbranding: 1,
            iv_load_policy: 3,
            playsinline: 1,
            cc_load_policy: 0,
            start: Math.floor(startAt) || undefined,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (cancelled) return;
              setReady(true);
              const d = playerRef.current?.getDuration() ?? 0;
              if (d > 0) { setDuration(d); cbRef.current.onDuration?.(d); }
            },
            onStateChange: (e: { data: number }) => {
              if (cancelled) return;
              setState(e.data);
              if (e.data === PLAYING) {
                setStarted(true);
                const d = playerRef.current?.getDuration() ?? 0;
                if (d > 0) { setDuration(d); cbRef.current.onDuration?.(d); }
              }
              if (e.data === ENDED) cbRef.current.onEnded?.();
            },
            onError: () => { if (!cancelled) setFailed(true); },
          },
        });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      try { playerRef.current?.destroy(); } catch { /* already gone */ }
      playerRef.current = null;
    };
  }, [videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll the position while playing (the IFrame API has no timeupdate event).
  useEffect(() => {
    if (state !== PLAYING) return;
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      const t = p.getCurrentTime();
      const d = p.getDuration();
      setCurrent(t);
      if (d > 0) setDuration(d);
      cbRef.current.onProgress?.(t, d);
    }, 500);
    return () => window.clearInterval(id);
  }, [state]);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const playing = state === PLAYING || state === BUFFERING;
  const ended = state === ENDED;

  const toggle = useCallback(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    if (playing) p.pauseVideo();
    else {
      if (ended) p.seekTo(0, true);
      p.playVideo();
    }
  }, [playing, ended, ready]);

  const seek = (to: number) => {
    const p = playerRef.current;
    if (!p) return;
    p.seekTo(to, true);
    setCurrent(to);
  };

  const toggleMute = () => {
    const p = playerRef.current;
    if (!p) return;
    if (p.isMuted()) { p.unMute(); setMuted(false); } else { p.mute(); setMuted(true); }
  };

  const toggleCaptions = () => {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (captions) p.unloadModule('captions');
      else { p.loadModule('captions'); p.setOption('captions', 'reload', true); }
      setCaptions(!captions);
    } catch { /* captions unavailable for this video */ }
  };

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') seek(Math.min(duration, current + 5));
    else if (e.key === 'ArrowLeft') seek(Math.max(0, current - 5));
    else if (e.key === 'm') toggleMute();
    else if (e.key === 'f') toggleFullscreen();
  };

  const shown = scrub ?? current;
  const pct = duration > 0 ? (shown / duration) * 100 : 0;

  return (
    <div
      ref={wrapRef}
      className="group relative h-full w-full select-none overflow-hidden bg-black"
      tabIndex={0}
      onKeyDown={onKey}
      aria-label={`Video: ${title}`}
    >
      {/* The YouTube frame: never receives the pointer. */}
      <div
        ref={mountRef}
        className="pointer-events-none absolute left-0 top-0 origin-top-left [&>iframe]:h-full [&>iframe]:w-full"
        style={(() => {
          // Laid out at least MIN_FRAME_WIDTH wide (then scaled down), and
          // CROP_MARGIN taller above and below than what is visible: the video
          // keeps filling the visible area, while YouTube's title/channel bar
          // (pinned to the frame's top edge) and logo (bottom edge) land in the
          // clipped margins.
          if (box.w <= 0 || box.h <= 0) return { width: '100%', height: '100%' };
          const scale = box.w < MIN_FRAME_WIDTH ? box.w / MIN_FRAME_WIDTH : 1;
          const w = box.w / scale;
          const h = box.h / scale;
          const pad = h * CROP_MARGIN;
          return { width: w, height: h + pad * 2, top: -pad * scale, transform: `scale(${scale})` };
        })()}
        aria-hidden
      />

      {/* Click layer: play/pause, and blocks every link inside the frame. */}
      <button type="button" className="absolute inset-0 z-10 cursor-pointer bg-transparent" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} />

      {/* Cover whenever not playing — hides YouTube's title, "More videos" and end screen. */}
      {!playing && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-black">
          {!started && !failed && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} alt="" className="absolute inset-0 h-full w-full object-cover opacity-70" />
          )}
          {failed ? (
            <p className="relative px-6 text-center text-sm text-white/80">This video can&apos;t be played. Check the lesson&apos;s video link.</p>
          ) : (
            <span className="relative grid h-16 w-16 place-items-center rounded-full bg-white/90 text-black shadow-lg sm:h-20 sm:w-20">
              {ended ? <RotateCcw className="h-7 w-7" /> : <Play className="ml-1 h-7 w-7 fill-current sm:h-8 sm:w-8" />}
            </span>
          )}
          {started && !failed && <span className="absolute left-4 top-3 max-w-[80%] truncate text-sm font-medium text-white/80">{ended ? 'Finished' : 'Paused'}</span>}
        </div>
      )}

      {/* Our controls */}
      {ready && !failed && (
        <div
          className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-8 transition-opacity sm:px-4 ${
            playing ? 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100' : 'opacity-100'
          }`}
        >
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.5}
            value={shown}
            onChange={(e) => setScrub(Number(e.target.value))}
            onMouseUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
            onTouchEnd={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
            onKeyUp={() => { if (scrub != null) { seek(scrub); setScrub(null); } }}
            className="h-1 w-full cursor-pointer accent-white"
            aria-label="Seek"
            aria-valuetext={`${clock(shown)} of ${clock(duration)} (${Math.round(pct)}%)`}
          />
          <div className="mt-1.5 flex items-center gap-1 text-white sm:gap-2">
            <button type="button" onClick={toggle} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/15" aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
            </button>
            <button type="button" onClick={toggleMute} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/15" aria-label={muted ? 'Unmute' : 'Mute'}>
              {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            <span className="ml-1 text-xs tabular-nums text-white/90 sm:text-[13px]">{clock(shown)} / {clock(duration)}</span>
            <span className="flex-1" />
            <button type="button" onClick={toggleCaptions} className={`grid h-9 w-9 place-items-center rounded-full hover:bg-white/15 ${captions ? 'text-white' : 'text-white/60'}`} aria-label="Captions" aria-pressed={captions}>
              <Subtitles className="h-5 w-5" />
            </button>
            <button type="button" onClick={toggleFullscreen} className="grid h-9 w-9 place-items-center rounded-full hover:bg-white/15" aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}>
              {fullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
