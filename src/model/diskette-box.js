/** The diskettes of a PC with all that was written to them; one of them is in the drive. */
export function createDisketteBox() {
  const images = new Map();
  let inserted = null;
  return {
    get names() { return [...images.keys()]; },
    get inserted() { return inserted; },
    get image() { return images.get(inserted) ?? null; },
    imageOf: name => images.get(name) ?? null,
    /** Keep what the PC wrote to the diskette in the drive. */
    keep(image) { if (inserted !== null && image) images.set(inserted, image); },
    /** A file of the same name is another diskette, so that nothing written is lost. */
    add(name, image) {
      let label = name;
      for (let count = 2; images.has(label); count++) label = `${name} (${count})`;
      images.set(label, image);
      inserted = label;
    },
    eject() { inserted = null; },
    insert(name) {
      if (!images.has(name)) throw new RangeError(`No diskette "${name}"`);
      inserted = name;
    }
  };
}
