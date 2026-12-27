import { useEffect, useRef, useState } from 'preact/hooks';
import { render } from 'preact';

// Inline fixture: 8 bars x 3 notes as [string, fret]; slot = position within the bar.
const FIXTURE = [
  [
    [0, 3],
    [2, 1],
    [4, 0],
  ],
  [
    [1, 5],
    [3, 2],
    [5, 0],
  ],
  [
    [5, 1],
    [3, 3],
    [1, 0],
  ],
  [
    [0, 2],
    [2, 4],
    [4, 1],
  ],
  [
    [2, 0],
    [4, 3],
    [0, 5],
  ],
  [
    [1, 1],
    [5, 4],
    [3, 2],
  ],
  [
    [4, 0],
    [2, 2],
    [0, 3],
  ],
  [
    [3, 1],
    [1, 4],
    [5, 0],
  ],
];
const STRINGS = 6,
  BARS = 8,
  X0 = 40,
  BAR_W = 110;
const barX = (b) => X0 + b * BAR_W;
const strY = (s) => 40 + s * 24;
const NOTES = FIXTURE.flatMap((bar, b) =>
  bar.map(([str, fret], slot) => ({
    i: b * 3 + slot,
    bar: b,
    str,
    fret,
    x: barX(b) + 28 + slot * 30,
    y: strY(str),
  })),
);
const clamp = (v) => Math.max(0, Math.min(24, v));
const nearestOnString = (from, target) => {
  let best = -1,
    dist = Infinity;
  for (const n of NOTES) {
    if (n.str === target) {
      const d = Math.abs(n.x - from.x);
      if (d < dist) {
        dist = d;
        best = n.i;
      }
    }
  }
  return best;
};

function App() {
  const [frets, setFrets] = useState(NOTES.map((n) => n.fret));
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState(null); // {x, y, i} | null
  // The keydown listener registers once; the selection is read through this ref,
  // updated eagerly on every change, so a fast click->keypress can never observe
  // a stale selection (useEffect re-registration is deferred by a frame).
  const selRef = useRef(0);
  const select = (i) => {
    selRef.current = i;
    setSel(i);
  };
  const edit = (i, fn) =>
    setFrets((f) => f.map((v, k) => (k === i ? fn(v) : v)));

  useEffect(() => {
    const onKey = (e) => {
      const s = selRef.current;
      const cur = NOTES[s];
      if (e.key === 'ArrowLeft') select(Math.max(0, s - 1));
      else if (e.key === 'ArrowRight')
        select(Math.min(NOTES.length - 1, s + 1));
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const navDir = e.key === 'ArrowUp' ? -1 : 1; // toward higher/lower string
        const editDir = e.key === 'ArrowUp' ? 1 : -1; // up = fret number +1
        if (e.shiftKey) edit(s, (v) => clamp(v + editDir));
        else {
          const t = cur.str + navDir;
          if (t >= 0 && t < STRINGS) {
            const j = nearestOnString(cur, t);
            if (j >= 0) select(j);
          }
        }
      } else if (/^[0-9]$/.test(e.key)) edit(s, () => +e.key);
      else if (e.key === 'Escape') setMenu(null);
    };
    const close = () => setMenu(null);
    window.addEventListener('keydown', onKey);
    document.addEventListener('click', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('click', close);
    };
  }, []);

  const cur = NOTES[sel];
  return (
    <div>
      <svg id="tab" width="940" height="200" viewBox="0 0 940 200">
        {Array.from({ length: STRINGS }, (_, s) => (
          <line x1={X0} y1={strY(s)} x2="920" y2={strY(s)} stroke="#333" />
        ))}
        {Array.from({ length: BARS + 1 }, (_, b) => (
          <line x1={barX(b)} y1="30" x2={barX(b)} y2="170" stroke="#333" />
        ))}
        {NOTES.map((n) => (
          <text
            key={n.i}
            data-i={n.i}
            class={n.i === sel ? 'sel' : ''}
            x={n.x}
            y={n.y + 5}
            text-anchor="middle"
            onClick={() => select(n.i)}
            onContextMenu={(e) => {
              e.preventDefault();
              select(n.i);
              setMenu({ x: e.clientX, y: e.clientY, i: n.i });
            }}
          >
            {frets[n.i]}
          </text>
        ))}
      </svg>
      <div id="status">
        bar {cur.bar + 1} string {cur.str + 1} fret {frets[sel]}
      </div>
      {menu && (
        <div id="ctx" style={{ left: menu.x + 'px', top: menu.y + 'px' }}>
          <button
            onClick={() => {
              edit(menu.i, (v) => clamp(v + 1));
              setMenu(null);
            }}
          >
            Fret +1
          </button>
          <button
            onClick={() => {
              edit(menu.i, (v) => clamp(v - 1));
              setMenu(null);
            }}
          >
            Fret -1
          </button>
        </div>
      )}
    </div>
  );
}

render(<App />, document.getElementById('app'));
