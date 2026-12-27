// P0.1 spike checks: SVG hit-test toy (click lands on the intended fret number),
// keyboard nav/edit, and the right-click context menu. Real browser via Playwright.
// Usage: node tests/check.mjs preact|svelte   (run `npm run build` first)
//
// Note: after each synthetic input the harness waits for the expected UI state
// (selection class / render flush) before the next input — back-to-back CDP
// input can interleave with framework render timing and is not a fair test of
// the app's logic.
import { preview } from 'vite';
import { chromium } from 'playwright';

const which = process.argv[2];
if (!['preact', 'svelte'].includes(which)) {
  console.error('usage: node tests/check.mjs preact|svelte');
  process.exit(2);
}
const cfg =
  which === 'preact' ? 'vite.preact.config.mjs' : 'vite.svelte.config.mjs';
const port = which === 'preact' ? 4173 : 4174;
const base = `http://127.0.0.1:${port}/`;

// Mirror of the inline fixture/geometry in both apps (fixture must match).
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
const NOTES = FIXTURE.flatMap((bar, b) =>
  bar.map(([str, fret], slot) => ({ i: b * 3 + slot, bar: b, str, fret })),
);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  [${which}] ${name}${detail ? `  (${detail})` : ''}`,
  );
};

const server = await preview({
  configFile: cfg,
  preview: { host: '127.0.0.1', port, strictPort: true },
  logLevel: 'silent',
});
let up = false;
for (let t = 0; t < 100 && !up; t++) {
  try {
    up = (await fetch(base)).ok;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
if (!up) {
  console.error('preview server did not start');
  await server.close();
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });

  // helpers: settle on expected state after each synthetic input
  const waitSel = (i) =>
    page.waitForFunction(
      (n) =>
        document.querySelector('text.sel')?.getAttribute('data-i') ===
        String(n),
      i,
      { timeout: 3000 },
    );
  const clickNote = async (i) => {
    await page.locator(`text[data-i="${i}"]`).click();
    await waitSel(i);
  };
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(70);
  };
  const fretOf = async (i) =>
    (await page.locator(`text[data-i="${i}"]`).textContent()).trim();

  check(
    'renders 24 fret numbers',
    (await page.locator('#tab text').count()) === 24,
  );
  check(
    'renders 15 lines (6 strings + 9 barlines)',
    (await page.locator('#tab line').count()) === 15,
  );

  // SVG hit-test toy: click the centre of a scattered set of notes; the intended
  // note must be the one selected (and no neighbour may be).
  for (const i of [0, 5, 8, 13, 17, 22]) {
    const box = await page.locator(`text[data-i="${i}"]`).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitSel(i);
    const nSel = await page.locator('text.sel').count();
    const sel =
      nSel === 1 ? await page.locator('text.sel').getAttribute('data-i') : null;
    const n = NOTES[i];
    const status = (await page.locator('#status').textContent())
      .replace(/\s+/g, ' ')
      .trim();
    const want = `bar ${n.bar + 1} string ${n.str + 1} fret ${n.fret}`;
    check(
      `hit-test: click lands on note ${i} (bar ${n.bar + 1}, string ${n.str + 1})`,
      sel === String(i) && status === want,
      `sel=${sel} status="${status}"`,
    );
  }

  // Single-fret edit: digit types the value, Shift+arrows increment/decrement, clamped.
  await clickNote(0);
  await press('7');
  check(
    'typing a digit sets the fret',
    (await fretOf(0)) === '7',
    `fret=${await fretOf(0)}`,
  );
  await press('Shift+ArrowUp');
  check(
    'Shift+ArrowUp increments fret',
    (await fretOf(0)) === '8',
    `fret=${await fretOf(0)}`,
  );
  await press('0');
  await press('Shift+ArrowDown');
  check(
    'fret clamped at 0',
    (await fretOf(0)) === '0',
    `fret=${await fretOf(0)}`,
  );

  // Arrow-key navigation.
  await clickNote(2);
  await press('ArrowRight');
  check(
    'ArrowRight moves selection to next note',
    (await page.locator('text.sel').getAttribute('data-i')) === '3',
  );
  await press('ArrowUp');
  const upSel = Number(await page.locator('text.sel').getAttribute('data-i'));
  check(
    'ArrowUp moves to nearest note on the string above',
    NOTES[upSel].str === NOTES[3].str - 1,
    `string ${NOTES[3].str} -> ${NOTES[upSel].str}`,
  );

  // Context menu (ecosystem check: right-click menu per FR-3.2.1/NFR-4).
  await page.locator('text[data-i="5"]').click({ button: 'right' });
  await page.locator('#ctx').waitFor({ state: 'visible', timeout: 3000 });
  check(
    'right-click opens context menu',
    await page.locator('#ctx').isVisible(),
  );
  check(
    'context menu has at least one item',
    (await page.locator('#ctx button').count()) >= 1,
    `${await page.locator('#ctx button').count()} items`,
  );
  const before = Number(await fretOf(5));
  await page.getByRole('button', { name: 'Fret +1' }).click();
  await page.locator('#ctx').waitFor({ state: 'detached', timeout: 3000 });
  const after = Number(await fretOf(5));
  check(
    'menu action mutates the fret',
    after === before + 1,
    `${before} -> ${after}`,
  );
  check('menu closes after action', (await page.locator('#ctx').count()) === 0);
  await page.locator('text[data-i="6"]').click({ button: 'right' });
  await page.locator('#ctx').waitFor({ state: 'visible', timeout: 3000 });
  await press('Escape');
  check('Escape closes the menu', (await page.locator('#ctx').count()) === 0);
} finally {
  await browser.close();
  await server.close();
}

console.log(
  failures === 0
    ? `ALL CHECKS PASSED [${which}]`
    : `${failures} CHECK(S) FAILED [${which}]`,
);
process.exit(failures === 0 ? 0 : 1);
