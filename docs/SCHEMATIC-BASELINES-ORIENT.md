# Schematic baselines — orientation and vertical order (O3 follow-up)

Scope: the 38 of 50 golden circuits where both our projection and schematizer produced a drawing (sample JSONL: `/mnt/storage/schem-baselines/jsonl/sample.jsonl`; the review snapshot of 37 was taken before the last golden, school-miniorgan, finished writing). O3 is `compareGolden` from `scripts/golden-compare.mjs`; orientations are the horizontal/vertical axis of a two-terminal part, vertical order is `sgn(y_b - y_a)` with the 12 px level band.

## O3 means on the both-drew panel

| engine | score | h | v | copper | ports | orient |
|---|---:|---:|---:|---:|---:|---:|
| ours | 66% | 53% | 45% | 93% | 99% | 41% |
| schematizer | 77% | 49% | 61% | 100% | 99% | 77% |

Per golden:

| golden | stratum | O3 ours | h ours | v ours | orient ours | O3 schem | h schem | v schem | orient schem | two-pin orient mismatch (schem agrees, ours not) | v pairs (schem agrees, ours not) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-blink.circuit.arduino-uno` | 2 | 100% | 100% | 100% | 100% | 70% | 50% | 50% | 50% | 0 | 0 |
| `06-active-low-high.circuit` | 2 | 55% | 50% | 25% | 0% | 65% | 0% | 75% | 50% | 2 | 3 |
| `10-motor-speed.circuit.arduino-uno` | 2 | 80% | 83% | 50% | 67% | 70% | 50% | 33% | 67% | 0 | 2 |
| `19-logic-or-gate.circuit-flat.arduino-uno` | 2 | 79% | 100% | 63% | 33% | 83% | 63% | 88% | 67% | 2 | 3 |
| `33-inductive-no-flyback.circuit-flat.stc12c5a60s2` | 2 | 72% | 75% | 50% | 33% | 68% | 25% | 50% | 67% | 2 | 2 |
| `38-npn-switch.circuit` | 1 | 60% | 50% | 25% | 25% | 65% | 0% | 75% | 50% | 2 | 3 |
| `47-battery-led.circuit` | 1 | 57% | 50% | 0% | 33% | 100% | 100% | 100% | 100% | 2 | 2 |
| `49-lcd-hello.circuit-flat.arduino-mega` | 4 | 82% | 60% | 100% | 50% | 76% | 40% | 40% | 100% | 1 | 0 |
| `55-oled-hello.circuit.arduino-uno` | 4 | 66% | 60% | 20% | 50% | 84% | 40% | 80% | 100% | 1 | 3 |
| `74-ammeter.circuit` | 4 | 70% | 63% | 38% | 50% | 73% | 50% | 63% | 50% | 1 | 3 |
| `arduino-04-read-ascii-string.circuit` | 2 | 89% | 100% | 44% | 100% | 78% | 78% | 11% | 100% | 0 | 0 |
| `arduino-06-ping.circuit-flat.pico` | 2 | 58% | 0% | 40% | 50% | 58% | 20% | 20% | 50% | 0 | 1 |
| `arduino-sk-p06-light-theremin.circuit-flat` | 2 | 83% | 100% | 50% | 67% | 78% | 50% | 75% | 67% | 1 | 2 |
| `arduino-sk-p11-crystal-ball.circuit.attiny85` | 2 | 60% | 67% | 33% | 0% | 80% | 33% | 67% | 100% | 3 | 2 |
| `disp-sevenseg.circuit` | 3 | 91% | 100% | 57% | 100% | 79% | 50% | 43% | 100% | 0 | 1 |
| `lab-amp-horn.circuit` | 1 | 65% | 33% | 47% | 43% | 89% | 93% | 67% | 86% | 3 | 4 |
| `lab-applause-meter.circuit` | 1 | 65% | 38% | 56% | 42% | 92% | 94% | 75% | 92% | 7 | 3 |
| `lab-astable-blinker.circuit` | 1 | 55% | 27% | 13% | 33% | 80% | 33% | 87% | 78% | 6 | 11 |
| `lab-battery-threshold.circuit` | 1 | 56% | 47% | 33% | 0% | 80% | 20% | 80% | 100% | 13 | 8 |
| `lab-ce-vs-follower.circuit` | 1 | 54% | 21% | 57% | 13% | 76% | 43% | 64% | 75% | 6 | 2 |
| `lab-lc-oscillator.circuit` | 1 | 56% | 58% | 42% | 13% | 75% | 32% | 68% | 75% | 5 | 5 |
| `lab-led-light-sensor.circuit` | 1 | 56% | 56% | 22% | 17% | 86% | 78% | 67% | 83% | 4 | 5 |
| `lab-led-threshold.circuit` | 1 | 42% | 5% | 16% | 0% | 71% | 47% | 53% | 55% | 6 | 7 |
| `lab-liquid-level.circuit` | 1 | 63% | 50% | 67% | 0% | 83% | 33% | 83% | 100% | 7 | 1 |
| `lab-meter-shunt.circuit` | 1 | 50% | 6% | 31% | 30% | 79% | 56% | 56% | 80% | 5 | 5 |
| `lab-motor-speed.circuit` | 1 | 59% | 56% | 22% | 33% | 74% | 41% | 56% | 73% | 8 | 14 |
| `lab-nand-code-lock.circuit` | 5 | 71% | 68% | 58% | 50% | 86% | 79% | 63% | 90% | 4 | 4 |
| `lab-noise-drum.circuit` | 1 | 65% | 48% | 52% | 38% | 72% | 48% | 52% | 62% | 6 | 5 |
| `lab-power-matching.circuit` | 1 | 54% | 25% | 38% | 40% | 98% | 88% | 100% | 100% | 3 | 1 |
| `lab-toggle-flip-flop.circuit` | 1 | 46% | 22% | 17% | 18% | 77% | 57% | 48% | 82% | 9 | 8 |
| `lab-touch-darlington.circuit` | 1 | 62% | 36% | 36% | 38% | 78% | 64% | 64% | 63% | 4 | 5 |
| `lab-touch-paper.circuit` | 1 | 50% | 38% | 38% | 0% | 83% | 50% | 63% | 100% | 5 | 4 |
| `pc28-logic-interlock.circuit` | 5 | 70% | 63% | 38% | 50% | 86% | 88% | 75% | 67% | 2 | 2 |
| `pc90-74hc08-and-gate.circuit` | 5 | 70% | 57% | 43% | 50% | 83% | 43% | 71% | 100% | 2 | 2 |
| `pc93-nand-is-universal.circuit` | 5 | 87% | 77% | 69% | 88% | 71% | 46% | 46% | 63% | 1 | 2 |
| `pico03-two-tasks.circuit-flat` | 2 | 87% | 33% | 100% | 100% | 53% | 0% | 0% | 67% | 0 | 0 |
| `school-led-people-dog-3aa-220.circuit` | 3 | 58% | 33% | 30% | 29% | 78% | 52% | 67% | 71% | 7 | 8 |
| `school-miniorgan-107056.circuit` | 1 | 77% | 66% | 78% | 91% | 54% | 28% | 33% | 59% | 2 | 4 |

## Part orientation: kinds and roles

There are 132 two-pin parts across 32 goldens where schematizer's vertical/horizontal axis matches the golden and ours does not. 113 of them have at least one pin on GND/supply; 102 are rail-to-signal parts (the classic pull-up/pull-down/series-to-ground orientation). The gap is not spread evenly across kinds: the top rows below are the combinations to fix first.

A part is in this table when both engines drew it with two pins and the golden draws it with two pins. `golden V%` is the fraction the hand drawing stood upright (vertical); `ours agree%` / `schem agree%` are the fraction of those parts whose horizontal/vertical axis matches the golden; `schem agrees, ours not` is the n contributing to the O3 orient gap. Role is from the circuit nets on the part's two pins: `GND`, `supply`, `MCU pin`, `IC pin` (4+ pins), `3-pin part`, `2-pin part` or `open` (highest-priority non-open net category on that pin).

| kind | role (pin1-side – pin2-side) | n | golden V% | ours agree% | schem agree% | schem agrees, ours not |
|---|---|---:|---:|---:|---:|---:|
| resistor | supply–3-pin part | 16 | 100% | 13% | 94% | 14 |
| resistor | supply–2-pin part | 15 | 100% | 7% | 100% | 14 |
| resistor | GND–2-pin part | 18 | 83% | 39% | 83% | 11 |
| led | 3-pin part–2-pin part | 13 | 100% | 0% | 85% | 11 |
| vsource | GND–supply | 11 | 100% | 0% | 100% | 11 |
| resistor | GND–3-pin part | 13 | 100% | 15% | 92% | 10 |
| led | GND–2-pin part | 13 | 100% | 31% | 100% | 9 |
| resistor | GND–IC pin | 10 | 100% | 30% | 90% | 6 |
| resistor | supply–MCU pin | 9 | 100% | 33% | 89% | 5 |
| polarized_cap | GND–2-pin part | 4 | 100% | 0% | 100% | 4 |
| vsource | GND–2-pin part | 4 | 100% | 25% | 100% | 3 |
| voltmeter | GND–3-pin part | 4 | 100% | 0% | 75% | 3 |
| analog_meter | GND–2-pin part | 3 | 100% | 0% | 100% | 3 |
| resistor | 2-pin part–2-pin part | 11 | 55% | 36% | 55% | 2 |
| resistor | 3-pin part–2-pin part | 7 | 14% | 71% | 43% | 2 |
| button | supply–2-pin part | 3 | 100% | 33% | 100% | 2 |
| resistor | supply–IC pin | 2 | 100% | 0% | 100% | 2 |
| button | 3-pin part–2-pin part | 2 | 100% | 0% | 100% | 2 |
| resistor | GND–MCU pin | 4 | 100% | 25% | 25% | 1 |
| led | IC pin–2-pin part | 4 | 0% | 75% | 100% | 1 |
| button | GND–MCU pin | 2 | 100% | 0% | 50% | 1 |
| capacitor | GND–IC pin | 2 | 100% | 0% | 50% | 1 |
| inductor | 3-pin part–2-pin part | 1 | 100% | 0% | 100% | 1 |
| dc_motor | supply–2-pin part | 1 | 100% | 0% | 100% | 1 |
| buzzer | GND–MCU pin | 1 | 100% | 0% | 100% | 1 |
| tilt_sensor | GND–MCU pin | 1 | 100% | 0% | 100% | 1 |
| vsource | GND–IC pin | 1 | 100% | 0% | 100% | 1 |
| diode | GND–2-pin part | 1 | 100% | 0% | 100% | 1 |
| inductor | supply–3-pin part | 1 | 100% | 0% | 100% | 1 |
| capacitor | GND–3-pin part | 1 | 100% | 0% | 100% | 1 |
| led | GND–IC pin | 1 | 100% | 0% | 100% | 1 |
| analog_meter | GND–IC pin | 1 | 100% | 0% | 100% | 1 |
| voltmeter | GND–2-pin part | 1 | 100% | 0% | 100% | 1 |
| phototransistor | GND–3-pin part | 1 | 100% | 0% | 100% | 1 |
| diode | GND–IC pin | 1 | 100% | 0% | 100% | 1 |
| button | GND–3-pin part | 1 | 100% | 0% | 100% | 1 |
| resistor | IC pin–2-pin part | 10 | 70% | 40% | 30% | 0 |
| button | supply–3-pin part | 8 | 0% | 100% | 0% | 0 |
| capacitor | 3-pin part–3-pin part | 5 | 20% | 80% | 60% | 0 |
| resistor | 3-pin part–3-pin part | 5 | 0% | 100% | 20% | 0 |
| resistor | MCU pin–2-pin part | 3 | 100% | 67% | 33% | 0 |
| resistor | MCU pin–3-pin part | 2 | 0% | 100% | 50% | 0 |
| capacitor | IC pin–IC pin | 2 | 0% | 100% | 50% | 0 |
| polarized_cap | 3-pin part–3-pin part | 2 | 0% | 100% | 0% | 0 |
| switch | supply–3-pin part | 2 | 0% | 100% | 50% | 0 |
| potentiometer | supply–MCU pin | 1 | 0% | 100% | 0% | 0 |
| npn | GND–2-pin part | 1 | 0% | 100% | 0% | 0 |
| pi_pico | 3-pin part–2-pin part | 1 | 0% | 100% | 0% | 0 |

## Vertical order: pairs schematizer places as the golden does and we do not

Pairs joined by a non-supply signal net with both parts drawn by both engines; only pairs whose golden order is strict (outside the 12 px level band) and where schematizer's above/below agrees with the golden while ours does not.

Total such pairs: **137** across 34 goldens.

| golden | pair (above in golden → below in golden) | kind/role above | kind/role below | golden | ours | schematizer |
|---|---|---|---|---|---|---|
| `06-active-low-high.circuit` | led_low above mcu1 | led/MCU pin–2-pin part | mcu/2-pin part–2-pin part | led_low above mcu1 | level | led_low above mcu1 |
| `06-active-low-high.circuit` | r1 above led_low | led/MCU pin–2-pin part | resistor/supply–2-pin part | r1 above led_low | level | r1 above led_low |
| `06-active-low-high.circuit` | r2 above led_high | led/GND–2-pin part | resistor/MCU pin–2-pin part | r2 above led_high | level | r2 above led_high |
| `10-motor-speed.circuit.arduino-uno` | D_motor_pwm above Q_motor_pwm | diode/supply–3-pin part | npn/2-pin part–2-pin part | D_motor_pwm above Q_motor_pwm | level | D_motor_pwm above Q_motor_pwm |
| `10-motor-speed.circuit.arduino-uno` | MOTOR_motor_pwm above Q_motor_pwm | dc_motor/supply–3-pin part | npn/2-pin part–2-pin part | MOTOR_motor_pwm above Q_motor_pwm | Q_motor_pwm above MOTOR_motor_pwm | MOTOR_motor_pwm above Q_motor_pwm |
| `19-logic-or-gate.circuit-flat.arduino-uno` | R_PU_btnB above BTN_btnB | button/GND–MCU pin | resistor/supply–MCU pin | R_PU_btnB above BTN_btnB | BTN_btnB above R_PU_btnB | R_PU_btnB above BTN_btnB |
| `19-logic-or-gate.circuit-flat.arduino-uno` | R_PU_btnA above BTN_btnA | button/GND–MCU pin | resistor/supply–MCU pin | R_PU_btnA above BTN_btnA | BTN_btnA above R_PU_btnA | R_PU_btnA above BTN_btnA |
| `19-logic-or-gate.circuit-flat.arduino-uno` | R_PU_btnA above uno1 | resistor/supply–MCU pin | arduino_uno/2-pin part–2-pin part | R_PU_btnA above uno1 | uno1 above R_PU_btnA | R_PU_btnA above uno1 |
| `33-inductive-no-flyback.circuit-flat.stc12c5a60s2` | motor1 above l1 | inductor/3-pin part–2-pin part | dc_motor/supply–2-pin part | motor1 above l1 | level | motor1 above l1 |
| `33-inductive-no-flyback.circuit-flat.stc12c5a60s2` | l1 above q1 | inductor/3-pin part–2-pin part | tip120/2-pin part–2-pin part | l1 above q1 | level | l1 above q1 |
| `38-npn-switch.circuit` | btn1 above rb1 | button/supply–2-pin part | resistor/3-pin part–2-pin part | btn1 above rb1 | level | btn1 above rb1 |
| `38-npn-switch.circuit` | led1 above q1 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led1 above q1 | q1 above led1 | led1 above q1 |
| `38-npn-switch.circuit` | r1 above led1 | led/3-pin part–2-pin part | resistor/supply–2-pin part | r1 above led1 | level | r1 above led1 |
| `47-battery-led.circuit` | r1 above led1 | led/GND–2-pin part | resistor/2-pin part–2-pin part | r1 above led1 | led1 above r1 | r1 above led1 |
| `47-battery-led.circuit` | r1 above bat1 | vsource/GND–2-pin part | resistor/2-pin part–2-pin part | r1 above bat1 | bat1 above r1 | r1 above bat1 |
| `55-oled-hello.circuit.arduino-uno` | R_PU_sda above OLED | ssd1306/GND–supply | resistor/supply–MCU pin | R_PU_sda above OLED | level | R_PU_sda above OLED |
| `55-oled-hello.circuit.arduino-uno` | R_PU_scl above OLED | ssd1306/GND–supply | resistor/supply–MCU pin | R_PU_scl above OLED | OLED above R_PU_scl | R_PU_scl above OLED |
| `55-oled-hello.circuit.arduino-uno` | R_PU_scl above uno1 | resistor/supply–MCU pin | arduino_uno/IC pin–IC pin | R_PU_scl above uno1 | uno1 above R_PU_scl | R_PU_scl above uno1 |
| `74-ammeter.circuit` | load1 above shunt1 | potentiometer/supply–MCU pin | resistor/GND–MCU pin | load1 above shunt1 | shunt1 above load1 | load1 above shunt1 |
| `74-ammeter.circuit` | r_scl above lcd1 | char_lcd_i2c/MCU pin–MCU pin | resistor/supply–MCU pin | r_scl above lcd1 | lcd1 above r_scl | r_scl above lcd1 |
| `74-ammeter.circuit` | r_scl above nano | arduino_nano/IC pin–3-pin part | resistor/supply–MCU pin | r_scl above nano | nano above r_scl | r_scl above nano |
| `arduino-06-ping.circuit-flat.pico` | echoSeries above echoGround | resistor/GND–MCU pin | resistor/MCU pin–IC pin | echoSeries above echoGround | echoGround above echoSeries | echoSeries above echoGround |
| `arduino-sk-p06-light-theremin.circuit-flat` | LDR_ldr above MCU | ldr/supply–MCU pin | arduino_uno/2-pin part–2-pin part | LDR_ldr above MCU | level | LDR_ldr above MCU |
| `arduino-sk-p06-light-theremin.circuit-flat` | MCU above BUZZ_speaker | buzzer/GND–MCU pin | arduino_uno/2-pin part–2-pin part | MCU above BUZZ_speaker | level | MCU above BUZZ_speaker |
| `arduino-sk-p11-crystal-ball.circuit.attiny85` | MCU above R_PD_tilt | attiny85/GND–2-pin part | resistor/GND–MCU pin | MCU above R_PD_tilt | level | MCU above R_PD_tilt |
| `arduino-sk-p11-crystal-ball.circuit.attiny85` | R_PU_tilt above R_PD_tilt | resistor/GND–MCU pin | resistor/supply–MCU pin | R_PU_tilt above R_PD_tilt | R_PD_tilt above R_PU_tilt | R_PU_tilt above R_PD_tilt |
| `disp-sevenseg.circuit` | r_b above mcu1 | mcu/2-pin part–2-pin part | resistor/MCU pin–IC pin | r_b above mcu1 | mcu1 above r_b | r_b above mcu1 |
| `lab-amp-horn.circuit` | button_6 above resistor_7 | button/IC pin–2-pin part | resistor/GND–2-pin part | button_6 above resistor_7 | level | button_6 above resistor_7 |
| `lab-amp-horn.circuit` | capacitor_4 above lm386_3 | capacitor/IC pin–IC pin | lm386/GND–2-pin part | capacitor_4 above lm386_3 | lm386_3 above capacitor_4 | capacitor_4 above lm386_3 |
| `lab-amp-horn.circuit` | polarized_cap_8 above oscilloscope_10 | oscilloscope/IC pin–2-pin part | polarized_cap/IC pin–3-pin part | polarized_cap_8 above oscilloscope_10 | oscilloscope_10 above polarized_cap_8 | polarized_cap_8 above oscilloscope_10 |
| `lab-amp-horn.circuit` | capacitor_4 above button_6 | button/IC pin–2-pin part | capacitor/IC pin–IC pin | capacitor_4 above button_6 | button_6 above capacitor_4 | capacitor_4 above button_6 |
| `lab-applause-meter.circuit` | led above q1 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led above q1 | q1 above led | led above q1 |
| `lab-applause-meter.circuit` | cin above dclamp | capacitor/2-pin part–2-pin part | diode/GND–2-pin part | cin above dclamp | level | cin above dclamp |
| `lab-applause-meter.circuit` | clap above mic | button/2-pin part–2-pin part | vsource/GND–2-pin part | clap above mic | level | clap above mic |
| `lab-astable-blinker.circuit` | resistor_5 above led_6 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_5 above led_6 | level | resistor_5 above led_6 |
| `lab-astable-blinker.circuit` | led_6 above npn_3 | led/3-pin part–2-pin part | npn/3-pin part–2-pin part | led_6 above npn_3 | npn_3 above led_6 | led_6 above npn_3 |
| `lab-astable-blinker.circuit` | resistor_7 above led_8 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_7 above led_8 | level | resistor_7 above led_8 |
| `lab-astable-blinker.circuit` | polarized_cap_12 above npn_4 | npn/2-pin part–2-pin part | polarized_cap/3-pin part–3-pin part | polarized_cap_12 above npn_4 | npn_4 above polarized_cap_12 | polarized_cap_12 above npn_4 |
| `lab-astable-blinker.circuit` | resistor_11 above npn_4 | npn/2-pin part–2-pin part | resistor/supply–3-pin part | resistor_11 above npn_4 | level | resistor_11 above npn_4 |
| `lab-astable-blinker.circuit` | led_8 above npn_4 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_8 above npn_4 | level | led_8 above npn_4 |
| `lab-astable-blinker.circuit` | led_8 above polarized_cap_13 | led/3-pin part–2-pin part | polarized_cap/3-pin part–3-pin part | led_8 above polarized_cap_13 | level | led_8 above polarized_cap_13 |
| `lab-astable-blinker.circuit` | polarized_cap_13 above npn_4 | npn/2-pin part–2-pin part | polarized_cap/3-pin part–3-pin part | polarized_cap_13 above npn_4 | level | polarized_cap_13 above npn_4 |
| `lab-astable-blinker.circuit` | potentiometer_10 above npn_3 | npn/3-pin part–2-pin part | potentiometer/3-pin part–2-pin part | potentiometer_10 above npn_3 | npn_3 above potentiometer_10 | potentiometer_10 above npn_3 |
| `lab-astable-blinker.circuit` | potentiometer_10 above polarized_cap_13 | polarized_cap/3-pin part–3-pin part | potentiometer/3-pin part–2-pin part | potentiometer_10 above polarized_cap_13 | polarized_cap_13 above potentiometer_10 | potentiometer_10 above polarized_cap_13 |
| `lab-astable-blinker.circuit` | resistor_9 above potentiometer_10 | potentiometer/3-pin part–2-pin part | resistor/supply–3-pin part | resistor_9 above potentiometer_10 | level | resistor_9 above potentiometer_10 |
| `lab-battery-threshold.circuit` | resistor_6 above led_7 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_6 above led_7 | led_7 above resistor_6 | resistor_6 above led_7 |
| `lab-battery-threshold.circuit` | resistor_8 above npn_10 | npn/2-pin part–2-pin part | resistor/supply–3-pin part | resistor_8 above npn_10 | level | resistor_8 above npn_10 |
| `lab-battery-threshold.circuit` | resistor_11 above led_12 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_11 above led_12 | led_12 above resistor_11 | resistor_11 above led_12 |
| `lab-battery-threshold.circuit` | resistor_13 above npn_15 | npn/2-pin part–2-pin part | resistor/supply–3-pin part | resistor_13 above npn_15 | npn_15 above resistor_13 | resistor_13 above npn_15 |
| `lab-battery-threshold.circuit` | resistor_13 above resistor_14 | resistor/supply–3-pin part | resistor/GND–3-pin part | resistor_13 above resistor_14 | resistor_14 above resistor_13 | resistor_13 above resistor_14 |
| `lab-battery-threshold.circuit` | resistor_3 above resistor_4 | resistor/supply–3-pin part | resistor/GND–3-pin part | resistor_3 above resistor_4 | level | resistor_3 above resistor_4 |
| `lab-battery-threshold.circuit` | led_7 above npn_5 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_7 above npn_5 | level | led_7 above npn_5 |
| `lab-battery-threshold.circuit` | led_17 above npn_15 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_17 above npn_15 | level | led_17 above npn_15 |
| `lab-ce-vs-follower.circuit` | npn_5 above resistor_7 | npn/3-pin part–2-pin part | resistor/GND–3-pin part | npn_5 above resistor_7 | level | npn_5 above resistor_7 |
| `lab-ce-vs-follower.circuit` | npn_5 above npn_8 | npn/3-pin part–2-pin part | npn/supply–3-pin part | npn_5 above npn_8 | level | npn_5 above npn_8 |
| `lab-lc-oscillator.circuit` | resistor_8 above npn_6 | npn/3-pin part–2-pin part | resistor/supply–3-pin part | resistor_8 above npn_6 | npn_6 above resistor_8 | resistor_8 above npn_6 |
| `lab-lc-oscillator.circuit` | resistor_8 above polarized_cap_10 | polarized_cap/GND–3-pin part | resistor/supply–3-pin part | resistor_8 above polarized_cap_10 | polarized_cap_10 above resistor_8 | resistor_8 above polarized_cap_10 |
| `lab-lc-oscillator.circuit` | inductor_3 above capacitor_4 | capacitor/3-pin part–3-pin part | inductor/supply–3-pin part | inductor_3 above capacitor_4 | capacitor_4 above inductor_3 | inductor_3 above capacitor_4 |
| `lab-lc-oscillator.circuit` | npn_6 above capacitor_4 | capacitor/3-pin part–3-pin part | npn/3-pin part–2-pin part | npn_6 above capacitor_4 | level | npn_6 above capacitor_4 |
| `lab-lc-oscillator.circuit` | inductor_3 above oscilloscope_11 | inductor/supply–3-pin part | oscilloscope/3-pin part–3-pin part | inductor_3 above oscilloscope_11 | oscilloscope_11 above inductor_3 | inductor_3 above oscilloscope_11 |
| `lab-led-light-sensor.circuit` | r_f above sensor | resistor/IC pin–IC pin | led/GND–IC pin | r_f above sensor | sensor above r_f | r_f above sensor |
| `lab-led-light-sensor.circuit` | r_f above u1 | resistor/IC pin–IC pin | lm358/GND–supply | r_f above u1 | u1 above r_f | r_f above u1 |
| `lab-led-light-sensor.circuit` | r_top above pot | potentiometer/IC pin–2-pin part | resistor/supply–3-pin part | r_top above pot | level | r_top above pot |
| `lab-led-light-sensor.circuit` | r_led above lamp | led/GND–2-pin part | resistor/IC pin–2-pin part | r_led above lamp | level | r_led above lamp |
| `lab-led-light-sensor.circuit` | r_f above meter | analog_meter/GND–IC pin | resistor/IC pin–IC pin | r_f above meter | meter above r_f | r_f above meter |
| `lab-led-threshold.circuit` | u1 above r_yel | resistor/IC pin–2-pin part | lm358/GND–supply | u1 above r_yel | r_yel above u1 | u1 above r_yel |
| `lab-led-threshold.circuit` | am above led_red | ammeter/2-pin part–2-pin part | led/GND–2-pin part | am above led_red | level | am above led_red |
| `lab-led-threshold.circuit` | r_yel above led_yel | led/GND–2-pin part | resistor/IC pin–2-pin part | r_yel above led_yel | level | r_yel above led_yel |
| `lab-led-threshold.circuit` | r_grn above led_grn | led/GND–2-pin part | resistor/IC pin–2-pin part | r_grn above led_grn | level | r_grn above led_grn |
| `lab-led-threshold.circuit` | r_blu above led_blu | led/GND–2-pin part | resistor/IC pin–2-pin part | r_blu above led_blu | level | r_blu above led_blu |
| `lab-led-threshold.circuit` | r_red above am | ammeter/2-pin part–2-pin part | resistor/IC pin–2-pin part | r_red above am | level | r_red above am |
| `lab-led-threshold.circuit` | r_top above pot | potentiometer/IC pin–2-pin part | resistor/supply–3-pin part | r_top above pot | level | r_top above pot |
| `lab-liquid-level.circuit` | led_9 above npn_7 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_9 above npn_7 | npn_7 above led_9 | led_9 above npn_7 |
| `lab-meter-shunt.circuit` | r_a above ma_meter | analog_meter/GND–2-pin part | resistor/2-pin part–2-pin part | r_a above ma_meter | level | r_a above ma_meter |
| `lab-meter-shunt.circuit` | mt_meter above shunt_t | analog_meter/3-pin part–2-pin part | resistor/3-pin part–2-pin part | mt_meter above shunt_t | level | mt_meter above shunt_t |
| `lab-meter-shunt.circuit` | r_b above mb_meter | analog_meter/GND–2-pin part | resistor/2-pin part–2-pin part | r_b above mb_meter | level | r_b above mb_meter |
| `lab-meter-shunt.circuit` | r_feed above mt_meter | analog_meter/3-pin part–2-pin part | resistor/supply–3-pin part | r_feed above mt_meter | mt_meter above r_feed | r_feed above mt_meter |
| `lab-meter-shunt.circuit` | r_feed above shunt_sw | resistor/supply–3-pin part | slide_switch/2-pin part–2-pin part | r_feed above shunt_sw | shunt_sw above r_feed | r_feed above shunt_sw |
| `lab-motor-speed.circuit` | resistor_4 above capacitor_6 | capacitor/IC pin–IC pin | resistor/supply–IC pin | resistor_4 above capacitor_6 | capacitor_6 above resistor_4 | resistor_4 above capacitor_6 |
| `lab-motor-speed.circuit` | resistor_4 above resistor_5 | resistor/supply–IC pin | resistor/GND–IC pin | resistor_4 above resistor_5 | resistor_5 above resistor_4 | resistor_4 above resistor_5 |
| `lab-motor-speed.circuit` | resistor_4 above timer_555_7 | resistor/supply–IC pin | 555/GND–2-pin part | resistor_4 above timer_555_7 | timer_555_7 above resistor_4 | resistor_4 above timer_555_7 |
| `lab-motor-speed.circuit` | timer_555_7 above resistor_11 | resistor/IC pin–2-pin part | 555/GND–2-pin part | timer_555_7 above resistor_11 | level | timer_555_7 above resistor_11 |
| `lab-motor-speed.circuit` | resistor_8 above capacitor_9 | capacitor/GND–IC pin | resistor/supply–IC pin | resistor_8 above capacitor_9 | capacitor_9 above resistor_8 | resistor_8 above capacitor_9 |
| `lab-motor-speed.circuit` | resistor_11 above analog_meter_13 | analog_meter/GND–2-pin part | resistor/IC pin–2-pin part | resistor_11 above analog_meter_13 | analog_meter_13 above resistor_11 | resistor_11 above analog_meter_13 |
| `lab-motor-speed.circuit` | resistor_17 above analog_meter_13 | analog_meter/GND–2-pin part | resistor/IC pin–2-pin part | resistor_17 above analog_meter_13 | level | resistor_17 above analog_meter_13 |
| `lab-motor-speed.circuit` | resistor_11 above polarized_cap_12 | polarized_cap/GND–2-pin part | resistor/IC pin–2-pin part | resistor_11 above polarized_cap_12 | polarized_cap_12 above resistor_11 | resistor_11 above polarized_cap_12 |
| `lab-motor-speed.circuit` | resistor_17 above polarized_cap_12 | polarized_cap/GND–2-pin part | resistor/IC pin–2-pin part | resistor_17 above polarized_cap_12 | polarized_cap_12 above resistor_17 | resistor_17 above polarized_cap_12 |
| `lab-motor-speed.circuit` | resistor_14 above potentiometer_15 | potentiometer/IC pin–2-pin part | resistor/supply–3-pin part | resistor_14 above potentiometer_15 | level | resistor_14 above potentiometer_15 |
| `lab-motor-speed.circuit` | lm358_16 above resistor_18 | lm358/GND–supply | resistor/IC pin–2-pin part | lm358_16 above resistor_18 | resistor_18 above lm358_16 | lm358_16 above resistor_18 |
| `lab-motor-speed.circuit` | slide_switch_21 above resistor_18 | resistor/IC pin–2-pin part | slide_switch/IC pin–3-pin part | slide_switch_21 above resistor_18 | resistor_18 above slide_switch_21 | slide_switch_21 above resistor_18 |
| `lab-motor-speed.circuit` | resistor_17 above capacitor_19 | capacitor/IC pin–2-pin part | resistor/IC pin–2-pin part | resistor_17 above capacitor_19 | capacitor_19 above resistor_17 | resistor_17 above capacitor_19 |
| `lab-motor-speed.circuit` | dc_motor_encoder_3 above diode_23 | dc_motor_encoder/GND–3-pin part | diode/GND–IC pin | dc_motor_encoder_3 above diode_23 | diode_23 above dc_motor_encoder_3 | dc_motor_encoder_3 above diode_23 |
| `lab-nand-code-lock.circuit` | d1 above q1 | diode/supply–IC pin | npn/IC pin–2-pin part | d1 above q1 | level | d1 above q1 |
| `lab-nand-code-lock.circuit` | k1 above q1 | relay/supply–3-pin part | npn/IC pin–2-pin part | k1 above q1 | q1 above k1 | k1 above q1 |
| `lab-nand-code-lock.circuit` | rr above led_locked | led/GND–2-pin part | resistor/IC pin–2-pin part | rr above led_locked | level | rr above led_locked |
| `lab-nand-code-lock.circuit` | u2 above rb | resistor/IC pin–3-pin part | 74hc00/IC pin–IC pin | u2 above rb | level | u2 above rb |
| `lab-noise-drum.circuit` | resistor_8 above npn_6 | npn/2-pin part–2-pin part | resistor/supply–3-pin part | resistor_8 above npn_6 | npn_6 above resistor_8 | resistor_8 above npn_6 |
| `lab-noise-drum.circuit` | resistor_15 above polarized_cap_16 | polarized_cap/GND–2-pin part | resistor/2-pin part–2-pin part | resistor_15 above polarized_cap_16 | polarized_cap_16 above resistor_15 | resistor_15 above polarized_cap_16 |
| `lab-noise-drum.circuit` | resistor_3 above capacitor_5 | capacitor/3-pin part–3-pin part | resistor/supply–3-pin part | resistor_3 above capacitor_5 | capacitor_5 above resistor_3 | resistor_3 above capacitor_5 |
| `lab-noise-drum.circuit` | resistor_3 above npn_4 | npn/GND–2-pin part | resistor/supply–3-pin part | resistor_3 above npn_4 | npn_4 above resistor_3 | resistor_3 above npn_4 |
| `lab-noise-drum.circuit` | npn_10 above resistor_12 | npn/2-pin part–2-pin part | resistor/GND–3-pin part | npn_10 above resistor_12 | level | npn_10 above resistor_12 |
| `lab-power-matching.circuit` | am above load | ammeter/3-pin part–2-pin part | potentiometer/2-pin part–2-pin part | am above load | level | am above load |
| `lab-toggle-flip-flop.circuit` | resistor_7 above led_8 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_7 above led_8 | level | resistor_7 above led_8 |
| `lab-toggle-flip-flop.circuit` | led_8 above npn_4 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_8 above npn_4 | npn_4 above led_8 | led_8 above npn_4 |
| `lab-toggle-flip-flop.circuit` | resistor_10 above npn_4 | npn/2-pin part–2-pin part | resistor/3-pin part–3-pin part | resistor_10 above npn_4 | npn_4 above resistor_10 | resistor_10 above npn_4 |
| `lab-toggle-flip-flop.circuit` | resistor_10 above npn_3 | npn/2-pin part–2-pin part | resistor/3-pin part–3-pin part | resistor_10 above npn_3 | npn_3 above resistor_10 | resistor_10 above npn_3 |
| `lab-toggle-flip-flop.circuit` | resistor_9 above npn_4 | npn/2-pin part–2-pin part | resistor/3-pin part–3-pin part | resistor_9 above npn_4 | npn_4 above resistor_9 | resistor_9 above npn_4 |
| `lab-toggle-flip-flop.circuit` | resistor_5 above led_6 | led/3-pin part–2-pin part | resistor/supply–2-pin part | resistor_5 above led_6 | level | resistor_5 above led_6 |
| `lab-toggle-flip-flop.circuit` | led_6 above npn_3 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led_6 above npn_3 | npn_3 above led_6 | led_6 above npn_3 |
| `lab-toggle-flip-flop.circuit` | resistor_11 above npn_3 | npn/2-pin part–2-pin part | resistor/3-pin part–2-pin part | resistor_11 above npn_3 | npn_3 above resistor_11 | resistor_11 above npn_3 |
| `lab-touch-darlington.circuit` | r1 above led1 | led/3-pin part–2-pin part | resistor/supply–2-pin part | r1 above led1 | level | r1 above led1 |
| `lab-touch-darlington.circuit` | led2 above q2 | led/3-pin part–2-pin part | npn/3-pin part–2-pin part | led2 above q2 | q2 above led2 | led2 above q2 |
| `lab-touch-darlington.circuit` | led2 above q3 | led/3-pin part–2-pin part | npn/3-pin part–3-pin part | led2 above q3 | level | led2 above q3 |
| `lab-touch-darlington.circuit` | r2 above led2 | led/3-pin part–2-pin part | resistor/supply–2-pin part | r2 above led2 | level | r2 above led2 |
| `lab-touch-darlington.circuit` | led1 above q1 | led/3-pin part–2-pin part | npn/2-pin part–2-pin part | led1 above q1 | q1 above led1 | led1 above q1 |
| `lab-touch-paper.circuit` | pnp_7 above npn_5 | npn/3-pin part–2-pin part | pnp/3-pin part–2-pin part | pnp_7 above npn_5 | npn_5 above pnp_7 | pnp_7 above npn_5 |
| `lab-touch-paper.circuit` | resistor_6 above npn_5 | npn/3-pin part–2-pin part | resistor/supply–3-pin part | resistor_6 above npn_5 | npn_5 above resistor_6 | resistor_6 above npn_5 |
| `lab-touch-paper.circuit` | pnp_7 above led_9 | led/3-pin part–2-pin part | pnp/3-pin part–2-pin part | pnp_7 above led_9 | led_9 above pnp_7 | pnp_7 above led_9 |
| `lab-touch-paper.circuit` | led_9 above resistor_8 | led/3-pin part–2-pin part | resistor/GND–2-pin part | led_9 above resistor_8 | level | led_9 above resistor_8 |
| `pc28-logic-interlock.circuit` | sw_a above pull_a | resistor/GND–3-pin part | switch/supply–3-pin part | sw_a above pull_a | pull_a above sw_a | sw_a above pull_a |
| `pc28-logic-interlock.circuit` | sw_b above pull_b | resistor/GND–3-pin part | switch/supply–3-pin part | sw_b above pull_b | pull_b above sw_b | sw_b above pull_b |
| `pc90-74hc08-and-gate.circuit` | sw1 above ra | resistor/GND–IC pin | dip_switch_spst/supply–supply | sw1 above ra | ra above sw1 | sw1 above ra |
| `pc90-74hc08-and-gate.circuit` | sw1 above u1 | dip_switch_spst/supply–supply | 74hc08/IC pin–IC pin | sw1 above u1 | u1 above sw1 | sw1 above u1 |
| `pc93-nand-is-universal.circuit` | sw1 above ra | resistor/GND–IC pin | dip_switch_spst/supply–supply | sw1 above ra | ra above sw1 | sw1 above ra |
| `pc93-nand-is-universal.circuit` | sw1 above u1 | dip_switch_spst/supply–supply | 74hc00/IC pin–IC pin | sw1 above u1 | u1 above sw1 | sw1 above u1 |
| `school-led-people-dog-3aa-220.circuit` | resistor_5 above led_16 | led/2-pin part–2-pin part | resistor/supply–2-pin part | resistor_5 above led_16 | led_16 above resistor_5 | resistor_5 above led_16 |
| `school-led-people-dog-3aa-220.circuit` | resistor_5 above resistor_4 | resistor/2-pin part–open | resistor/supply–2-pin part | resistor_5 above resistor_4 | resistor_4 above resistor_5 | resistor_5 above resistor_4 |
| `school-led-people-dog-3aa-220.circuit` | resistor_3 above resistor_1 | resistor/GND–2-pin part | resistor/2-pin part–2-pin part | resistor_3 above resistor_1 | level | resistor_3 above resistor_1 |
| `school-led-people-dog-3aa-220.circuit` | resistor_10 above led_17 | led/2-pin part–2-pin part | resistor/2-pin part–2-pin part | resistor_10 above led_17 | led_17 above resistor_10 | resistor_10 above led_17 |
| `school-led-people-dog-3aa-220.circuit` | resistor_9 above led_17 | led/2-pin part–2-pin part | resistor/supply–2-pin part | resistor_9 above led_17 | level | resistor_9 above led_17 |
| `school-led-people-dog-3aa-220.circuit` | resistor_8 above resistor_6 | resistor/GND–2-pin part | resistor/2-pin part–2-pin part | resistor_8 above resistor_6 | level | resistor_8 above resistor_6 |
| `school-led-people-dog-3aa-220.circuit` | resistor_13 above resistor_11 | resistor/GND–2-pin part | resistor/2-pin part–2-pin part | resistor_13 above resistor_11 | resistor_11 above resistor_13 | resistor_13 above resistor_11 |
| `school-led-people-dog-3aa-220.circuit` | resistor_13 above resistor_12 | resistor/GND–2-pin part | resistor/2-pin part–2-pin part | resistor_13 above resistor_12 | resistor_12 above resistor_13 | resistor_13 above resistor_12 |
| `school-miniorgan-107056.circuit` | capacitor_5 above npn_3 | capacitor/3-pin part–3-pin part | npn/3-pin part–2-pin part | capacitor_5 above npn_3 | npn_3 above capacitor_5 | capacitor_5 above npn_3 |
| `school-miniorgan-107056.circuit` | pnp_4 above capacitor_5 | capacitor/3-pin part–3-pin part | pnp/3-pin part–2-pin part | pnp_4 above capacitor_5 | capacitor_5 above pnp_4 | pnp_4 above capacitor_5 |
| `school-miniorgan-107056.circuit` | pnp_4 above npn_3 | npn/3-pin part–2-pin part | pnp/3-pin part–2-pin part | pnp_4 above npn_3 | npn_3 above pnp_4 | pnp_4 above npn_3 |
| `school-miniorgan-107056.circuit` | pnp_4 above capacitor_6 | capacitor/3-pin part–3-pin part | pnp/3-pin part–2-pin part | pnp_4 above capacitor_6 | capacitor_6 above pnp_4 | pnp_4 above capacitor_6 |

Aggregated above/below combinations:

| above kind(role) → below kind(role) | count |
|---|---:|
| led(3-pin part–2-pin part) above npn(2-pin part–2-pin part) | 9 |
| resistor(supply–2-pin part) above led(3-pin part–2-pin part) | 9 |
| resistor(IC pin–2-pin part) above led(GND–2-pin part) | 5 |
| resistor(supply–3-pin part) above npn(2-pin part–2-pin part) | 4 |
| resistor(2-pin part–2-pin part) above resistor(GND–2-pin part) | 4 |
| resistor(supply–3-pin part) above potentiometer(IC pin–2-pin part) | 3 |
| resistor(3-pin part–3-pin part) above npn(2-pin part–2-pin part) | 3 |
| resistor(supply–MCU pin) above button(GND–MCU pin) | 2 |
| resistor(supply–MCU pin) above ssd1306(GND–supply) | 2 |
| led(3-pin part–2-pin part) above npn(3-pin part–2-pin part) | 2 |
| polarized_cap(3-pin part–3-pin part) above npn(2-pin part–2-pin part) | 2 |
| resistor(supply–3-pin part) above resistor(GND–3-pin part) | 2 |
| resistor(supply–3-pin part) above npn(3-pin part–2-pin part) | 2 |
| lm358(GND–supply) above resistor(IC pin–2-pin part) | 2 |
| resistor(2-pin part–2-pin part) above analog_meter(GND–2-pin part) | 2 |
| resistor(IC pin–2-pin part) above analog_meter(GND–2-pin part) | 2 |
| resistor(IC pin–2-pin part) above polarized_cap(GND–2-pin part) | 2 |
| pnp(3-pin part–2-pin part) above npn(3-pin part–2-pin part) | 2 |
| switch(supply–3-pin part) above resistor(GND–3-pin part) | 2 |
| dip_switch_spst(supply–supply) above resistor(GND–IC pin) | 2 |
| resistor(supply–2-pin part) above led(2-pin part–2-pin part) | 2 |
| pnp(3-pin part–2-pin part) above capacitor(3-pin part–3-pin part) | 2 |
| led(MCU pin–2-pin part) above mcu(2-pin part–2-pin part) | 1 |
| resistor(supply–2-pin part) above led(MCU pin–2-pin part) | 1 |
| resistor(MCU pin–2-pin part) above led(GND–2-pin part) | 1 |
| diode(supply–3-pin part) above npn(2-pin part–2-pin part) | 1 |
| dc_motor(supply–3-pin part) above npn(2-pin part–2-pin part) | 1 |
| resistor(supply–MCU pin) above arduino_uno(2-pin part–2-pin part) | 1 |
| dc_motor(supply–2-pin part) above inductor(3-pin part–2-pin part) | 1 |
| inductor(3-pin part–2-pin part) above tip120(2-pin part–2-pin part) | 1 |
| button(supply–2-pin part) above resistor(3-pin part–2-pin part) | 1 |
| resistor(2-pin part–2-pin part) above led(GND–2-pin part) | 1 |
| resistor(2-pin part–2-pin part) above vsource(GND–2-pin part) | 1 |
| resistor(supply–MCU pin) above arduino_uno(IC pin–IC pin) | 1 |
| potentiometer(supply–MCU pin) above resistor(GND–MCU pin) | 1 |
| resistor(supply–MCU pin) above char_lcd_i2c(MCU pin–MCU pin) | 1 |
| resistor(supply–MCU pin) above arduino_nano(IC pin–3-pin part) | 1 |
| resistor(MCU pin–IC pin) above resistor(GND–MCU pin) | 1 |
| ldr(supply–MCU pin) above arduino_uno(2-pin part–2-pin part) | 1 |
| arduino_uno(2-pin part–2-pin part) above buzzer(GND–MCU pin) | 1 |
| attiny85(GND–2-pin part) above resistor(GND–MCU pin) | 1 |
| resistor(supply–MCU pin) above resistor(GND–MCU pin) | 1 |
| resistor(MCU pin–IC pin) above mcu(2-pin part–2-pin part) | 1 |
| button(IC pin–2-pin part) above resistor(GND–2-pin part) | 1 |
| capacitor(IC pin–IC pin) above lm386(GND–2-pin part) | 1 |
| polarized_cap(IC pin–3-pin part) above oscilloscope(IC pin–2-pin part) | 1 |
| capacitor(IC pin–IC pin) above button(IC pin–2-pin part) | 1 |
| capacitor(2-pin part–2-pin part) above diode(GND–2-pin part) | 1 |
| button(2-pin part–2-pin part) above vsource(GND–2-pin part) | 1 |
| led(3-pin part–2-pin part) above polarized_cap(3-pin part–3-pin part) | 1 |
| potentiometer(3-pin part–2-pin part) above npn(3-pin part–2-pin part) | 1 |
| potentiometer(3-pin part–2-pin part) above polarized_cap(3-pin part–3-pin part) | 1 |
| resistor(supply–3-pin part) above potentiometer(3-pin part–2-pin part) | 1 |
| npn(3-pin part–2-pin part) above resistor(GND–3-pin part) | 1 |
| npn(3-pin part–2-pin part) above npn(supply–3-pin part) | 1 |
| resistor(supply–3-pin part) above polarized_cap(GND–3-pin part) | 1 |
| inductor(supply–3-pin part) above capacitor(3-pin part–3-pin part) | 1 |
| npn(3-pin part–2-pin part) above capacitor(3-pin part–3-pin part) | 1 |
| inductor(supply–3-pin part) above oscilloscope(3-pin part–3-pin part) | 1 |
| resistor(IC pin–IC pin) above led(GND–IC pin) | 1 |
| resistor(IC pin–IC pin) above lm358(GND–supply) | 1 |
| resistor(IC pin–IC pin) above analog_meter(GND–IC pin) | 1 |
| ammeter(2-pin part–2-pin part) above led(GND–2-pin part) | 1 |
| resistor(IC pin–2-pin part) above ammeter(2-pin part–2-pin part) | 1 |
| analog_meter(3-pin part–2-pin part) above resistor(3-pin part–2-pin part) | 1 |
| resistor(supply–3-pin part) above analog_meter(3-pin part–2-pin part) | 1 |
| resistor(supply–3-pin part) above slide_switch(2-pin part–2-pin part) | 1 |
| resistor(supply–IC pin) above capacitor(IC pin–IC pin) | 1 |
| resistor(supply–IC pin) above resistor(GND–IC pin) | 1 |
| resistor(supply–IC pin) above 555(GND–2-pin part) | 1 |
| 555(GND–2-pin part) above resistor(IC pin–2-pin part) | 1 |
| resistor(supply–IC pin) above capacitor(GND–IC pin) | 1 |
| slide_switch(IC pin–3-pin part) above resistor(IC pin–2-pin part) | 1 |
| resistor(IC pin–2-pin part) above capacitor(IC pin–2-pin part) | 1 |
| dc_motor_encoder(GND–3-pin part) above diode(GND–IC pin) | 1 |
| diode(supply–IC pin) above npn(IC pin–2-pin part) | 1 |
| relay(supply–3-pin part) above npn(IC pin–2-pin part) | 1 |
| 74hc00(IC pin–IC pin) above resistor(IC pin–3-pin part) | 1 |
| resistor(2-pin part–2-pin part) above polarized_cap(GND–2-pin part) | 1 |
| resistor(supply–3-pin part) above capacitor(3-pin part–3-pin part) | 1 |
| resistor(supply–3-pin part) above npn(GND–2-pin part) | 1 |
| npn(2-pin part–2-pin part) above resistor(GND–3-pin part) | 1 |
| ammeter(3-pin part–2-pin part) above potentiometer(2-pin part–2-pin part) | 1 |
| resistor(3-pin part–2-pin part) above npn(2-pin part–2-pin part) | 1 |
| led(3-pin part–2-pin part) above npn(3-pin part–3-pin part) | 1 |
| pnp(3-pin part–2-pin part) above led(3-pin part–2-pin part) | 1 |
| led(3-pin part–2-pin part) above resistor(GND–2-pin part) | 1 |
| dip_switch_spst(supply–supply) above 74hc08(IC pin–IC pin) | 1 |
| dip_switch_spst(supply–supply) above 74hc00(IC pin–IC pin) | 1 |
| resistor(supply–2-pin part) above resistor(2-pin part–open) | 1 |
| resistor(2-pin part–2-pin part) above led(2-pin part–2-pin part) | 1 |
| capacitor(3-pin part–3-pin part) above npn(3-pin part–2-pin part) | 1 |

## Per-golden parts where schematizer orientation agrees with golden and ours does not

### 06-active-low-high.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_high` | led | GND–2-pin part | 90 | 0 | 270 |
| `r1` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |

### 19-logic-or-gate.circuit-flat.arduino-uno (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `BTN_btnB` | button | GND–MCU pin | 90 | 0 flipped | 270 |
| `R_PU_btnA` | resistor | supply–MCU pin | 90 | 0 | 270 |

### 33-inductive-no-flyback.circuit-flat.stc12c5a60s2 (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `l1` | inductor | 3-pin part–2-pin part | 90 | 0 flipped | 270 |
| `motor1` | dc_motor | supply–2-pin part | 90 | 0 flipped | 270 |

### 38-npn-switch.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `btn1` | button | supply–2-pin part | 90 | 0 | 270 |
| `r1` | resistor | supply–2-pin part | 90 | 0 | 270 |

### 47-battery-led.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `bat1` | vsource | GND–2-pin part | 90 | 0 | 270 |
| `led1` | led | GND–2-pin part | 90 | 0 flipped | 270 |

### 49-lcd-hello.circuit-flat.arduino-mega (1)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `R_PU_scl` | resistor | supply–MCU pin | 90 | 0 flipped | 270 |

### 55-oled-hello.circuit.arduino-uno (1)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `R_PU_scl` | resistor | supply–MCU pin | 90 | 0 | 270 |

### 74-ammeter.circuit (1)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `r_scl` | resistor | supply–MCU pin | 90 | 0 flipped | 270 |

### arduino-sk-p06-light-theremin.circuit-flat (1)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `BUZZ_speaker` | buzzer | GND–MCU pin | 90 | 0 | 270 |

### arduino-sk-p11-crystal-ball.circuit.attiny85 (3)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `R_PD_tilt` | resistor | GND–MCU pin | 90 | 0 flipped | 270 |
| `R_PU_tilt` | resistor | supply–MCU pin | 90 | 0 | 270 |
| `TILT_tilt` | tilt_sensor | GND–MCU pin | 90 | 0 | 270 |

### lab-amp-horn.circuit (3)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `resistor_5` | resistor | GND–IC pin | 90 | 0 | 270 |
| `resistor_7` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `vsource_2` | vsource | GND–IC pin | 90 | 0 | 270 |

### lab-applause-meter.circuit (7)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `bat` | vsource | GND–2-pin part | 90 | 0 | 90 mirror x |
| `chold` | polarized_cap | GND–2-pin part | 90 | 0 flipped | 270 |
| `dclamp` | diode | GND–2-pin part | 270 | 0 | 90 |
| `led` | led | 3-pin part–2-pin part | 90 | 0 | 90 mirror x |
| `mic` | vsource | GND–2-pin part | 90 | 0 | 270 |
| `rl` | resistor | 2-pin part–2-pin part | 90 | 0 | 90 mirror x |
| `rrel` | resistor | GND–2-pin part | 90 | 0 flipped | 270 |

### lab-astable-blinker.circuit (6)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_6` | led | 3-pin part–2-pin part | 90 | 0 | 270 |
| `led_8` | led | 3-pin part–2-pin part | 90 | 0 | 90 mirror x |
| `resistor_5` | resistor | supply–2-pin part | 90 | 0 | 270 |
| `resistor_7` | resistor | supply–2-pin part | 90 | 0 | 90 mirror x |
| `resistor_9` | resistor | supply–3-pin part | 90 | 0 | 90 mirror x |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-battery-threshold.circuit (13)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_12` | led | 3-pin part–2-pin part | 90 | 0 | 270 |
| `led_17` | led | 3-pin part–2-pin part | 90 | 0 flipped | 270 |
| `led_7` | led | 3-pin part–2-pin part | 90 | 0 flipped | 270 |
| `resistor_11` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |
| `resistor_13` | resistor | supply–3-pin part | 90 | 0 flipped | 270 |
| `resistor_14` | resistor | GND–3-pin part | 90 | 0 flipped | 270 |
| `resistor_16` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |
| `resistor_3` | resistor | supply–3-pin part | 90 | 0 flipped | 270 |
| `resistor_4` | resistor | GND–3-pin part | 90 | 0 flipped | 270 |
| `resistor_6` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |
| `resistor_8` | resistor | supply–3-pin part | 90 | 0 | 270 |
| `resistor_9` | resistor | GND–3-pin part | 90 | 0 flipped | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-ce-vs-follower.circuit (6)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `resistor_3` | resistor | supply–3-pin part | 90 | 0 | 90 mirror x |
| `resistor_7` | resistor | GND–3-pin part | 90 | 0 | 270 |
| `resistor_9` | resistor | GND–3-pin part | 90 | 0 | 90 mirror x |
| `voltmeter_10` | voltmeter | GND–3-pin part | 90 | 0 | 270 |
| `voltmeter_11` | voltmeter | GND–3-pin part | 90 | 0 | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-lc-oscillator.circuit (5)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `capacitor_5` | capacitor | GND–3-pin part | 90 | 0 | 270 |
| `inductor_3` | inductor | supply–3-pin part | 90 | 0 | 270 |
| `resistor_8` | resistor | supply–3-pin part | 90 | 0 | 270 |
| `resistor_9` | resistor | GND–3-pin part | 90 | 0 flipped | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-led-light-sensor.circuit (4)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `lamp` | led | GND–2-pin part | 90 | 0 | 270 |
| `meter` | analog_meter | GND–IC pin | 90 | 0 | 270 |
| `r_top` | resistor | supply–3-pin part | 90 | 0 flipped | 270 |
| `sensor` | led | GND–IC pin | 270 | 0 | 90 |

### lab-led-threshold.circuit (6)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_blu` | led | GND–2-pin part | 90 | 0 flipped | 270 |
| `led_grn` | led | GND–2-pin part | 90 | 0 flipped | 270 |
| `led_red` | led | GND–2-pin part | 90 | 0 flipped | 270 |
| `led_yel` | led | GND–2-pin part | 90 | 0 flipped | 270 |
| `r_top` | resistor | supply–3-pin part | 90 | 0 | 90 mirror x |
| `vm` | voltmeter | GND–2-pin part | 90 | 0 | 270 |

### lab-liquid-level.circuit (7)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_4` | led | GND–2-pin part | 90 | 0 flipped | 270 |
| `led_9` | led | 3-pin part–2-pin part | 90 | 0 | 270 |
| `phototransistor_6` | phototransistor | GND–3-pin part | 90 | 0 | 270 |
| `resistor_3` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |
| `resistor_5` | resistor | supply–3-pin part | 90 | 0 | 270 |
| `resistor_8` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-meter-shunt.circuit (5)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `ma_meter` | analog_meter | GND–2-pin part | 90 | 0 | 270 |
| `mb_meter` | analog_meter | GND–2-pin part | 90 | 0 | 270 |
| `r_feed` | resistor | supply–3-pin part | 90 | 0 flipped | 270 |
| `shunt_a` | resistor | GND–2-pin part | 90 | 0 flipped | 270 |
| `shunt_b` | resistor | GND–2-pin part | 90 | 0 flipped | 270 |

### lab-motor-speed.circuit (8)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `analog_meter_13` | analog_meter | GND–2-pin part | 90 | 0 | 270 |
| `capacitor_9` | capacitor | GND–IC pin | 90 | 0 | 270 |
| `diode_23` | diode | GND–IC pin | 270 | 0 | 90 |
| `polarized_cap_12` | polarized_cap | GND–2-pin part | 90 | 0 | 270 |
| `resistor_14` | resistor | supply–3-pin part | 90 | 0 | 90 mirror x |
| `resistor_4` | resistor | supply–IC pin | 90 | 0 | 270 |
| `resistor_8` | resistor | supply–IC pin | 90 | 0 | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-nand-code-lock.circuit (4)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_locked` | led | GND–2-pin part | 90 | 0 | 270 |
| `rp1` | resistor | GND–IC pin | 90 | 0 | 270 |
| `rp2` | resistor | GND–IC pin | 90 | 0 | 270 |
| `rp3` | resistor | GND–IC pin | 90 | 0 | 270 |

### lab-noise-drum.circuit (6)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `button_14` | button | supply–2-pin part | 90 | 0 flipped | 270 |
| `polarized_cap_16` | polarized_cap | GND–2-pin part | 90 | 0 flipped | 270 |
| `resistor_12` | resistor | GND–3-pin part | 90 | 0 | 270 |
| `resistor_3` | resistor | supply–3-pin part | 90 | 0 flipped | 270 |
| `resistor_8` | resistor | supply–3-pin part | 90 | 0 | 90 mirror x |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-power-matching.circuit (3)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `r_int` | resistor | 2-pin part–2-pin part | 0 | 270 | 0 |
| `short_btn` | button | GND–3-pin part | 90 | 0 flipped | 270 |
| `vm_load` | voltmeter | GND–3-pin part | 90 | 0 | 270 |

### lab-toggle-flip-flop.circuit (9)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `button_13` | button | 3-pin part–2-pin part | 90 | 0 flipped | 90 |
| `button_14` | button | 3-pin part–2-pin part | 90 | 0 flipped | 90 |
| `led_6` | led | 3-pin part–2-pin part | 90 | 0 | 270 |
| `led_8` | led | 3-pin part–2-pin part | 90 | 0 | 90 mirror x |
| `polarized_cap_12` | polarized_cap | GND–2-pin part | 90 | 0 flipped | 270 |
| `resistor_11` | resistor | 3-pin part–2-pin part | 90 | 0 flipped | 90 |
| `resistor_5` | resistor | supply–2-pin part | 90 | 0 | 270 |
| `resistor_7` | resistor | supply–2-pin part | 90 | 0 | 90 mirror x |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### lab-touch-darlington.circuit (4)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `bat` | vsource | GND–supply | 90 | 0 | 270 |
| `led1` | led | 3-pin part–2-pin part | 90 | 0 | 90 mirror x |
| `r1` | resistor | supply–2-pin part | 90 | 0 | 90 mirror x |
| `r2` | resistor | supply–2-pin part | 90 | 0 flipped | 270 |

### lab-touch-paper.circuit (5)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led_9` | led | 3-pin part–2-pin part | 90 | 0 | 270 |
| `resistor_4` | resistor | GND–3-pin part | 90 | 0 | 90 mirror x |
| `resistor_6` | resistor | supply–3-pin part | 90 | 0 | 270 |
| `resistor_8` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `vsource_2` | vsource | GND–supply | 90 | 0 | 270 |

### pc28-logic-interlock.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `pull_b` | resistor | GND–3-pin part | 90 | 0 flipped | 270 |
| `r1` | resistor | 3-pin part–2-pin part | 0 | 90 | 0 |

### pc90-74hc08-and-gate.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `led1` | led | IC pin–2-pin part | 0 | 90 | 180 |
| `ra` | resistor | GND–IC pin | 90 | 0 flipped | 270 |

### pc93-nand-is-universal.circuit (1)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `ra` | resistor | GND–IC pin | 90 | 0 flipped | 270 |

### school-led-people-dog-3aa-220.circuit (7)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `resistor_1` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `resistor_11` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `resistor_12` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `resistor_14` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `resistor_5` | resistor | supply–2-pin part | 90 | 0 | 270 |
| `resistor_6` | resistor | GND–2-pin part | 90 | 0 | 270 |
| `resistor_7` | resistor | GND–2-pin part | 90 | 0 | 270 |

### school-miniorgan-107056.circuit (2)

| part | kind | role | golden rot | ours rot | schematizer rot |
|---|---|---|---:|---:|---:|
| `resistor_8` | resistor | GND–3-pin part | 90 | 0 flipped | 90 mirror x |
| `vcc_2` | vsource | GND–supply | 90 | 0 | 270 |

## How schematizer decides rotation (source reading)

The engine separates **convention orientation** (which orientations are allowed at all) from **placement/tension orientation** (which of the allowed orientations is kept).

- **Symbol pins carry directions.** In our adapter every left-side pin is emitted at 0° (`R`, wire leaves left) and every right-side pin at 180° (`L`, wire leaves right). `engine/loader.py` (`load_netlist`, `_make_part`) copies the pin orientation and the optional `symtx`; components with no `symtx` (ours) start at the identity transform. `engine/gen_schematic.py` (`preprocess_circuit.initialize`, `orient_conventionally`) converts pin angles to `R/L/U/D` and, when `symtx` is empty and the part has 1–44 pins, orients each part with `conventional_orientation()` from `engine/conventions.py`.

- **`orientation_cost(part, tx)` / `best_orientations` (`engine/conventions.py`).** For each of the 8 transforms (4 rotations × mirror) it scores pins whose net is a supply/ground rail: `rail_dir(net)` is `UP` for a power net (`is_power_net_name`, or a power-symbol net) and `DOWN` for a ground/negative rail (`is_ground_net_name`, matching GND/AGND/PGND/VSS/VEE/-...). A pin whose wire exits the wrong way costs `RAIL_COST = 10` once (sideways) or twice (backwards), overlapping across pins; `INPUT`/`OUTPUT` pin functions add a smaller `FLOW_COST = 1` for right-flow, but our generic pins are `PASSIVE`, so in this baseline the dominant term is rail direction. Parts with more than `MAX_ROTATED_PINS = 3` pins add `SIDEWAYS_IC_COST = 1000` if turned 90°/270°, which keeps ICs upright. `best_orientations()` returns all transforms tied for the minimum cost; `conventional_orientation()` returns the first such transform in the rotation/mirror enumeration starting from the part's current transform.

- **Why the baselines become upright.** A two-pin part with one pin on GND (or one on a supply rail) has a unique vertical orientation with the ground pin exiting downward (or the supply pin upward): both horizontal variants leave the rail pin sideway/backwards, and the opposite vertical variant leaves it backwards, so the rail-respecting upright transform wins. A part between two pure signal nets has `rail_dir = None` on both pins, so all 8 orientations cost 0 and the identity (horizontal) orientation is kept. A decoupling part between supply and GND has both pins pulling in opposite vertical directions; the matching upright or flipped-upright transform is the only zero-cost one. This is why schematizer's rotation correlates so strongly with the hand-drawn convention (vertical pull-up/pull-down/series-to-ground, horizontal signal-to-signal) while our projection currently only stands a two-lead part when `Stage 6b` finds a supply pin and a shared signal net of ≥3 pins, and only for non-generic art.

- **Placement interaction.** `engine/preplace.py` (`find_satellites`, `attach_satellites`, `_spots`) fixes a two-pin part that hangs off one wired pin beside that pin; `_spots` ranks orientations by `orientation_cost(part, lin)` scaled by `SAT_CONVENTION_COST = 1.0` per grid step, so convention compliance is traded against wire length/bends. `engine/place.py` (`adjust_orientations`, `net_tension_dist`, `OrientationCosts`) later considers only transforms in each part's `allowed_txs` (the tied minimum-cost orientations from `best_orientations`) and picks the one minimizing net tension / label overlap: among the equally convention-compliant orientations it straightens wires and stacks parts to match connected pin positions. `symtx` in the generic netlist (we emit none) would lock a part's orientation via `part.orientation_locked` and bypass `orient_conventionally`.

- **Relation to the golden.** The golden drawings follow the same human conventions: rail pins point to the power/ground glyphs, pull-ups/pull-downs and decoupling parts stand upright, two-terminal series parts align between their neighbours, and parts are stacked so signals flow across the sheet. Schematizer's convention cost is therefore not a trick or a golden lookup — it is the same drafting rule, encoded once in `conventions.py` and applied before force-directed placement.

