# 386DX bus experiments

Run the lessons from the repository root with Node.js. Each command prints a JSON trace and checks it against the original lesson. A run exits with status 1 when a check or a clocked circuit fails, or status 2 when the command, assembly or drawing cannot be loaded. Both `compiled` and `reference` are available through `--solver`.

```sh
node bin/wired386-bus.mjs lanes
node bin/wired386-bus.mjs pipeline
node bin/wired386-bus.mjs lock-dma
node bin/wired386-bus.mjs bs16
```

Use `--save` to write the supplied drawing to a new file, then pass the edited file with `--drawing`. For `lanes`, `pipeline`, and `lock-dma`, edit connections in the circuit editor or directly in the JSON. Run the drawing with this command to load the lesson program. Copy [bus-lanes.asm](bus-lanes.asm) or [bus-lock-dma.asm](bus-lock-dma.asm) and pass it with `--asm` to change the guest instructions while retaining the original assertions.

```sh
node bin/wired386-bus.mjs pipeline --save pipeline.json
node bin/wired386-bus.mjs pipeline --drawing pipeline.json --solver reference
```

## Byte lanes and an unaligned write

The guest writes one byte to each lane of the first SRAM word. It then writes `78563412h` to `0503h`, clears EAX, reloads the dword and sends `12h` to the POST latch. Inspect `transfers` for one byte at `0503h` followed by three at `0504h` on both the write and the read. The `lanes` field describes which byte positions each acknowledged address and width occupy. The `ram` field reports the actual bytes from the four SRAM banks at `0500h` through `0507h`.

Lift the `control.ready_n` connection to the CPU and run again. The drawing reports a floating READY# input. Lift the write enable at `ram3.web` to see which SRAM bank lost that signal.

## NA# address pipelining

The `pipeline` drawing adds address and byte-enable latches and connects `control.na_n` to the CPU. The second beat of each unaligned operand transfer reports `pipelined: true` and zero wait states because the next address was already issued. The bytes in SRAM and EAX match `lanes`. The plain SRAM board already runs with zero waits, so use the wait counts inside the `pipeline` trace to see the latch's effect.

Remove the wire from `control.na_n` and run the edited drawing to see the floating NA# input. The fault includes the physical PGA terminal and the signal name.

## LOCK# and ISA DMA ownership

The guest configures channel 2 of the primary 8237 for a single byte to `0510h`, with channel 4 of the AT 8237 in cascade mode. The runner asserts the peripheral request just after the first read beat of a memory `XCHG` at `0503h`. Memory `XCHG` implicitly asserts LOCK#. The trace checks that the two reads and two writes complete with HLDA low. HLDA then rises, channel 2 writes `A5h`, and HLDA falls before the CPU writes POST `34h`.

Replace `xchg ax,[0503h]` with `mov bx,[0503h]`, `mov [0503h],ax`, and `mov ax,bx` on separate lines. The final SRAM and POST values stay the same, but ISA DMA gains the bus before the writes and the ownership check fails. For an electrical fault, remove the wire to `dma_secondary.hlda` and observe the floating HLDA input when the DMA request is sampled.

The board interface exposes phase-stamped transfer receipts and sampled HLDA. The lesson observes the effect of LOCK# on arbitration through those signals.

## BS16# at a 16-bit target

The SRAM board's scheduler supports 32-bit banks. This experiment runs the 386DX bus phase model on a small digital circuit whose 16-bit target uses D0–D15 for each beat and drives the unused upper pins low. The JSON drawing can be edited directly. There is no guest ROM for this bench.

Look for `be_n` levels `[0,0,0,0]` on the first strobe and `[1,1,0,0]` on the second, in BE0# through BE3# order. The target drives `3412h` and `7856h` on the low word. The processor assembles `78563412h` from the two acknowledged beats. In a saved `bs16` drawing, change the wire with ID `bs16_n` to use `from: "inputs"` and `fromTerminal: "high"`. The trace now shows one strobe and the value `00003412h`. Deleting the wire leaves the input floating and produces a BS16# fault.
