<script>
  // Inline fixture: 8 bars x 3 notes as [string, fret]; slot = position within the bar.
  const FIXTURE = [
    [[0, 3], [2, 1], [4, 0]],
    [[1, 5], [3, 2], [5, 0]],
    [[5, 1], [3, 3], [1, 0]],
    [[0, 2], [2, 4], [4, 1]],
    [[2, 0], [4, 3], [0, 5]],
    [[1, 1], [5, 4], [3, 2]],
    [[4, 0], [2, 2], [0, 3]],
    [[3, 1], [1, 4], [5, 0]],
  ];
  const STRINGS = 6, BARS = 8, X0 = 40, BAR_W = 110;
  const barX = (b) => X0 + b * BAR_W;
  const strY = (s) => 40 + s * 24;
  const NOTES = FIXTURE.flatMap((bar, b) =>
    bar.map(([str, fret], slot) => ({
      i: b * 3 + slot, bar: b, str, fret,
      x: barX(b) + 28 + slot * 30, y: strY(str),
    })),
  );
  const LINES = [
    ...Array.from({ length: STRINGS }, (_, s) => ({ x1: X0, y1: strY(s), x2: 920, y2: strY(s) })),
    ...Array.from({ length: BARS + 1 }, (_, b) => ({ x1: barX(b), y1: 30, x2: barX(b), y2: 170 })),
  ];
  const clamp = (v) => Math.max(0, Math.min(24, v));
  const nearestOnString = (from, target) => {
    let best = -1, dist = Infinity;
    for (const n of NOTES) {
      if (n.str === target) { const d = Math.abs(n.x - from.x); if (d < dist) { dist = d; best = n.i; } }
    }
    return best;
  };

  let frets = $state(NOTES.map((n) => n.fret));
  let sel = $state(0);
  let menu = $state(null); // {x, y, i} | null
  const cur = $derived(NOTES[sel]);

  const edit = (i, fn) => { frets[i] = fn(frets[i]); };

  function onKey(e) {
    const c = NOTES[sel];
    if (e.key === 'ArrowLeft') sel = Math.max(0, sel - 1);
    else if (e.key === 'ArrowRight') sel = Math.min(NOTES.length - 1, sel + 1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const navDir = e.key === 'ArrowUp' ? -1 : 1;  // toward higher/lower string
      const editDir = e.key === 'ArrowUp' ? 1 : -1;  // up = fret number +1
      if (e.shiftKey) edit(sel, (v) => clamp(v + editDir));
      else {
        const t = c.str + navDir;
        if (t >= 0 && t < STRINGS) { const j = nearestOnString(c, t); if (j >= 0) sel = j; }
      }
    } else if (/^[0-9]$/.test(e.key)) edit(sel, () => +e.key);
    else if (e.key === 'Escape') menu = null;
  }

  $effect(() => {
    const close = () => { menu = null; };
    window.addEventListener('keydown', onKey);
    document.addEventListener('click', close);
    return () => { window.removeEventListener('keydown', onKey); document.removeEventListener('click', close); };
  });
</script>

<div>
  <svg id="tab" width="940" height="200" viewBox="0 0 940 200">
    {#each LINES as l}
      <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke="#333" />
    {/each}
    {#each NOTES as n (n.i)}
      <text
        data-i={n.i} class={n.i === sel ? 'sel' : ''}
        x={n.x} y={n.y + 5} text-anchor="middle"
        onclick={() => { sel = n.i; }}
        oncontextmenu={(e) => { e.preventDefault(); sel = n.i; menu = { x: e.clientX, y: e.clientY, i: n.i }; }}
      >
        {frets[n.i]}
      </text>
    {/each}
  </svg>
  <div id="status">bar {cur.bar + 1} string {cur.str + 1} fret {frets[sel]}</div>
  {#if menu}
    <div id="ctx" style="left: {menu.x}px; top: {menu.y}px">
      <button onclick={() => { edit(menu.i, (v) => clamp(v + 1)); menu = null; }}>Fret +1</button>
      <button onclick={() => { edit(menu.i, (v) => clamp(v - 1)); menu = null; }}>Fret -1</button>
    </div>
  {/if}
</div>
