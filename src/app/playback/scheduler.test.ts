/**
 * Scheduler pins (P4.1 exit criteria: the lookahead scheduler with an
 * injectable clock — tempo map → schedule times, loop bounds, no
 * double-fires).
 *
 * The two-clock pattern is tested headlessly: a fake audio clock
 * advances by hand, `tick()` is driven manually (the production timer
 * is injected and never fires on its own), and a recording sink pins
 * exactly which event fired at which audio-clock time.
 */

import { describe, expect, it } from 'vitest';
import {
  createScheduler,
  DEFAULT_LOOKAHEAD_SEC,
  type PlaybackScheduler,
} from './scheduler';
import type { PlaybackEvent, PlaybackSink } from './types';

interface RecordedFire {
  readonly event: PlaybackEvent;
  readonly fireAt: number;
}

function createFakeClock(initial = 0): {
  now(): number;
  advance(seconds: number): void;
  set(seconds: number): void;
} {
  let current = initial;
  return {
    now: () => current,
    advance: (seconds) => {
      current += seconds;
    },
    set: (seconds) => {
      current = seconds;
    },
  };
}

function createRecordingSink(): PlaybackSink & {
  readonly fires: RecordedFire[];
} {
  const fires: RecordedFire[] = [];
  return {
    fires,
    fire: (event, fireAt) => {
      fires.push({ event, fireAt });
    },
  };
}

function createTimerRecorder(): {
  readonly callbacks: Array<() => void>;
  readonly cleared: number;
  setTimer: (callback: () => void, intervalMs: number) => number;
  clearTimer: (handle: number) => void;
} {
  const callbacks: Array<() => void> = [];
  let cleared = 0;
  return {
    callbacks,
    get cleared() {
      return cleared;
    },
    setTimer: (callback) => {
      callbacks.push(callback);
      return callbacks.length;
    },
    clearTimer: () => {
      cleared += 1;
    },
  };
}

function noteEvent(timeSec: number): PlaybackEvent {
  return {
    kind: 'note',
    timeSec,
    durationSec: 0.5,
    midi: 64,
    gain: 0.8,
    trackId: 't',
  };
}

interface SchedulerHarness {
  readonly scheduler: PlaybackScheduler;
  readonly clock: ReturnType<typeof createFakeClock>;
  readonly sink: ReturnType<typeof createRecordingSink>;
  readonly timers: ReturnType<typeof createTimerRecorder>;
}

function createHarness(options: {
  readonly events: readonly PlaybackEvent[];
  readonly loopStartSec?: number | null;
  readonly loopEndSec?: number | null;
  readonly loopArmedAtStart?: boolean;
  readonly readLoopEnabled?: () => boolean;
  readonly timelineEndSec?: number;
  readonly onTimelineEnd?: () => void;
}): SchedulerHarness {
  const clock = createFakeClock();
  const sink = createRecordingSink();
  const timers = createTimerRecorder();
  const scheduler = createScheduler({
    events: options.events,
    clock,
    sink,
    loopStartSec: options.loopStartSec ?? null,
    loopEndSec: options.loopEndSec ?? null,
    ...(options.loopArmedAtStart !== undefined
      ? { loopArmedAtStart: options.loopArmedAtStart }
      : {}),
    ...(options.readLoopEnabled !== undefined
      ? { readLoopEnabled: options.readLoopEnabled }
      : {}),
    timelineEndSec: options.timelineEndSec ?? 10,
    ...(options.onTimelineEnd !== undefined
      ? { onTimelineEnd: options.onTimelineEnd }
      : {}),
    timers: {
      setTimer: timers.setTimer,
      clearTimer: timers.clearTimer,
    },
  });
  return { scheduler, clock, sink, timers };
}

describe('createScheduler — lookahead scheduling', () => {
  it('schedules the first window immediately on start (no timer wait)', () => {
    // GIVEN events at 0 / 0.5 / 1.0 s and a clock at 0:
    const harness = createHarness({
      events: [noteEvent(0), noteEvent(0.5), noteEvent(1)],
      timelineEndSec: 2,
    });

    // WHEN the scheduler starts,
    harness.scheduler.start();

    // THEN the event inside the lookahead window fires at exactly
    // its timeline time (the audio clock is at 0, lead 0), the rest
    // wait, and the slow clock (timer) was armed:
    expect(harness.sink.fires).toHaveLength(1);
    expect(harness.sink.fires[0].fireAt).toBe(0);
    expect(harness.timers.callbacks).toHaveLength(1);
  });

  it('fires each event exactly once at its exact time as the clock advances', () => {
    // GIVEN the 0/0.5/1.0 events:
    const harness = createHarness({
      events: [noteEvent(0), noteEvent(0.5), noteEvent(1)],
      timelineEndSec: 2,
    });
    harness.scheduler.start();

    // WHEN the clock walks the timeline wake by wake,
    harness.clock.advance(0.4);
    harness.scheduler.tick();
    harness.clock.advance(0.4);
    harness.scheduler.tick();
    harness.clock.advance(0.4);
    harness.scheduler.tick();

    // THEN all three fired once each, at 0 / 0.5 / 1.0 (timer
    // jitter never touches the fire times):
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([0, 0.5, 1]);
    expect(harness.sink.fires).toHaveLength(3);
  });

  it('does not schedule beyond the lookahead horizon', () => {
    // GIVEN an event 0.5 s out and a clock at 0:
    const harness = createHarness({
      events: [noteEvent(0.5)],
      timelineEndSec: 2,
    });

    // WHEN the scheduler starts (horizon = 0.12 s),
    harness.scheduler.start();

    // THEN nothing fired yet — the event is still beyond the
    // lookahead window:
    expect(harness.sink.fires).toHaveLength(0);

    // WHEN the clock crosses 0.5 - lookahead,
    harness.clock.set(0.4);
    harness.scheduler.tick();

    // THEN it fires at 0.5:
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([0.5]);
  });

  it('stops at the timeline end and reports it (no loop)', () => {
    // GIVEN one event at 0 and a 1 s timeline:
    let ended = 0;
    const harness = createHarness({
      events: [noteEvent(0)],
      timelineEndSec: 1,
      onTimelineEnd: () => {
        ended += 1;
      },
    });
    harness.scheduler.start();

    // WHEN the clock reaches the end's lookahead window,
    harness.clock.set(1 - DEFAULT_LOOKAHEAD_SEC);
    harness.scheduler.tick();

    // THEN the scheduler stopped itself, reported the end exactly
    // once, and cleared the slow clock:
    expect(ended).toBe(1);
    expect(harness.scheduler.isRunning()).toBe(false);
    expect(harness.timers.cleared).toBe(1);

    // WHEN it ticks again (a late timer wake),
    harness.scheduler.tick();

    // THEN nothing repeats:
    expect(ended).toBe(1);
  });

  it('start(atSec) resumes mid-timeline, skipping earlier events', () => {
    // GIVEN events at 0 / 0.5 / 1.0:
    const harness = createHarness({
      events: [noteEvent(0), noteEvent(0.5), noteEvent(1)],
      timelineEndSec: 2,
    });

    // WHEN the scheduler starts anchored at 0.6 s,
    harness.scheduler.start(0.6);

    // THEN the playhead reads the anchor, earlier events are
    // skipped, and the 1.0 event fires 0.4 s later (the anchor maps
    // timeline 0.6 to "now"):
    expect(harness.scheduler.playheadSec()).toBeCloseTo(0.6, 10);
    harness.clock.advance(0.5);
    harness.scheduler.tick();
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([0.4]);
  });

  it('reports the playhead as pass start plus elapsed time', () => {
    // GIVEN a running scheduler:
    const harness = createHarness({
      events: [noteEvent(0)],
      timelineEndSec: 10,
    });
    harness.scheduler.start();

    // WHEN 0.3 s of audio clock pass,
    harness.clock.advance(0.3);

    // THEN the playhead is at 0.3 s:
    expect(harness.scheduler.playheadSec()).toBeCloseTo(0.3, 10);
  });

  it('stop() halts the slow clock and further ticks are inert', () => {
    // GIVEN a running scheduler:
    const harness = createHarness({
      events: [noteEvent(0), noteEvent(0.5)],
      timelineEndSec: 2,
    });
    harness.scheduler.start();
    harness.clock.advance(0.4);

    // WHEN it stops,
    harness.scheduler.stop();

    // THEN the timer is cleared and a manual tick fires nothing new
    // (the 0.5 event was inside the window before the stop, but no
    // ADDITIONAL scheduling happens):
    const firesAtStop = harness.sink.fires.length;
    harness.scheduler.tick();
    expect(harness.sink.fires.length).toBe(firesAtStop);
    expect(harness.timers.cleared).toBe(1);
    expect(harness.scheduler.isRunning()).toBe(false);
  });
});

describe('createScheduler — loop bounds', () => {
  it('starts at the loop start, skipping anything before it', () => {
    // GIVEN events at 0 / 0.5 / 1.0 and a loop region [0.5, 1.5):
    const harness = createHarness({
      events: [noteEvent(0), noteEvent(0.5), noteEvent(1)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
    });

    // WHEN the scheduler starts,
    harness.scheduler.start();

    // THEN the event before the region never fires (the playhead
    // sits at the loop start, and the first in-region event fires
    // immediately):
    expect(harness.scheduler.playheadSec()).toBeCloseTo(0.5, 10);
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([0.5]);
  });

  it('anchored start inside a looped region: partial first pass, then full-region wraps', () => {
    // GIVEN the loop [0.5, 1.5) over events 0.5 / 1.0 and an anchored
    // start at 0.6 (review pin: anchored + loop wrap):
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
    });

    // WHEN the scheduler starts anchored INSIDE the region,
    harness.scheduler.start(0.6);

    // THEN the first window is empty (1.0 sits outside the 0.12 s
    // horizon) and the anchored pass opens at 0.6: the pre-anchor
    // 0.5 never fires, 1.0 fires once (audio 0.4):
    expect(harness.sink.fires).toEqual([]);
    harness.clock.advance(0.4);
    harness.scheduler.tick();
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([1]);

    // AND walking past the region end wraps to the FULL region (the
    // origin re-anchors seamlessly — the first pass stays partial):
    harness.clock.advance(1.2);
    harness.scheduler.tick();
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([
      1, 0.5, 1,
    ]);
  });

  it('wraps at the region end and re-fires the region exactly once per pass', () => {
    // GIVEN the loop [0.5, 1.5) over events 0.5 / 1.0:
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
    });
    harness.scheduler.start();

    // WHEN the clock walks past the region end,
    harness.clock.advance(1.2);
    harness.scheduler.tick();
    harness.clock.advance(1.0);
    harness.scheduler.tick();

    // THEN pass 1 fired 0.5 (at 0) and 1.0 (at 0.5); the wrap at
    // pass-end re-fired the region from its start — 0.5 at 1.0,
    // 1.0 at 1.5, 0.5 again at 2.0: every fire time is exact and
    // seamless (no gap, no drift):
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([
      0, 0.5, 1, 1.5, 2,
    ]);
    expect(harness.scheduler.isRunning()).toBe(true);
  });

  it('keeps looping forever — the transport end never fires with loop on', () => {
    // GIVEN a looping scheduler:
    let ended = 0;
    const harness = createHarness({
      events: [noteEvent(0.5)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
      onTimelineEnd: () => {
        ended += 1;
      },
    });
    harness.scheduler.start();

    // WHEN the clock runs well past the timeline end,
    for (let i = 0; i < 5; i += 1) {
      harness.clock.advance(1);
      harness.scheduler.tick();
    }

    // THEN the end never reported and the scheduler is still
    // running (looping is the point):
    expect(ended).toBe(0);
    expect(harness.scheduler.isRunning()).toBe(true);
  });

  it('treats a zero-width region as no loop (defensive)', () => {
    // GIVEN a degenerate region [1, 1]:
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1.5)],
      loopStartSec: 1,
      loopEndSec: 1,
      timelineEndSec: 2,
    });

    // WHEN it starts,
    harness.scheduler.start();

    // THEN the degenerate region collapses to a normal pass from 0
    // (no looping): the clock at 1.9 s schedules both remaining
    // events and the pass runs out like a non-looping one:
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([]);
    harness.clock.set(1.9);
    harness.scheduler.tick();
    expect(harness.sink.fires.map((fire) => fire.fireAt)).toEqual([0.5, 1.5]);
    expect(harness.scheduler.isRunning()).toBe(false);
  });
});

describe('createScheduler — P5.3 pure-attribute loop flag', () => {
  // Owner report: "The loop button shouldn't reset the playing, it
  // should just be an attribute of whether to start back from the
  // beginning ... only check when the end of the song or selection is
  // reached." The flag is evaluated AT the pass end and nowhere else;
  // toggling mid-play never re-anchors the pass.

  it('wraps at the region end while the live flag reads ON', () => {
    // GIVEN a region pass over [0.5, 1.5) with a live flag ON:
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
      readLoopEnabled: () => true,
    });
    harness.scheduler.start();

    // WHEN the clock walks past the region end,
    harness.clock.advance(1.2);
    harness.scheduler.tick();

    // THEN the flag was evaluated at the pass end and the region
    // re-fired from its start (seamless wrap):
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([
      0.5, 1, 0.5,
    ]);
    expect(harness.scheduler.isRunning()).toBe(true);
  });

  it('a mid-pass flag OFF takes effect at the region end: no wrap — the pass flows into the song end and stops there', () => {
    // GIVEN a region pass over [0.5, 1.5) of a 2 s song with an
    // event AFTER the region (1.75) and a live flag that starts ON:
    let loopOn = true;
    let ended = 0;
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1), noteEvent(1.75)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      timelineEndSec: 2,
      readLoopEnabled: () => loopOn,
      onTimelineEnd: () => {
        ended += 1;
      },
    });
    harness.scheduler.start();

    // WHEN the flag flips OFF mid-pass, nothing happens at the
    // toggle itself — the pass keeps running:
    loopOn = false;

    // WHEN the clock walks past the region end, the flag is
    // evaluated HERE: OFF → no wrap; the region pass extends
    // seamlessly into the song end (loop OFF = no wrapping, so the
    // music continues to the end):
    harness.clock.advance(1.2);
    harness.scheduler.tick();
    // The extension's own lookahead already covers the post-region
    // event (fireAt 1.25 ≤ horizon 1.32 — the late fake-clock wake
    // schedules it on the same tick):
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([
      0.5, 1, 1.75,
    ]);
    expect(harness.scheduler.isRunning()).toBe(true);

    // WHEN the clock walks past the extended pass's end (the song
    // end),
    harness.clock.advance(0.4);
    harness.scheduler.tick();

    // THEN the run ends at the song end (the existing end-of-song
    // path — not mid-song):
    expect(ended).toBe(1);
    expect(harness.scheduler.isRunning()).toBe(false);
  });

  it('a mid-pass flag ON takes effect at the pass end: an unarmed whole-song pass wraps to the region start at the song end', () => {
    // GIVEN an UNARMED pass over the whole 2 s song (the region
    // rides the snapshot as the wrap target) with a live flag that
    // starts OFF:
    let loopOn = false;
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1), noteEvent(1.75)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      loopArmedAtStart: false,
      timelineEndSec: 2,
      readLoopEnabled: () => loopOn,
    });
    harness.scheduler.start();

    // THEN the pass covers the whole song from 0 (unarmed — the
    // region is the wrap TARGET, not the pass):
    expect(harness.scheduler.playheadSec()).toBeCloseTo(0, 10);

    // WHEN the flag flips ON mid-pass (nothing happens at the
    // toggle),
    loopOn = true;

    // WHEN the clock walks past the SONG end (the unarmed pass's
    // end), the flag is evaluated HERE: ON → wrap to the region
    // start:
    harness.clock.set(1.9);
    harness.scheduler.tick();
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([
      0.5, 1, 1.75, 0.5,
    ]);
    expect(harness.scheduler.isRunning()).toBe(true);
  });

  it('an unarmed pass with the flag OFF ends at the song end (legacy no-loop parity)', () => {
    // GIVEN an unarmed pass with a live flag that stays OFF:
    let ended = 0;
    const harness = createHarness({
      events: [noteEvent(0.5), noteEvent(1.75)],
      loopStartSec: 0.5,
      loopEndSec: 1.5,
      loopArmedAtStart: false,
      timelineEndSec: 2,
      readLoopEnabled: () => false,
      onTimelineEnd: () => {
        ended += 1;
      },
    });
    harness.scheduler.start();

    // WHEN the clock walks past the song end,
    harness.clock.set(1.9);
    harness.scheduler.tick();

    // THEN both events fired and the run ended at the song end —
    // the region never wraps a flag-off pass:
    expect(harness.sink.fires.map((fire) => fire.event.timeSec)).toEqual([
      0.5, 1.75,
    ]);
    expect(ended).toBe(1);
    expect(harness.scheduler.isRunning()).toBe(false);
  });
});
