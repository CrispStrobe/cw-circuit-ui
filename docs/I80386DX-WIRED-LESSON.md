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

### Inspect execution

Choose **Step** to reset at phase 1, then press it again for each bus
phase. **Next event** looks ahead by at most 4,096 phases. The trace lists
the last 16 manually observed events. **Resume** clears it and continues on
the same board. **Pause** retains the drives and pending input, silences the
speaker, and stops guest time. **Stop** ends the run.

Memory, COM1 and timer lessons can compare the reference and compiled
solvers. Both use the drawing. The CGA and PC profiles use compiled wiring.
A changed wire can require the engine to solve every phase. The editor then
checks elapsed host time between small chunks, aiming to yield after 12 ms
of execution. A single chunk can take longer. The guest runs slower under
load. Manual steps retain their phase counts.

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

`/?lesson=386dx-pc` draws a PC with 71 parts and 2,562 wires. It has
640 KB of memory and 2 MB more above 1 MB, an 80387DX coprocessor,
two interrupt and two DMA controllers, a timer and a clock. It also
includes a keyboard controller with keyboard and mouse, a floppy
controller, a hard disk, a speaker, a graphics card, an LPT1 adapter
and a printer. With empty drives, press **Run** and click the screen.
The guest writes eight bands of spaces with different background colors
to CGA text memory at B800h. Press a key to rotate the colors or Esc to
halt. The automatic demo leaves the drive list empty. A PC with an NE2000
boots its network demo instead.

To keep a copy, stop the PC, choose **CGA color bars** or **VGA color bars**
beside the drive, then choose **Save diskette**. The demo keeps its own
name if a user disk has the same name. To boot your own program, choose
a raw 360 KB, 720 KB, 1.2 MB or 1.44 MB diskette, press Run and click
the screen to type. Shift+Tab leaves the screen. The `pc-v1` profile needs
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
like the diskette, and **Save hard disk** downloads it. Stop the PC before changing drives.
**Eject hard disk** or opening a replacement keeps the old disk and its writes
in memory. **Restore disk** puts it back. If another disk is mounted, use
**Swap disks** to exchange them. To make room for a third disk, use
**Save previous** and then **Forget previous…**. Closing the editor loses
unsaved images. With both drives empty, Run returns to the automatic CGA, VGA or
network demo on PCs that include one. Without an image the PC
has an empty disk of about 20 MB, which `FDISK` and `FORMAT` can prepare.

The four AS6C4008 chips hold the memory above 1 MB, behind the A20 gate and port 92h.
Programs reach it as on an AT, through a driver such as `HIMEMX`. FreeDOS can
then load high and give its own drivers upper memory.

While the PC is running or paused, swap diskettes of the same size
when the drive is idle. Stop the PC before changing diskette formats.
The BIOS uses the format selected at boot, including the 360 KiB color
demo. If the run or selected drive changes during a file read, choose
the file again.

Click the PC screen to use the keyboard and mouse. Shift+Tab leaves the
screen. Changing windows or hiding the tab releases held keys and buttons.
On touch screens or keyboards with reserved shortcuts, choose a PC key
beside the drive controls and press **Send key**. Selection alone sends
nothing. Each press queues both make and break codes and returns focus
to the screen. Ctrl+Alt+Del sends the chord to the guest. The guest
decides how to respond. Release any held keys before sending a shortcut.
The keyboard sends the full AT sequences for Print Screen and Pause.
DOS programs need a mouse driver, as on a real PC. The speaker plays the tone of
its last full wave, so music sounds right and sampled speech does not.
The built-in demos use original boot sectors. Bring your own OS image.

## Print from the CGA or VGA PC

1. Stop the PC. Expand **LPT1 · Printer** in Controller and select
   **Typing demo**. The diskette box keeps your previous image.
2. Press **Run** and click the screen. The guest prints `LPT1`, then
   sends each typed character to the printer using BIOS INT 17h.
   Enter prints a carriage return and line feed. Esc halts the guest.
3. Switch off **Paper** or **Online** and type a character. The guest
   waits. Restore both switches to let it print and echo the character.
4. **Save .prn** exports the last 64 KiB of unmodified bytes. The preview
   shows up to 2,048 recent bytes as text. **Clear** empties the spool.
   Output survives closing and reopening the display and restarting the
   same PC. Save it before changing the circuit or leaving the editor.

The LPT1 adapter occupies port 378h and connects its IRQ7 output to the
PIC. Older drawings without the adapter still boot without printer controls.
New drawings can also omit it with `{profile: WIRED_386DX_PC, printer: false}`.

Run `node scripts/verify-i80386dx-printer.mjs` to boot saved drawings in
the CLI. Cutting STROBE# prevents the printer from accepting bytes. Swapping
PD0 and PD1 changes the printed header to `LPT2` and changes the control
bytes too. The guest runs the same code in all three cases.

## Print by interrupt

Stop either PC, open **LPT1 · Printer**, choose **IRQ7 demo**, then press
**Run**. Clear old paper first if you want to inspect just this run. The PC
prints `IRQ7` followed by CR and LF. The interrupt handler sends a byte at a
time. Enabling interrupts at port 37Ah requests the first byte. Each rising
edge on ACK# requests the next one. Only the seventh interrupt, after the
line feed, reports success. The guest shows a message and halts even if a
wire is missing.

Change one connection at a time, then restart with the same diskette.

| Wiring or setting | POST | New paper | What the guest observed |
| --- | --- | --- | --- |
| Stock PC, online with paper | 77h | One complete line | Final acknowledgement arrived |
| Connect PIC IR7 to ground instead of LPT IRQ7 | E0h | Empty | No first interrupt |
| Disconnect STROBE# | E1h | Empty | No second interrupt |
| Disconnect ACK# | E1h | `I` | First byte printed, no second interrupt |
| Switch off Online or Paper | E2h | Empty | Printer busy |

The two E1h cases show why the paper matters. The CPU sees the same timeout
in both cases. The paper tells you whether the byte reached the printer.

Run the same guest from the terminal or edit [irq7.asm](lessons/irq7.asm)
and try another line. Use 16-bit assembly at 0000:7C00. The command accepts
up to 64 KiB of UTF-8 source and 1 to 510 bytes of code, adds the boot
signature and places the sector on a blank 360 KiB diskette in memory.

```sh
node bin/bwc.mjs wired386 pc-v1 --printer-irq7
node bin/bwc.mjs wired386 pc-vga-v1 --boot-asm docs/lessons/irq7.asm --expect-post 0x77
node bin/bwc.mjs wired386 pc-v1 --printer-irq7 --printer empty --expect-post 0xe2 --expect-print ''
```

A completed `--printer-irq7` run checks both the success byte and the exact
line by default. To test a fault, give the expected POST and paper bytes
explicitly. A partial `--phases` capture checks only explicit expectations.

## Choose how the bus runs

Stop the lesson to switch between **Wired · accelerated** and **Wired ·
clock-stepped**. Both use the drawing. Acceleration groups eligible cycles.
Clock-stepped execution evaluates each phase and yields at peripheral events.
Pause and choose **Step** or **Next event** to inspect individual transfers
in either mode. The solver selector on short lessons is independent.

For the functional AT BIOS use Machines in the host app. It has its own PC
devices and cannot diagnose a missing wire. To compare the three paths on
one reset ROM, run `node scripts/benchmark-wired386.mjs 256`. The functional
case uses CPU callbacks for RAM and POST. The other cases run the same code
on a wired PGA board. The command checks instruction counts, POST and the
two wired phase totals, then reports elapsed and process CPU milliseconds.
It measures a small unaligned memory loop, not a PC boot or a clock rate.

Try the [editable bus experiments](lessons/bus.md) to trace byte lanes,
address pipelining, ISA DMA and LOCK#. The BS16# experiment has its own
16-bit target and bus model.

## Exchange a frame with a local peer

In the standalone editor open `?lesson=386dx-pc&network=1` or
`?lesson=386dx-vga&network=1`. With no disk images selected, press **Run**.
The wired Ethernet card selects the network demo automatically.
An inserted diskette or hard disk keeps its normal boot priority. Expand
**NE2000** to choose the network demo explicitly or switch to **VGA color
bars** on a VGA PC. Stop before changing demo disks. Ejecting the diskette
restores the automatic demo when no hard disk image is installed.

The guest programs the card at 300h, sends a frame and
reads the reply from its receive ring. POST 6Eh indicates success. The
panel retains the last 16 frame headers and short payload previews. The
peer uses experimental Ethernet type 88B5h and stays inside the simulator.
It has no connection to the host network.

Clear **Cable connected** before pressing **Run** again. The card still
transmits but the peer receives nothing. The guest times out at POST E2h.
Reconnect and restart for POST 6Eh. The cable can also be toggled while
running or paused. A frame already accepted by the card stays in its queue.
Changing the cable after a halt preserves the trace until the next run.

```sh
node bin/bwc.mjs wired386 pc-v1 --network-demo
node bin/bwc.mjs wired386 pc-v1 --network-demo --unplugged --expect-post 0xe2
node bin/bwc.mjs wired386 pc-v1 --network-demo --unplugged --cable-at 1,220000
node bin/bwc.mjs wired386 pc-vga-v1 --ne2000 --save lan.json
node bin/bwc.mjs wired386 lan.json --network-demo --expect-post 0x6e
node bin/bwc.mjs wired386 timer-irq-v1 --mode clocked
```

Use `--cable-at N[,N...]` to toggle the cable after each listed phase.
The example starts unplugged, reconnects after reset and disconnects
again after the reply. Each entry in the JSON `cable` array gives the
phase, new connection state and counts of sent and received frames.
Both execution modes honor the same schedule, including during a trace.
Choose up to 64 increasing positive phases below the phase limit.
An unapplied change at halt fails the run. The demo checks the POST
byte against the cable state at transmission unless you set `--expect-post`.

A saved drawing needs the actual NE2000 hardware to run this demo. The
CLI leaves the wiring intact. Use `--ne2000` on a built-in PC to fit a card
without selecting a boot disk. The local peer also works with your own
diskette on a saved PC with a card. Use `--mode wired` for accelerated execution.

## Run a drawing from the terminal

Run these commands from the package root with the pinned cw-board installed.
Use `bwc` in place of `node bin/bwc.mjs` when installed on your PATH.
`BW_BOARD` can select a local engine checkout.

```sh
node bin/bwc.mjs wired386 memory-v1 --save my-board.json
node bin/bwc.mjs wired386 my-board.json --trace 8 --expect-post 0x5a
node bin/bwc.mjs wired386 my-board.json --phases 7 --solver reference
node bin/bwc.mjs wired386 timer-irq-v1 --expect-post 0x86
node bin/bwc.mjs wired386 com1-echo-v1 --serial 'Grüße'
node bin/bwc.mjs wired386 cga-rings-v1 --frame rings.ppm --expect-post 0xc6
node bin/bwc.mjs wired386 pc-vga-v1 --keys Space --expect-post 2 --frame bars.ppm
node bin/bwc.mjs wired386 pc-v1 --printer-demo --keys KeyA,Enter,Escape
```

Open `my-board.json` in the editor, swap the first two POST data lines,
save, and repeat the POST check. The observed value changes from 90 to 89
and the check fails. The runner uses the drawing's parts, seats, taps and
jumpers. A file can contain up to 16 MiB of circuit JSON. Use `--save`
alone with a built-in name to generate a drawing. Both drawing and frame
exports refuse to overwrite existing files.

The command writes a JSON report to stdout. Exit 0 means the requested run
or capture completed and any expectations matched. Exit 1 means an
expectation failed, keys remain queued or the default phase limit expired.
Invalid options, file errors and circuit faults exit 2 with a diagnostic
on stderr.

- **Clock and trace.** Phase 1 is reset. `--phases N` runs up to N phases
  (maximum 20 million), stopping earlier on halt or completed serial echo.
  A requested window ending with `status: "limit"` is a capture, so include
  an expectation when checking a result. `--trace N` captures the first
  1–256 bus, interrupt, DMA or halt events before switching to batches.
  The memory and timer lessons default to 512 phases. Video defaults to
  20 million and requires the compiled solver. The three short lessons
  also accept `--solver reference`.
- **Serial and printer.** The echo lesson checks up to 256 UTF-8 bytes
  with a budget of 512 phases per byte after reset. The report preserves
  serial and printer bytes as decimal arrays, each capped at 64 KiB.
  `--expect-print` checks the exact UTF-8 bytes including carriage returns.
  In Bash or Zsh, append `--expect-print $'LPT1\r\na\r\n'` to the last
  command above. Use `--expect-print ''` to check a disconnected strobe.
- **Boot and input.** Supply a raw `--diskette boot.img` or
  `--hard-disk drive.img`. With both, the diskette boots first. Guest
  writes stay in memory. The printer demo supplies its own diskette.
  `--keys` sends up to 64 comma-separated physical key names with a
  press and release for each. `--key-phase N` schedules the first tap
  (default 2 million). Subsequent taps wait for the keyboard to accept them.
- **Video.** With no media, the VGA PC draws color bars and waits for
  keyboard input. The command returns after the requested frame unless
  you specify a phase window. Escape halts this guest. Each captured
  frame reports its dimensions and SHA-256 of the raw RGBA bytes.
  `--frame` saves the final RGB image as a binary PPM.
