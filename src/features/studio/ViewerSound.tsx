/**
 * A sound in the viewer: its wave, its peaks computed once from the file and drawn crisp at the
 * screen's own pixels; a playhead that moves with what is heard; a press or a drag on the wave
 * puts it there; Play and stop, loop, its length and where it is in the editor's time; its
 * channels, rate and bits as the file says them. It is heard through the editor's own sound
 * (the webview's), decoded from the game's file: the engine plays no sound for the editor and
 * keeps no loop points (music loops the whole file). Nothing is heard until Play.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import clsx from "clsx";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { sizeText } from "./gameFiles";
import {
  clockOf,
  heldAt,
  hold,
  peaksAt,
  play,
  seek,
  soundAt,
  soundFacts,
  timeOf,
  wavePeaks,
  type Clock,
} from "./viewerClock";
import type { Shown } from "./AssetViewer";
import surface from "./Surface.module.css";
import loopLook from "./LoopButton.module.css";
import look from "./Viewer.module.css";

/** How many columns of peaks a sound is read into, once; any width is drawn from them. */
const COLUMNS = 4096;

interface Heard {
  buffer: AudioBuffer;
  peaks: { low: Float32Array; high: Float32Array };
  bytes: number;
  facts: ReturnType<typeof soundFacts>;
}

function bytesOf(url: string): Uint8Array {
  const b64 = url.slice(url.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const audioContext = (): AudioContext => {
  const Context =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Context();
};

/** The sound's file, read and decoded once: from the engine's door to the game's sounds, else from the disk. */
async function readSound(path: string, full: string): Promise<Heard | "unread"> {
  const url = await call(commands.engineSound(path)).catch(() => null);
  let bytes: Uint8Array | null = url ? bytesOf(url) : null;
  if (!bytes) {
    const range = await call(commands.fsReadRange(full, 0, 1 << 20)).catch(() => null);
    bytes = range && range.total <= 1 << 20 ? bytesOf(`,${range.data}`) : null;
  }
  if (!bytes) return "unread";
  // Decoded by a context that never plays: the one that plays is made on Play.
  const context = new OfflineAudioContext(1, 1, 44100);
  const buffer = await context.decodeAudioData(bytes.slice().buffer).catch(() => null);
  if (!buffer) return "unread";
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return {
    buffer,
    peaks: wavePeaks(channels, Math.min(COLUMNS, buffer.length)),
    bytes: bytes.length,
    facts: soundFacts(bytes),
  };
}

export function ViewerSound({ path, full, shown }: { path: string; full: string; shown: Shown }) {
  const tx = useTx();
  const [heard, setHeard] = useState<Heard | "unread" | null>(null);
  const [clock, setClock] = useState<Clock>(heldAt());
  const [loop, setLoop] = useState(false);
  const wave = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const lit = useRef<HTMLCanvasElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const out = useRef<{ context: AudioContext; source: AudioBufferSourceNode | null } | null>(null);
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const length = heard && heard !== "unread" ? heard.buffer.duration : 0;

  useEffect(() => {
    let current = true;
    void readSound(path, full).then((got) => current && setHeard(got));
    return () => {
      current = false;
      stopSource();
      void out.current?.context.close().catch(() => undefined);
      out.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, full]);

  function stopSource() {
    const playing = out.current?.source;
    if (!playing) return;
    playing.onended = null;
    try {
      playing.stop();
    } catch {
      // Already over.
    }
    out.current!.source = null;
  }

  /** Heard from `from` seconds on, from now. */
  function start(from: number) {
    if (!heard || heard === "unread") return;
    stopSource();
    if (!out.current) out.current = { context: audioContext(), source: null };
    const { context } = out.current;
    void context.resume().catch(() => undefined);
    const source = context.createBufferSource();
    source.buffer = heard.buffer;
    source.loop = loop;
    source.connect(context.destination);
    source.onended = () => {
      if (out.current?.source === source) out.current.source = null;
    };
    source.start(0, Math.min(from, Math.max(0, length - 1e-4)));
    out.current.source = source;
  }

  const playing = clock.at !== null;
  const ended = useRef(() => {});
  ended.current = () => {
    stopSource();
    setClock(heldAt(length));
  };
  const toggle = () => {
    const wall = performance.now();
    if (playing) {
      stopSource();
      setClock(hold(clock, wall));
      return;
    }
    const at = soundAt(timeOf(clock, wall), length, loop);
    const from = at.over || at.at >= length ? 0 : at.at;
    start(from);
    setClock(play(heldAt(from), wall));
  };
  useEffect(() => {
    shown.play(heard && heard !== "unread" ? toggle : null);
  });

  // Loop turned on or off while playing: heard on from where it is, the new way.
  const toggleLoop = () => {
    const next = !loop;
    const wall = performance.now();
    setClock(seek(clock, soundAt(timeOf(clock, wall), length, loop).at, wall));
    setLoop(next);
    if (out.current?.source) out.current.source.loop = next;
  };

  // The head line: length, channels, rate, bits, size.
  useEffect(() => {
    if (!heard) return shown.say(null);
    if (heard === "unread") return shown.say(tx("The editor cannot read this sound."));
    const { channels, rate, bits, format } = heard.facts;
    const ch = channels ?? heard.buffer.numberOfChannels;
    shown.say(
      [
        clockOf(heard.buffer.duration),
        ch === 1 ? tx("1 channel") : tx`${ch} channels`,
        rate !== null ? `${rate.toLocaleString("en-US")} Hz` : null,
        bits !== null ? tx`${bits} bit` : null,
        format,
        sizeText(heard.bytes),
      ]
        .filter(Boolean)
        .join(" · "),
    );
  });

  // The wave, drawn once a size at the screen's own pixels: unplayed, and over it the played part.
  useLayoutEffect(() => {
    const box = wave.current;
    if (!box || !heard || heard === "unread") return;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(box.clientWidth * ratio));
      const h = Math.max(1, Math.round(box.clientHeight * ratio));
      const columns = peaksAt(heard.peaks, w);
      for (const canvas of box.querySelectorAll("canvas")) {
        canvas.width = w;
        canvas.height = h;
        const g = canvas.getContext("2d");
        if (!g) continue;
        g.clearRect(0, 0, w, h);
        g.fillStyle = getComputedStyle(canvas).color;
        const mid = h / 2;
        const tall = h * 0.46;
        const samples = heard.buffer.getChannelData(0);
        if (samples.length < w * 2) {
          // Under two samples a pixel: the wave itself, a line through each sample, as a column of peaks would break it.
          g.strokeStyle = g.fillStyle;
          g.lineWidth = Math.max(1, ratio);
          g.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const x = (i / Math.max(1, samples.length - 1)) * (w - 1);
            const y = mid - samples[i]! * tall;
            if (i === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          continue;
        }
        for (let x = 0; x < w; x++) {
          const [lo, hi] = columns[x]!;
          const top = Math.floor(mid - hi * tall);
          const bottom = Math.ceil(mid - lo * tall);
          g.fillRect(x, top, 1, Math.max(1, bottom - top));
        }
      }
    };
    draw();
    const watch = typeof ResizeObserver === "function" ? new ResizeObserver(draw) : null;
    watch?.observe(box);
    // A theme changed: the inks are read again.
    const themes = new MutationObserver(draw);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => {
      watch?.disconnect();
      themes.disconnect();
    };
  }, [heard]);

  // The playhead and the time move every frame the screen draws, without drawing the wave again.
  useEffect(() => {
    let frame = 0;
    const place = () => {
      const c = clockRef.current;
      const at = soundAt(timeOf(c, performance.now()), length, loop);
      const share = length > 0 ? at.at / length : 0;
      if (head.current) head.current.style.left = `${share * 100}%`;
      if (lit.current) lit.current.style.clipPath = `inset(0 ${(1 - share) * 100}% 0 0)`;
      if (now.current) now.current.textContent = clockOf(at.at);
      if (wave.current) wave.current.dataset.at = at.at.toFixed(3);
      // The clock is what is heard: at the end of a sound that does not loop, it stops there.
      if (c.at !== null && at.over) return ended.current();
      if (c.at !== null) frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [clock, length, loop]);

  // A press or a drag on the wave puts the playhead there; heard from there while playing.
  const scrub = (e: PointerEvent<HTMLDivElement>) => {
    const box = wave.current;
    if (!box || !length) return;
    const r = box.getBoundingClientRect();
    const to = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * length;
    const wall = performance.now();
    if (playing) start(to);
    setClock(seek(clock, to, wall));
  };

  if (heard === "unread")
    return (
      <div className={look.room} data-room="sound">
        <p className={look.say}>{tx("The editor cannot read this sound.")}</p>
      </div>
    );
  return (
    <>
      <div className={clsx(look.room, look.soundRoom)} data-room="sound">
        <div
          ref={wave}
          className={look.wave}
          role="slider"
          aria-label={tx("Where the sound is")}
          aria-valuemin={0}
          aria-valuemax={Math.round(length * 1000) / 1000}
          aria-valuenow={Math.round(soundAt(timeOf(clock, performance.now()), length, loop).at * 1000) / 1000}
          tabIndex={-1}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
          }}
        >
          <canvas className={look.waveAll} aria-hidden />
          <canvas ref={lit} className={look.waveLit} aria-hidden />
          <div ref={head} className={look.playhead} />
        </div>
      </div>
      <div className={surface.transport}>
        <div className={surface.keys} role="toolbar" aria-label={tx("Sound")}>
          <button
            type="button"
            className={surface.key}
            aria-label={tx("From the start")}
            title={tx("From the start")}
            disabled={!length}
            onClick={() => {
              if (playing) start(0);
              setClock(seek(clock, 0, performance.now()));
            }}
          >
            <Icon name="start" />
          </button>
          <button
            type="button"
            className={clsx(surface.key, surface.keyMain)}
            aria-label={tx(playing ? "Stop" : "Play")}
            title={tx(playing ? "Stop  Space" : "Play  Space")}
            aria-pressed={playing}
            disabled={!length}
            data-testid="viewer-play"
            onClick={toggle}
          >
            {playing ? <Icon name="stop" /> : <Icon name="play" solid />}
          </button>
          <button
            type="button"
            className={clsx(surface.key, loopLook.loop)}
            aria-label={tx("Loop")}
            title={tx("Loop: again from the start when it ends")}
            aria-pressed={loop}
            onClick={toggleLoop}
          >
            <Icon name="loop" />
          </button>
        </div>
        <span className={surface.clock}>
          <span ref={now} className={surface.clockNow} data-testid="viewer-now">
            {clockOf(0)}
          </span>{" "}
          <span className={surface.clockOf}>{tx`of ${clockOf(length)}`}</span>
        </span>
        <span className={look.grow} />
        <span className={look.quiet}>{tx("Heard here by the editor, from the file")}</span>
      </div>
      <div className={look.foot}>
        <span>{tx("Space plays and stops · a press or a drag on the wave puts it there")}</span>
        <span className={look.grow} />
        <span className={look.footPath}>{path}</span>
      </div>
    </>
  );
}
