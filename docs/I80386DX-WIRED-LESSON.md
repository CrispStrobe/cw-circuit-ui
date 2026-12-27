# Intel386 DX wired memory lesson

The `src/model/i80386dx-wired-lesson.js` adapter exchanges the fixed 386DX
memory lesson with the Circuit Editor's JSON format. The circuit uses the
Intel PGA-132 face, four 62256 SRAMs, four 28C256 EEPROMs, and four fixture
blocks for power and reset inputs, address decode, bus control and POST.
Fixture blocks expose the board's terminals and stand in for circuitry that
still needs to be built from individual components.

Supply `createI80386DXMemoryBoard` from a bw-board revision with the
`describeTopology()` and `editWires(stockWires, parts)` interfaces.
`createI80386DXLesson` generates an editable document.
`createI80386DXLessonRunner` uses the document's exact wire endpoints.
Position, rotation and labels are editor metadata. The fixture blocks and
installed boot ROM have fixed behavior.

## Breadboards and changed parts

Pass the engine's `createI80386DXCircuitBoard` as `createCircuitBoard`, or as
the `createWired386DXCircuitBoard` prop of CircuitDesigner. The lesson then
runs whatever is drawn: chips seated on breadboards, jumpers between holes,
renamed chips, and added or removed memory and peripheral blocks. The engine
derives the hardware from the parts. It names a part it has no model for, such
as an LED, and refuses to run. A missing wire faults when the CPU needs it.

Older engine revisions lack the builder. Without it the runner accepts only
the stock parts with direct pin-to-pin wires. The standalone editor and the
tests look for the builder in the installed engine.

Run the headless proof from this checkout:

```sh
node scripts/verify-i80386dx-wired-lesson.mjs /path/to/bw-board/src/experimental/i80386dx-memory-board.js
```

Append `--write lesson.json` to save a new circuit document. Open that
document in Circuit Editor to move or edit wires. Append
`--run edited-lesson.json` to run a saved document and print its POST byte.
The default proof reloads a Circuit Editor save and checks both net solvers.
The original ROM halts with POST `0x5A`. Swapping the first two POST data
wires changes it to `0x59`. Cutting the D0 wire from the ROM faults at the
actual PGA pin H12.

## Circuit Editor Run

Give CircuitDesigner the bw-board factory as the `createWired386DXBoard`
prop. Load the document from `createI80386DXLesson(factory)` through the
existing `circuitData` prop or the circuit file picker. A marked lesson owns
the editor's SIM toggle and host Run/Stop requests while no external emulator
board is active. The run takes a fresh copy of the current topology and
reports the POST byte or the solver fault beside the canvas. Build, Stop,
document replacement, and edits of the parts or wires cancel an in-progress
run; moving or renaming a part does not. Execution yields
between batches of at most 16 bus phases and stops at 512 phases if the ROM
has yet to halt.

The standalone Circuit Editor opens this circuit at `/?lesson=386dx`.
Start the editor with `npm run dev` and add the query to the URL printed by
Vite. Use Run beside the canvas to see POST `0x5A`. You can also open a saved
lesson through the standalone editor's file picker.

## COM1 echo lesson

The Circuit Editor uses the saved `com1-echo-v1` profile to select the
optional UART and the host's echo ROM. The COM1 block has editable bus
wires. The runner uses that exact document on Run and discards scheduled
work and queued input on Stop or when the circuit changes.

Open `/?lesson=386dx-com1` in the standalone editor, press Run and type in the
COM1 terminal. The ROM polls the UART and echoes the received bytes. The
runner advances only when input is queued. `/?lesson=386dx` still loads
the SRAM and POST lesson.

Embedded hosts pass `createWired386DXEchoROM` with their board factory.
`onWired386DXTerminal` supplies `onSerial(listener)` and
`sendSerial(byte)` and atomic `sendSerialBytes(bytes)` for the host's Controller. The subscription returns
an unsubscribe function, and the callback receives `null` when the
terminal is detached. Send returns false when the run is stopped or
the input queue is full. The embedded editor leaves display placement
to the host.

## Color graphics lesson

Open `/?lesson=386dx-cga` in the standalone editor and press Run. The
`cga-rings-v1` profile adds a color graphics adapter and its four memory
chips. The ROM draws colored rings line by line, and the editor shows the
card's picture above the canvas. The program halts with POST `0xC6` after
about 6.8 million bus phases, so this lesson runs in batches of 200,000 and
stops at 20 million.

Embedded hosts pass the engine's `createI80386DXCGARingsROM` as
`createWired386DXCGAROM`. The picture is read from the memory chips, so it
needs an engine whose memory wiring check accepts the drawing. Older engine
revisions lack the card, and the lesson says so.

## Start the VGA PC

Open `/?lesson=386dx-vga` in the standalone designer and press **Run**.
With no image selected, the `pc-vga-v1` circuit boots an in-memory diskette.
Its program sets mode 13h and writes eight bands to A000h. Click the
320 × 200 screen and press a letter to change the colors. Esc halts
the guest. Run restarts it. Disconnect W/R# on the VGA adapter and try
again to see a bus fault. Reconnect it to recover.

A diskette takes priority over a supplied hard drive. Stop and choose
**Eject** to boot the hard drive or return to the demo when the drive
is still blank. The selector keeps ejected diskettes with their changes
until you leave the editor. Save modified images before closing it.
Saving the circuit records wiring and the profile. It does not embed disks.

A host can pass a stable `onWired386DXDisplay` callback to `CircuitDesigner`.
Render `Wired386DXPicture` with that display and the optional `fit` prop
in Controller. Remove it when the callback receives `null`. Omitting the
callback leaves the display in Circuit Designer. Run and Stop stay with
the circuit. Reopening the display restores the last frame.

## CGA PC and shared drive controls

`/?lesson=386dx-pc` draws a whole PC: 69 parts and about 2,500 wires, with
640 KB of memory and 2 MB more above 1 MB, an 80387DX coprocessor, two interrupt and two DMA controllers, timer, clock,
keyboard controller with keyboard and mouse, floppy controller, hard disk, speaker
and the graphics card. Choose a raw 360 KB, 720 KB, 1.2 MB or 1.44 MB diskette image,
press Run and click the screen to type. Shift+Tab leaves the screen. The `pc-v1` profile needs
`createI80386DXCircuitBoard`, as the hardware comes from the drawing.

The PC runs in real time where the host is fast enough, and slower otherwise.
Choosing another image of the same size while it runs changes the diskette in
the drive. The list beside it holds all diskettes chosen so far, with what was
written to them, and puts an earlier one back. Programs can write to the diskette. It keeps its contents from one
Run to the next, and **Save diskette** downloads it; the file you chose stays as
it was.

The PC boots from the diskette first and then from the hard disk. A hard-disk
image has 1 to 1,024 cylinders with 16 heads and 63 sectors, without a header.
It can be changed while the PC is stopped, keeps its contents between runs
like the diskette, and **Save hard disk** downloads it. Choosing another image
replaces the disk with all that was written to it, so save it first. Without an image the PC
has an empty disk of about 20 MB, which `FDISK` and `FORMAT` can prepare.

The four AS6C4008 chips hold the memory above 1 MB, behind the A20 gate and port 92h.
Programs reach it as on an AT, through a driver such as `HIMEMX`. FreeDOS can
then load high and give its own drivers upper memory.

The mouse moves in the PC while the screen has the focus; DOS programs need a
mouse driver, as on a real PC. The speaker plays the tone of
its last full wave, so music sounds right and sampled speech does not. No
image is supplied with the editor.
