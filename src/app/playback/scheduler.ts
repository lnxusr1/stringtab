/**
 * Lookahead note scheduler (P4.1; the mini-spec's "two-clock pattern",
 * after Chris Wilson's "A Tale of Two Clocks").
 *
 * The SLOW clock is a timer (default: setInterval at 25 ms) that wakes
 * the scheduler; the FAST clock is the audio clock (injected — the
 * engine feeds AudioContext.currentTime). Each wake-up schedules every
 * event whose fire time lands inside [now, now + LOOKAHEAD_SEC] onto
 * the sink with its exact audio-clock timestamp, so timing survives
 * timer jitter (the browser may fire the interval late; the audio
 * clock does not care).
 *
 * Everything is injectable — clock, sink, timer pair — so the whole
 * transport is unit-testable headlessly: a fake clock advances by hand,
 * `tick()` is public (the timer calls it; tests call it directly), and
 * a recording sink pins exactly what fired when.
 *
 * Looping (P5.3 — the loop flag is a PURE ATTRIBUTE): a pass covers
 * [passStartSec, passEndSec) — the loop region when the flag was
 * ARMED at creation, else the whole song. When the pass end
 * approaches in REAL time (within the lookahead) and every event
 * before it is scheduled, the scheduler evaluates the LIVE flag
 * (readLoopEnabled) AT THE PASS END and only there: ON + a valid
 * region → the next pass starts at the loop start (origin advanced
 * seamlessly); OFF → the run ends — a region pass ending before the
 * song flows seamlessly into the song's end first (loop OFF means no
 * wrapping; the stop is the existing end-of-song path). Toggling the
 * flag mid-play never re-anchors the pass (that was the resync the
 * owner rejected — "the loop button shouldn't reset the playing"):
 * the new flag value takes effect at the next pass end. A pass whose
 * region is shorter than the lookahead can wrap several times per
 * tick — MAX_WRAPS_PER_TICK caps the burst.
 */

import type {
  PlaybackClock,
  PlaybackEvent,
  PlaybackSink,
  PlaybackTimerFactory,
  PlaybackTimerHandle,
} from './types';

/** Schedule this far ahead of the audio clock (s). Judgment call:
 *  ~5 timer wakes of slack — long enough to absorb a dropped timer,
 *  short enough that a document resync stays responsive. */
export const DEFAULT_LOOKAHEAD_SEC = 0.12;
/** Slow-clock wake-up period (ms) — the standard two-clock value. */
export const DEFAULT_TIMER_INTERVAL_MS = 25;
/** Guard against a pathological zero-width loop region spinning the
 *  origin forward inside one tick. */
const MAX_WRAPS_PER_TICK = 64;
/** Time-scale epsilon for the boundary comparisons. */
const EPS = 1e-9;

export interface SchedulerOptions {
  /** The sorted event stream (timeline.ts output). */
  readonly events: readonly PlaybackEvent[];
  readonly clock: PlaybackClock;
  readonly sink: PlaybackSink;
  /** Loop region in timeline seconds (the WRAP TARGET — P5.3: the
   *  region rides the snapshot even when the flag is off, so a
   *  mid-play toggle ON still has its wrap target at the pass end).
   *  null = no region. */
  readonly loopStartSec: number | null;
  readonly loopEndSec: number | null;
  /** Whether the loop flag was ARMED when the run was created:
   *  armed → the pass region IS the loop region; unarmed → the whole
   *  song. P5.3: the flag itself is re-evaluated at pass end (see
   *  readLoopEnabled), so this only decides which region the pass
   *  covers — toggling mid-play never re-anchors the pass.
   *  Default: derived from the region's presence (the legacy
   *  semantics — a valid region means a looping pass). */
  readonly loopArmedAtStart?: boolean;
  /** The LIVE loop flag, evaluated when playback reaches the end of
   *  the current pass (P5.3: "loop is a pure attribute ... only check
   *  when the end of the song or selection is reached"). ON + a valid
   *  region → wrap to the region start; OFF → the run ends at the
   *  song end (a region pass ending before the song flows seamlessly
   *  into the song's end first). Default: always true (the legacy
   *  wrap-at-region-end semantics). */
  readonly readLoopEnabled?: () => boolean;
  /** Timeline end in seconds (the no-loop pass end). */
  readonly timelineEndSec: number;
  readonly onTimelineEnd?: () => void;
  readonly lookaheadSec?: number;
  readonly timerIntervalMs?: number;
  readonly timers?: PlaybackTimerFactory;
}

export interface PlaybackScheduler {
  /** Start the slow clock (and schedule the first window immediately —
   *  a click-to-play should not wait for the first timer wake).
   *  `atSec` re-anchors the pass mid-timeline (the engine's resync
   *  keeps the music position across document edits); clamped into
   *  the current pass. */
  start(atSec?: number): void;
  /** Stop the slow clock; already-scheduled sink events keep their
   *  timestamps (the engine decides what to kill on user stop). */
  stop(): void;
  /** One lookahead pass. Public: the timer drives it in production,
   *  tests drive it by hand. */
  tick(): void;
  isRunning(): boolean;
  /** Current timeline position (playhead) in seconds: pass origin +
   *  elapsed clock since the pass started. NOT clamped to the pass
   *  end — the wrap tick fires on the scheduler horizon (up to one
   *  lookahead early), so the reported position can briefly run past
   *  the pass boundary; follow-up ticket: report the pre-wrap pass
   *  origin until the clock crosses it. The engine's resync reads
   *  this to keep the music position across document edits. */
  playheadSec(): number;
}

/** Index of the first event with timeSec >= t (events are sorted). */
function firstIndexAtOrAfter(
  events: readonly PlaybackEvent[],
  timeSec: number,
): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (events[mid].timeSec < timeSec - EPS) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

export function createScheduler(options: SchedulerOptions): PlaybackScheduler {
  const {
    events,
    clock,
    sink,
    loopStartSec,
    loopEndSec,
    timelineEndSec,
    onTimelineEnd,
  } = options;
  const lookaheadSec = options.lookaheadSec ?? DEFAULT_LOOKAHEAD_SEC;
  const timerIntervalMs = options.timerIntervalMs ?? DEFAULT_TIMER_INTERVAL_MS;
  const timers = options.timers ?? defaultTimers();

  // P5.3: the loop flag is a PURE ATTRIBUTE — the pass region follows
  // the flag's state at CREATION (armed → the region pass), while the
  // flag itself is read at PASS END (readLoopEnabled), never at
  // toggle time.
  const regionValid =
    loopStartSec !== null &&
    loopEndSec !== null &&
    loopEndSec > loopStartSec + EPS;
  const armedAtStart = options.loopArmedAtStart ?? regionValid;
  const looping = armedAtStart && regionValid;
  const readLoopEnabled = options.readLoopEnabled ?? (() => true);

  let running = false;
  let timerHandle: PlaybackTimerHandle | null = null;
  let passStartSec = looping ? (loopStartSec as number) : 0;
  let passEndSec = looping ? (loopEndSec as number) : timelineEndSec;
  let passOriginSec = 0;
  /** The current pass covers the loop REGION (vs the whole song or an
   *  extended tail): only a region pass can extend into the song end
   *  when the flag is off at its end (P5.3). */
  let passCoversLoopRegion = looping;
  let nextIndex = firstIndexAtOrAfter(events, passStartSec);

  /** Schedule every event of the current pass whose fire time is
   *  inside the lookahead horizon. Returns true when it scheduled
   *  anything. */
  function scheduleWithinHorizon(horizon: number): boolean {
    let scheduled = false;
    while (nextIndex < events.length) {
      const event = events[nextIndex];
      if (event.timeSec >= passEndSec - EPS) {
        break;
      }
      const fireAt = passOriginSec + (event.timeSec - passStartSec);
      if (fireAt > horizon) {
        break;
      }
      sink.fire(event, fireAt);
      nextIndex += 1;
      scheduled = true;
    }
    return scheduled;
  }

  function tick(): void {
    if (!running) {
      return;
    }
    const now = clock.now();
    const horizon = now + lookaheadSec;

    // The pass end's REAL time: when it approaches, the pass is done
    // scheduling and the next action (wrap / end) is due.
    let passEndClock = passOriginSec + (passEndSec - passStartSec);
    scheduleWithinHorizon(horizon);

    let wraps = 0;
    while (passEndClock <= horizon && wraps < MAX_WRAPS_PER_TICK) {
      // P5.3: the loop flag is evaluated HERE — at the pass end, and
      // nowhere else. ON + a valid region → wrap. (~120ms decision
      // lead: the flag is read when passEndClock <= horizon — up to
      // DEFAULT_LOOKAHEAD_SEC before the pass truly ends; a toggle
      // inside that already-committed window cannot be honored
      // without the resync we deleted — deliberate.)
      if (regionValid && readLoopEnabled()) {
        // Wrap: the new pass starts exactly when the old one ended
        // (seamless origin — no gap, no drift).
        passOriginSec = passEndClock;
        passStartSec = loopStartSec as number;
        passEndSec = loopEndSec as number;
        passCoversLoopRegion = true;
        nextIndex = firstIndexAtOrAfter(events, passStartSec);
        passEndClock = passOriginSec + (passEndSec - passStartSec);
        scheduleWithinHorizon(horizon);
        wraps += 1;
        // The while condition re-checks `passEndClock <= horizon` —
        // an inner break there would be dead code (P4 review sweep).
        continue;
      }
      // Flag OFF (or no valid region): the run ends at the SONG end.
      // A region pass ending before the song flows seamlessly into
      // the song's end instead — loop OFF means no wrapping, so the
      // music continues to the end and the existing end-of-song path
      // fires at the song end, not mid-song. The extension happens at
      // most once per pass (the extended pass ends AT the song end,
      // so its own end check falls through to the stop).
      if (passCoversLoopRegion && passEndSec < timelineEndSec - EPS) {
        passOriginSec = passEndClock;
        passStartSec = passEndSec;
        passEndSec = timelineEndSec;
        passCoversLoopRegion = false;
        nextIndex = firstIndexAtOrAfter(events, passStartSec);
        passEndClock = passOriginSec + (passEndSec - passStartSec);
        scheduleWithinHorizon(horizon);
        continue;
      }
      running = false;
      clearTimer();
      onTimelineEnd?.();
      return;
    }
  }

  function setTimer(): void {
    if (timerHandle !== null) {
      return;
    }
    timerHandle = timers.setTimer(tick, timerIntervalMs);
  }

  function clearTimer(): void {
    if (timerHandle !== null) {
      timers.clearTimer(timerHandle);
      timerHandle = null;
    }
  }

  return {
    start(atSec?: number) {
      if (running) {
        return;
      }
      running = true;
      // Re-anchor the origin just ahead of the audio clock so the
      // first event is never scheduled in the past.
      passOriginSec = clock.now();
      passStartSec = looping ? (loopStartSec as number) : 0;
      passEndSec = looping ? (loopEndSec as number) : timelineEndSec;
      passCoversLoopRegion = looping;
      if (atSec !== undefined && Number.isFinite(atSec)) {
        // Resync anchor: clamp into the pass (a playhead at/past the
        // end degrades to the pass end — the tick then wraps or
        // reports the end, exactly like a natural pass-out).
        passStartSec = Math.min(
          Math.max(atSec, passStartSec),
          passEndSec - EPS,
        );
      }
      nextIndex = firstIndexAtOrAfter(events, passStartSec);
      setTimer();
      tick();
    },
    stop() {
      running = false;
      clearTimer();
    },
    tick,
    isRunning() {
      return running;
    },
    playheadSec() {
      const elapsed = clock.now() - passOriginSec;
      return passStartSec + Math.max(0, elapsed);
    },
  };
}

function defaultTimers(): PlaybackTimerFactory {
  // The platform handle type re-materializes at this boundary only —
  // the module's handle is opaque (PlaybackTimerHandle = unknown), so
  // test fakes can hand back whatever their registry likes.
  type PlatformTimerHandle = ReturnType<typeof setInterval>;
  return {
    setTimer: (callback, intervalMs) =>
      setInterval(callback, intervalMs) as PlaybackTimerHandle,
    clearTimer: (handle) => clearInterval(handle as PlatformTimerHandle),
  };
}
