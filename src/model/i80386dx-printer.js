// The paper belongs to the drawing. Keep raw bytes, including printer control
// codes, in a bounded spool. A preview is only a window into that spool.
const CAPACITY = 65536;
const PREVIEW = 2048;

export function createPrinterPaper() {
  const spool = new Uint8Array(CAPACITY);
  const viewers = new Set();
  let total = 0;
  let switches = {online: true, paper: true};
  const read = (size = CAPACITY) => {
    const count = Math.min(total, size);
    const start = (total - count) % CAPACITY;
    const bytes = new Uint8Array(count);
    bytes.set(spool.subarray(start, start + count));
    if (start + count > CAPACITY) bytes.set(spool.subarray(0, start + count - CAPACITY), CAPACITY - start);
    return bytes;
  };
  const snapshot = () => ({
    ...switches, total, dropped: Math.max(0, total - CAPACITY),
    preview: String.fromCharCode(...read(PREVIEW))
      .replace(/\r\n?/g, '\n').replace(/[^\x20-\x7e\n\t]/g, ch => ch === '\f' ? '␌' : '·')
  });
  const publish = () => {
    if (!viewers.size) return;
    const current = snapshot();
    for (const viewer of viewers) viewer(current);
  };
  return {
    settings: () => ({...switches}),
    set({online = switches.online, paper = switches.paper}, stop) {
      if (typeof online !== 'boolean' || typeof paper !== 'boolean') return false;
      if (stop?.isActive() && !stop.setPrinter({online, paper})) return false;
      switches = {online, paper};
      publish();
      return true;
    },
    append(bytes) {
      if (!bytes.length) return;
      for (const byte of bytes) spool[total++ % CAPACITY] = byte;
      publish();
    },
    clear() { total = 0; publish(); },
    exportBytes: () => read(),
    subscribe(viewer) {
      viewers.add(viewer);
      viewer(snapshot());
      return () => viewers.delete(viewer);
    }
  };
}

// A 360 KB boot disk. The guest sends every character through BIOS INT 17h,
// then echoes it on the PC screen. The host never writes to the paper here.
export function createPrinterDiskette() {
  const image = new Uint8Array(368640);
  const code = [0xfb]; // STI
  const calls = [];
  const print = () => {
    code.push(0xe8);
    calls.push(code.length);
    code.push(0, 0);
  };
  for (const ch of 'LPT1\r\n') {
    code.push(0xb0, ch.charCodeAt(0));
    print();
  }
  const key = code.length;
  code.push(0x31, 0xc0, 0xcd, 0x16, // read one key
    0x3c, 0x1b, 0x75, 0x02, 0xfa, 0xf4, // Esc halts
    0x3c, 0x00, 0x74, 0xf2); // skip extended keys
  print();
  code.push(0x3c, 0x0d, 0x75, 0x05, 0xb0, 0x0a); // CR adds LF
  print();
  code.push(0xeb, key - (code.length + 2));
  for (const offset of calls) code[offset] = code.length - offset - 2;
  code.push(
    0x50, 0x31, 0xd2, 0xb4, 0x00, 0xcd, 0x17, // save AX, print AL on LPT1
    0xf6, 0xc4, 0x01, 0x58, 0x75, 0xf3, // retry the same byte on timeout
    0x50, 0xbb, 0x07, 0x00, 0xb4, 0x0e, 0xcd, 0x10, 0x58, 0xc3);
  image.set(code);
  image.set([0x55, 0xaa], 510);
  return image;
}
