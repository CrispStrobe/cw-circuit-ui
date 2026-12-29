import {isBoardEndpoint, wireEndpoint} from './wire-endpoints.js';

export const WIRED_386DX_FIXTURE = 'i80386dx_fixture';

export const WIRED_386DX_MEMORY = 'memory-v1';
export const WIRED_386DX_COM1 = 'com1-echo-v1';
export const WIRED_386DX_IRQ = 'timer-irq-v1';
export const WIRED_386DX_CGA = 'cga-rings-v1';
export const WIRED_386DX_PC = 'pc-v1';
export const WIRED_386DX_VGA_PC = 'pc-vga-v1';

export function isWired386DXPCProfile(profile) {
  return profile === WIRED_386DX_PC || profile === WIRED_386DX_VGA_PC;
}

// Recognize optional IDE and LPT1 fixtures even after renaming in the editor.
export function hasWired386DXHardDisk(parts) {
  return parts.some(part => part.kind === WIRED_386DX_FIXTURE && part.params?.pins?.includes('irq14'));
}

export function hasWired386DXPrinter(parts) {
  return parts.some(part => part.kind === WIRED_386DX_FIXTURE && part.params?.pins?.includes('irq7') &&
    part.params.pins.includes('strobe_n'));
}

export function hasWired386DXNetwork(parts) {
  return parts.some(part => part.kind === WIRED_386DX_FIXTURE &&
    (part.params?.role === 'lan' || part.params?.pins?.includes('lan_irq')));
}

export function wired386DXProfile(parts) {
  return parts.find(part => part?.kind === 'i80386dx_pga')?.params?.wired386dx ?? WIRED_386DX_MEMORY;
}

function boardOptions(profile) {
  if (profile === WIRED_386DX_COM1) return {com1: true};
  if (profile === WIRED_386DX_IRQ) return {pit: true, pic: true, interrupts: true};
  if (profile === WIRED_386DX_CGA) return {cga: true};
  if (isWired386DXPCProfile(profile)) {
    return {
      sramBytes: 0xa0000, ...(profile === WIRED_386DX_VGA_PC ? {vga: true} : {cga: true}),
      com1: true, pit: true, speaker: true, refreshTimer: true, pic: true, interrupts: true,
      atPIC: true, atDMA: true, floppy: true, rtc: true, resetPort: true, keyboard: true, mouse: true,
      openBus: true, npx: true, extendedMemory: true, hardDisk: {image: new Uint8Array(512), cylinders: 1, heads: 1, sectors: 1}
    };
  }
  if (profile === WIRED_386DX_MEMORY) return {};
  throw new Error(`Unknown 386DX lesson profile "${profile}"`);
}

export function isI80386DXLesson(parts) {
  return parts.some(part => part.kind === WIRED_386DX_FIXTURE ||
    (part.kind === 'i80386dx_pga' && Object.hasOwn(part.params ?? {}, 'wired386dx')));
}
const FIXTURES = {
  decode: {label: 'Address decoder', x: 760, y: 430},
  control: {label: 'Bus control', x: 540, y: 50},
  post: {label: 'POST latch', x: 220, y: 730},
  com1: {label: 'COM1 UART', x: 1880, y: 250},
  pit_clock: {label: 'Timer clock', x: 620, y: 845},
  pit: {label: '8254 timer', x: 920, y: 950},
  pit_probe: {label: 'Timer OUT0', x: 850, y: 1340},
  pic: {label: '8259 interrupt controller', x: 1240, y: 950},
  pic_probe: {label: 'PIC INT', x: 1170, y: 1340},
  vga: {label: 'VGA graphics adapter', x: 1880, y: 565},
  cga: {label: 'Color graphics adapter', x: 1880, y: 565},
  inputs: {label: 'Power, clock and reset', x: 170, y: 120},
};


// The PC puts its chips beside the CPU, one byte lane to a column, and the other blocks below them.
const PC_CORE = ['decode', 'control', 'post', 'inputs'];
const PC_LABELS = {
  a20_gate: 'A20 gate', a20_port: 'Port 92h', data_pullups: 'Data pull-ups', ide: 'Hard disk', dma: 'DMA bus', fdc: 'Floppy controller', fdc_dma: 'Floppy DMA', isa_dma: '8237 DMA controller',
  isa_dma_page: 'DMA page latch', dma_secondary: 'Second 8237', dma_secondary_page: 'Second DMA page latch',
  npx: '80387DX coprocessor', npx_port: 'Coprocessor port', pic_secondary: 'Second 8259', port_b: 'Port 61h', reset_port: 'Keyboard controller', rtc: 'Clock and CMOS',
  lpt: 'LPT1 · 378h', printer: 'Parallel printer', lan: 'NE2000 · 300h · IRQ3',
  refresh_toggle: 'Refresh toggle', speaker: 'Speaker'
};

function placePCParts(parts) {
  const chips = parts.filter(({kind}) => ['62256', '28c256', 'as6c4008'].includes(kind));
  const others = parts.filter(part => part.kind === WIRED_386DX_FIXTURE && !PC_CORE.includes(part.id));
  chips.forEach((part, i) => Object.assign(part, {x: 1010 + (i % 4) * 240, y: 100 + Math.floor(i / 4) * 150}));
  others.forEach((part, i) => Object.assign(part, {x: 170 + (i % 9) * 230, y: 1640 + Math.floor(i / 9) * 680}));
}

export function wired386FixtureTerminals(params) {
  const pins = params?.pins;
  if (!Array.isArray(pins) || pins.length > 100 || new Set(pins).size !== pins.length ||
      pins.some(pin => typeof pin !== 'string' || !/^[a-z][a-z0-9_]*$/.test(pin))) return [];
  return [...pins];
}

export function wired386FixtureSidecar(part) {
  const pins = wired386FixtureTerminals(part.params);
  const rows = Math.ceil(pins.length / 2);
  const w = 176;
  const h = Math.max(48, rows * 14 + 24);
  return {
    w, h, displayName: '386DX fixture',
    terminals: pins.map((name, i) => ({name, x: i < rows ? 0 : w, y: 12 + (i % rows) * 14}))
  };
}

function lessonPart({id, terminals}, profile) {
  const fields = {id, terminals: [...terminals], rotation: 0};
  if (id === 'cpu') {
    return {...fields, kind: 'i80386dx_pga', params: {wired386dx: profile}, x: 310, y: 410};
  }
  if (isWired386DXPCProfile(profile) && !Object.hasOwn(FIXTURES, id) && !/^(x?ram|rom|text)\d+$/.test(id)) {
    return {...fields, kind: WIRED_386DX_FIXTURE, params: {pins: [...terminals]}, declName: PC_LABELS[id] ?? id, x: 0, y: 0};
  }
  if (Object.hasOwn(FIXTURES, id)) {
    const {label, x, y} = FIXTURES[id];
    return {...fields, kind: WIRED_386DX_FIXTURE, params: {pins: [...terminals]}, declName: label, x, y};
  }
  if ((isWired386DXPCProfile(profile) ? /^(ram\d+|(xram|rom|text)[0-3])$/ : /^(ram|rom|text)[0-3]$/).test(id)) {
    const bank = id.replace(/\d+$/, '');
    return {...fields, kind: {rom: '28c256', xram: 'as6c4008'}[bank] ?? '62256', params: {}, declName: id.toUpperCase(),
      x: 1000 + Number(id.at(-1)) * 220, y: {ram: 250, rom: 565, text: 880}[bank]};
  }
  throw new Error(`Unknown 386DX lesson part "${id}"`);
}

export function createI80386DXLesson(createBoard, {profile = WIRED_386DX_MEMORY, printer = true, network = false} = {}) {
  const options = boardOptions(profile);
  if (isWired386DXPCProfile(profile)) {
    options.printer = printer;
    if (network) options.network = true;
  }
  const runner = createBoard({enabled: true, cpuPackage: 'pga132', ...options});
  if (typeof runner.describeTopology !== 'function') throw new Error('The board lacks the 386DX topology interface');
  const {parts, wires} = runner.describeTopology();
  if (profile === WIRED_386DX_COM1 && !parts.some(part => part.id === 'com1')) {
    throw new Error('The board lacks the 386DX COM1 topology');
  }
  if (profile === WIRED_386DX_IRQ &&
      !['pit', 'pic', 'pit_clock', 'pit_probe', 'pic_probe'].every(id => parts.some(part => part.id === id))) {
    throw new Error('The board lacks the 386DX timer interrupt topology');
  }
  if ([WIRED_386DX_CGA, WIRED_386DX_PC].includes(profile) && !parts.some(part => part.id === 'cga')) {
    throw new Error('The board lacks the 386DX color graphics topology');
  }
  if (profile === WIRED_386DX_VGA_PC && (!parts.some(part => part.id === 'vga') || parts.some(part => part.id === 'cga'))) {
    throw new Error('The board lacks the 386DX VGA topology');
  }
  if (options.network && !parts.some(part => part.id === 'lan')) {
    throw new Error('The board lacks the 386DX NE2000 topology');
  }
  const drawnParts = parts.map(part => lessonPart(part, profile));
  if (isWired386DXPCProfile(profile)) placePCParts(drawnParts);
  return {
    vcc: 5,
    parts: drawnParts,
    wires: wires.map(({from, fromTerminal, to, toTerminal}, i) => ({
      id: `w${i + 1}`, from: {part: from, terminal: fromTerminal}, to: {part: to, terminal: toTerminal}
    }))
  };
}

// A CGA text page has room for eight bands of three rows and a spare
// bottom row. Use the background of each space so this exercises the
// guest's text SRAM, attribute blink setting and cursor registers.
export function createCGAColorDiskette() {
  const image = new Uint8Array(368640);
  const bytes = [
    0xfb, 0xfc,                   // STI, CLD
    0xb8, 3, 0, 0xcd, 0x10,      // mode 3, 80 columns
    0xb4, 1, 0xb9, 0, 0x20, 0xcd, 0x10, // hide cursor
    0xb8, 0, 0xb8, 0x8e, 0xc0,   // ES = B800h
    0xb3, 1                      // BL = first color
  ];
  const frame = bytes.length;
  bytes.push(
    0x31, 0xff, 0x88, 0xdc,       // DI = 0, AH = BL
    0xb1, 4, 0xd2, 0xe4,         // SHL AH, CL into the background field
    0xb0, 0x20, 0xb2, 8          // AL = space, DL = band count
  );
  const band = bytes.length;
  bytes.push(
    0x80, 0xe4, 0x70,            // wrap the background and disable blink
    0xb9, 240, 0, 0xf3, 0xab,    // REP STOSW, three rows
    0x80, 0xc4, 0x10, 0xfe, 0xca // next background, DEC DL
  );
  bytes.push(0x75, band - bytes.length - 2);
  return finishColorDiskette(image, bytes, frame);
}

// A small original boot sector for the VGA PC. The guest draws eight
// 320 x 25 bands through A000:0000. INT 16h waits for a key between
// frames. The POST latch shows the first palette index of each frame.
export function createVGAColorDiskette() {
  const image = new Uint8Array(368640);
  const bytes = [
    0xfb, 0xfc,                   // STI, CLD
    0xb8, 0x13, 0x00, 0xcd, 0x10, // mode 13h
    0xb8, 0x00, 0xa0, 0x8e, 0xc0, // ES = A000h
    0xb3, 0x01                    // BL = first color
  ];
  const frame = bytes.length;
  bytes.push(0x31, 0xff, 0x88, 0xd8, 0xb2, 8); // DI = 0, AL = BL, DL = 8
  const band = bytes.length;
  bytes.push(
    0x88, 0xc4, 0xb9, 0xa0, 0x0f, // AH = AL, CX = 4000
    0xf3, 0xab,                   // REP STOSW, two pixels at a time
    0xfe, 0xc0, 0xfe, 0xca        // INC AL, DEC DL
  );
  bytes.push(0x75, band - bytes.length - 2); // JNZ band
  return finishColorDiskette(image, bytes, frame);
}

function finishColorDiskette(image, bytes, frame) {
  bytes.push(
    0x88, 0xd8, 0xe6, 0x80,       // POST the first color
    0x53, 0x31, 0xc0, 0xcd, 0x16, 0x5b, // save BX, wait for a key, restore BX
    0x3c, 0x1b, 0x74, 4,          // Esc skips INC and JMP
    0xfe, 0xc3                    // INC BL
  );
  bytes.push(0xeb, frame - bytes.length - 2, 0xfa, 0xf4); // JMP frame, CLI, HLT
  image.set(bytes);
  image.set([0x55, 0xaa], 510);
  return image;
}

const DISKETTES = new Map([
  [368640, {cylinders: 40, heads: 2, sectors: 9}],
  [737280, {cylinders: 80, heads: 2, sectors: 9}],
  [1228800, {cylinders: 80, heads: 2, sectors: 15}],
  [1474560, {cylinders: 80, heads: 2, sectors: 18}]
]);

/** The geometry of a raw diskette image, which only its size tells. */
export function disketteGeometry(image) {
  const geometry = DISKETTES.get(image?.length ?? image?.size);
  if (!geometry) throw new Error('Expected a raw 360 KB, 720 KB, 1.2 MB or 1.44 MB diskette image');
  return {...geometry};
}

const DISK_HEADS = 16;
const DISK_SECTORS = 63;
const DISK_CYLINDER_BYTES = DISK_HEADS * DISK_SECTORS * 512;

/** The geometry of a raw hard-disk image, which only its size tells. */
export function hardDiskGeometry(image) {
  const cylinders = (image?.length ?? image?.size) / DISK_CYLINDER_BYTES;
  if (!Number.isInteger(cylinders) || cylinders < 1 || cylinders > 1024) {
    throw new Error('Expected a raw hard-disk image of 1 to 1,024 cylinders with 16 heads and 63 sectors');
  }
  return {cylinders, heads: DISK_HEADS, sectors: DISK_SECTORS};
}

/** An empty disk of about 20 MB, which FDISK and FORMAT can prepare. */
export function blankHardDisk() {
  return new Uint8Array(40 * DISK_CYLINDER_BYTES);
}

function sameTerminals(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  const names = new Set(actual);
  return expected.every(pin => names.has(pin));
}

function matchingParams(actual, expected) {
  return actual && typeof actual === 'object' && !Array.isArray(actual) &&
    Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) &&
      (Array.isArray(value) ? sameTerminals(actual[key], value) : actual[key] === value));
}

function authoredWires(document, manifest, profile) {
  if (!Array.isArray(manifest)) throw new Error('The board lacks the 386DX terminal manifest');
  const expected = new Map(manifest.map(part => [part.id, lessonPart(part, profile)]));
  const parts = new Map();
  for (const part of document.parts) {
    const layout = expected.get(part?.id);
    if (!layout || parts.has(part.id) || part.kind !== layout.kind || part.seat || part.carrier ||
        !sameTerminals(part.terminals, layout.terminals) || !matchingParams(part.params, layout.params)) {
      throw new Error(`Unsupported 386DX lesson part "${part?.id}"`);
    }
    parts.set(part.id, new Map(layout.terminals.map(pin => [pin.toLowerCase(), pin])));
  }
  if (parts.size !== expected.size) throw new Error('The 386DX lesson is missing parts');

  function pin(link, side, index) {
    const endpoint = wireEndpoint(link, side);
    const terminal = endpoint && !isBoardEndpoint(endpoint) &&
      parts.get(endpoint.part)?.get(endpoint.terminal.toLowerCase());
    if (!terminal) throw new Error(`Invalid 386DX wire ${index + 1} ${side} endpoint`);
    return [endpoint.part, terminal];
  }

  return document.wires.map((link, index) => {
    const [from, fromTerminal] = pin(link, 'from', index);
    const [to, toTerminal] = pin(link, 'to', index);
    return {from, fromTerminal, to, toTerminal};
  });
}

/**
 * Open a wired 386DX lesson with the whole wire set from the editor document.
 * `createCircuitBoard` is the engine's builder for drawn circuits. With it the
 * parts may sit on breadboards, be renamed, added or removed, and use jumpers.
 * Without it only the stock parts with direct wires run.
 */
export function createI80386DXLessonRunner(document, createBoard, {
  netBackend = 'reference', createEchoROM, createInterruptROM, createCGAROM, createCircuitBoard, diskette, hardDisk, onSpeaker, onFloppySize
} = {}) {
  const drawn = typeof createCircuitBoard === 'function';
  if (document?.vcc !== 5 || !Array.isArray(document.parts) || !Array.isArray(document.wires) ||
      (document.holeWires !== undefined && (!Array.isArray(document.holeWires) || (!drawn && document.holeWires.length)))) {
    throw new Error(drawn ? 'Expected a 5 V 386DX circuit' : 'Expected a direct-wired 5 V 386DX lesson');
  }
  const profile = wired386DXProfile(document.parts);
  const options = boardOptions(profile);
  if (profile === WIRED_386DX_COM1) {
    if (typeof createEchoROM !== 'function') throw new Error('The 386DX COM1 ROM is unavailable in this build.');
    options.rom = createEchoROM();
  } else if (profile === WIRED_386DX_IRQ) {
    if (typeof createInterruptROM !== 'function') throw new Error('The 386DX timer interrupt ROM is unavailable in this build.');
    options.rom = createInterruptROM();
  } else if (profile === WIRED_386DX_CGA) {
    if (typeof createCGAROM !== 'function') throw new Error('The 386DX color graphics ROM is unavailable in this build.');
    options.rom = createCGAROM();
  }
  if (isWired386DXPCProfile(profile)) {
    if (!drawn) throw new Error('The 386DX PC needs an engine which builds drawn circuits.');
    if (profile === WIRED_386DX_VGA_PC) {
      // Without a card the builder would infer a text PC and ask for text RAM.
      if (!document.parts.some(part => part.kind === WIRED_386DX_FIXTURE && (part.params?.role ?? part.id) === 'vga')) {
        throw new Error('This 386DX PC needs the wired VGA adapter.');
      }
      if (!diskette && !hardDisk) diskette = createVGAColorDiskette();
    }
    if (!diskette && !hardDisk) throw new Error('Choose a diskette or hard-disk image to boot from.');
    // A PC may also be drawn without the disk.
    const hasDisk = hasWired386DXHardDisk(document.parts);
    if (hardDisk && !hasDisk) throw new Error('This PC has no hard disk. Remove the hard-disk image or reconnect the drive.');
    const disk = hasDisk ? hardDisk ?? blankHardDisk() : null;
    const floppyImage = diskette ?? new Uint8Array(1474560);
    const built = createCircuitBoard(document, {
      netBackend, floppyBIOS: true, systemServices: true, keyboardIRQ: true,
      floppyImage, floppyGeometry: disketteGeometry(floppyImage), floppyWritable: true, onSpeaker,
      ...(disk && {hardDisk: {image: disk, ...hardDiskGeometry(disk), boot: !diskette}})
    });
    // The drawing chooses the hardware. A missing card must not turn a
    // VGA boot into a silent run on the serial console.
    if (profile === WIRED_386DX_VGA_PC && !built.options?.vga) {
      throw new Error('This 386DX PC needs the wired VGA adapter.');
    }
    if (hasWired386DXNetwork(document.parts) && !built.board.networkCard) {
      throw new Error('The board lacks the 386DX NE2000 interface.');
    }
    onFloppySize?.(floppyImage.byteLength);
    return built.board;
  }
  let runner;
  if (drawn) {
    // The builder takes the hardware from the parts, so only the ROM is ours.
    runner = createCircuitBoard(document, {netBackend, ...(options.rom && {rom: options.rom})}).board;
  } else {
    let accepted = false;
    runner = createBoard({
      enabled: true, cpuPackage: 'pga132', netBackend, ...options,
      editWires(_stock, manifest) {
        const wires = authoredWires(document, manifest, profile);
        accepted = true;
        return wires;
      }
    });
    if (!accepted) throw new Error('The board lacks the 386DX authored wiring interface');
  }
  if (profile === WIRED_386DX_COM1 && (typeof runner.serialIn !== 'function' ||
      typeof runner.drainSerial !== 'function')) throw new Error('The board lacks the 386DX COM1 serial interface');
  if (profile === WIRED_386DX_CGA && typeof runner.renderDisplay !== 'function') {
    throw new Error('The board lacks the 386DX picture interface');
  }
  return runner;
}
