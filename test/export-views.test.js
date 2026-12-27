/** Real artifact proof for host circuit exports in every circuit view. */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { startDevServer } from './_dev-server.js';

let server;
let browser;
let page;
const errors = [];

async function bytesOf(download) {
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function exportSpice() {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('bw-circuit-file', {
    detail: { action: 'export' },
  })));
  const picker = page.locator('[data-host-file-command]');
  await picker.waitFor({ state: 'visible' });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    picker.getByRole('button', { name: /SPICE deck/ }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'circuit.cir');
  return bytesOf(download);
}

before(async () => {
  server = await startDevServer('export-views');
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1400, height: 850 }, acceptDownloads: true });
  page.on('pageerror', error => errors.push(String(error)));
});

after(async () => {
  if (browser) await browser.close();
  if (server) server.stop();
});

describe('host export is independent of circuit view', () => {
  it('downloads identical circuit bytes in Realistic, Schematic and Board exactly once', async () => {
    await page.goto(`${server.url}/?examples=none`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /04 Brightness/ }).click();

    let downloads = 0;
    page.on('download', () => { downloads += 1; });
    const artifacts = [];
    for (const view of ['Realistic view', 'Schematic view', 'Board view']) {
      if (view !== 'Realistic view') {
        await page.getByLabel(view, { exact: true }).first().click();
      }
      artifacts.push(await exportSpice());
    }
    await page.waitForTimeout(250);

    assert.equal(downloads, 3, 'one host command must produce exactly one download in each view');
    assert.ok(artifacts[0].length > 80, 'the proof validates artifact bytes, not menu text');
    assert.match(artifacts[0].toString('utf8'), /^\* BrickWright/m);
    const hashes = artifacts.map(bytes => createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(hashes, [hashes[0], hashes[0], hashes[0]],
      'view state must not alter the circuit document');
    assert.deepEqual(errors, [], `zero page errors required: ${errors.join('; ')}`);
  });
});

// Both ends of this wire are deliberately outside the simulator. The
// schematic must still draw it, including in files saved from the view.
function schematicOnly(signal) {
  return {
    parts: [
      { id: 'J1', kind: 'header', params: { pins: 12 }, x: 100, y: 100 },
      { id: 'U1', kind: 'generic_ic', params: {
        symbol: 'Test:Sensor', pins: ['vdd', 'rst', signal].map(t => ({ t })),
      }, x: 300, y: 100 },
    ],
    wires: [{ from: { part: 'U1', terminal: signal }, to: { part: 'J1', terminal: 'p12' } }],
  };
}

async function openSensor() {
  await page.goto(`${server.url}/?examples=none`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__setCircuitData === 'function');
  await page.evaluate(data => window.__setCircuitData(data), schematicOnly('sda'));
  await page.waitForFunction(() => window.__circuit.resolvedNets.some(n =>
    n.terminals.some(t => t.part === 'U1' && t.terminal === 'sda')));
  assert.deepEqual(await page.evaluate(() => window.__circuit.board.getNets()), []);
  await page.getByLabel('Schematic view', { exact: true }).first().click();
}

async function saveWith(selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return bytesOf(file);
}

it('keeps schematic-only pins on screen and in the SVG, PNG and HTML report', async () => {
  await openSensor();
  const drawing = page.locator('[data-schematic]');
  await drawing.waitFor();
  const pins = await drawing.locator('text').allTextContents();
  assert.ok(pins.includes('sda') && pins.includes('p12'), JSON.stringify(pins));
  const svg = (await saveWith('[data-testid=bw-schematic-save-svg]')).toString();
  assert.match(svg, />sda<\/text>/);
  assert.match(svg, />p12<\/text>/);
  const png = await saveWith('[data-testid=bw-schematic-save-png]');
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  await page.getByLabel('Realistic view', { exact: true }).first().click();
  await page.locator('[data-toolbar-more] > button').first().click();
  await page.locator('[data-design-report-toggle]').click();
  const report = (await saveWith('[data-report-download-btn]')).toString();
  assert.match(report, />sda<\/text>/);
  assert.match(report, />p12<\/text>/);
  assert.deepEqual(errors, []);
});

for (const count of [21, 27]) it(`previews a pending ${count * 2}-pin drawing and saves only the final result`, async () => {
  const last = 'p' + (count - 1);
  await page.goto(`${server.url}/?examples=none`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__setCircuitData === 'function');
  await page.evaluate(count => {
    const NativeWorker = window.Worker;
    window.renders = [];
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        if (!String(url).includes('schematic-worker')) return;
        // Hold the real final drawing so that even a fast runner can
        // inspect the preview. Never supply an invented layout.
        this.addEventListener('message', event => {
          if (event.data.preview) {
            window.renders.push('preview');
            window.replayPreview = this.onmessage.bind(this, event);
          } else if (event.data.projection) {
            event.stopImmediatePropagation();
            window.renders.push('final');
            window.finishDrawing = this.onmessage.bind(this, event);
          }
        });
      }
    };
    const pins = Array.from({length: count}, (_, i) => ({t: 'p' + i}));
    const parts = ['A', 'B'].map((id, i) => ({
      id, kind: 'generic_ic', params: {symbol: 'Test:Socket', pins}, x: 100 + i * 200, y: 120,
    }));
    const wires = pins.map(({t}) => ({from: {part: 'A', terminal: t}, to: {part: 'B', terminal: t}}));
    window.__setCircuitData({parts, wires, fileOnly: true});
  }, count);
  await page.getByLabel('Schematic view', { exact: true }).first().click();
  const preview = page.locator('[data-schematic-preview]');
  await preview.waitFor();
  assert.ok((await preview.locator('text').allTextContents()).includes(last));
  assert.equal(await page.locator('[data-schematic], [data-testid^=bw-schematic-save-]').count(), 0);
  await page.waitForFunction(() => window.finishDrawing);
  assert.deepEqual(await page.evaluate(() => window.renders), ['preview', 'final']);
  await page.evaluate(() => { window.finishDrawing(); window.replayPreview(); });
  await preview.waitFor({state: 'detached'});
  assert.match((await saveWith('[data-testid=bw-schematic-save-svg]')).toString(), new RegExp('>' + last + '</text>'));

  // The report opens from Realistic view and starts a second request.
  await page.getByLabel('Realistic view', { exact: true }).first().click();
  await page.evaluate(() => { window.finishDrawing = null; });
  await page.locator('[data-toolbar-more] > button').first().click();
  await page.locator('[data-design-report-toggle]').click();
  const download = page.locator('[data-report-download-btn]');
  await download.waitFor();
  await page.waitForFunction(() => window.finishDrawing);
  assert.deepEqual(await page.evaluate(() => window.renders), ['preview', 'final', 'preview', 'final']);
  assert.ok(await download.isDisabled());
  await page.evaluate(() => window.finishDrawing());
  assert.match((await saveWith('[data-report-download-btn]')).toString(), new RegExp('>' + last + '</text>'));
  assert.deepEqual(errors, []);
});

it('cancels superseded drawings, keeps the camera local and supports hosts without workers', async () => {
  // Hold the first real result after layout, then try to deliver it late.
  await page.addInitScript(() => {
    window.jobs = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        if (!String(url).includes('schematic-worker')) return;
        const job = { stopped: false };
        window.jobs.push(job);
        const stop = this.terminate.bind(this);
        this.terminate = () => { job.stopped = true; stop(); };
        this.addEventListener('message', event => {
          if (event.data.preview) {
            if (job === window.jobs[0]) {
              event.stopImmediatePropagation();
              window.releasePreview = this.onmessage.bind(this, event);
            }
            return;
          }
          job.done = true;
          if (job === window.jobs[0]) {
            event.stopImmediatePropagation();
            window.releaseDrawing = this.onmessage.bind(this, event);
          }
        });
      }
    };
  });
  await openSensor();
  await page.waitForFunction(() => window.releaseDrawing);
  assert.equal(await page.locator('[data-testid=bw-schematic-save-svg]').count(), 0);
  await page.evaluate(data => window.__setCircuitData(data), schematicOnly('scl'));
  const drawing = page.locator('[data-schematic]');
  await drawing.waitFor();
  await page.evaluate(() => { window.releaseDrawing(); window.releasePreview(); });
  await drawing.dblclick();
  const pins = await drawing.locator('text').allTextContents();
  assert.ok(pins.includes('scl') && !pins.includes('sda'), JSON.stringify(pins));
  const svg = await saveWith('[data-testid=bw-schematic-save-svg]');
  assert.match(svg.toString(), />scl<\/text>/);
  assert.deepEqual(await page.evaluate(() => window.jobs), [
    { stopped: true, done: true }, { stopped: true, done: true },
  ]);
  await page.evaluate(data => {
    window.Worker = undefined;
    window.__setCircuitData(data);
  }, schematicOnly('miso'));
  await drawing.getByText('miso', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});
