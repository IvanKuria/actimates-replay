# How I’m reading the tape

I kept the picture reader and the voice synthesizer separate because it’s very easy to hear what you’re expecting to hear. If you disagree with my playback, you can take the bytes from `events.json` and try a different synthesizer without having to read the tape again.

## Finding the line

A TV used to hide some of the outer picture behind the bezel. Some North American ActiMates recordings have a strip of bright and dark marks in that area. A single column through the strip can be enough. There’s no microphone input and the reader never uses the episode’s audio.

Replay looks in the leftmost 24 pixels of a 480-line recording. Every 480 pictures it tries a few brightness thresholds and starting rows, then checks promising positions against actual packets. A black border on its own doesn't count. You can override the choice if your transfer drifts.

At roughly 30 frames per second, odd and even lines carry separate fields. Each field holds 13 groups of 16 lines. At roughly 60 fps the reader takes one field per picture and alternates parity. This can work on a transfer that retained those original lines. If the conversion blended them, converting back to 480 rows won’t recover what was lost.

[Microsoft’s horizontal overscan patent](https://patents.google.com/patent/US6742188B1/en) describes the line layout. [The optical reader](../core/strip.mjs) checks the pattern for each nine-bit word. It accepts a start, a length and enough seven-bit pieces to reconstruct the bytes, including the trailing checksum. The byte sum has to be zero modulo 256. Bad words and incomplete packets get dropped. There’s no attempt to guess the missing bits.

## What comes out

**Speech** comes from a series of parameter frames. Replay reads types 4, 5 and 6 with zero, five and seven data bytes respectively. Each supported frame produces 200 samples at 10 kHz. The code unpacks energy, pitch and reflection coefficients, then uses pulses or noise to excite a lattice filter. The [quantization values](../core/levels.mjs) follow the [Texas Instruments speech synthesizer design manual](https://www.ti.com/lit/ml/spss011d/spss011d.pdf), Appendix B. The coefficients use a scale of 2,048.

I wrote [the playback model](../core/play.mjs) to make the lines intelligible. It won’t sound exactly like the original hardware. Unsupported repeat frames are skipped. A gap of more than seven 29.97 fps pictures (fourteen at 59.94) starts a new segment. Segments need at least three nonempty frames. Missing data can shorten a line, and one line can end up in several segments.

**Cues** are type 9 packets with a command and a parameter. When a command goes to several different channels within 106 ms, Replay shows one row and keeps the individual word positions. Another copy on a channel already in the group starts a new event. Count these groups as times the reader saw a command, not the number of things a toy said.

The [multidevice patent](https://patents.google.com/patent/US6353635B1/en) explains how one connection can address several devices. In the recordings I checked, service packets beginning with `E2` associate a product ID with a channel. Assignments vary. The JSON lists the IDs observed on each channel during the scan. It doesn’t assign a character name.

**Linked** means you picked a WAV. Replay applies it to that command and parameter on every channel in the current recording. It plays once per grouped event, starting at the first packet. That’s a way to audition a possible match. It doesn’t prove that different toys would make the same sound or that they’d start at precisely that instant. Use a WAV under 4 MB and up to ten seconds long. Links are cleared when you load a new tape. They never change the decoded CSV or JSON.

## Checking a result

Here’s what I got with the first release on a few transfers. The Barney test and the control use the same stretch of the same recording. Only the column changes.

| Sample | Frames | Valid packets | Speech segments | Cue events |
| --- | ---: | ---: | ---: | ---: |
| Barney, column 9 | 47,518 | 34,306 | 216 | 0 |
| Barney, column 35 | 47,518 | 0 | 0 | 0 |
| Arthur, short excerpt | 341 | 245 | 4 | 0 |
| Teletubbies, six-column strip | 48,084 | 19,816 | 0 | 80 |
| Included practice strip | 270 | 95 | 3 | 2 |

The two Barney columns were read at row 16 with a threshold of 79. Of the 34,306 valid packets, 14,867 were speech packets. The Arthur excerpt had speech on channels 3 and 4. The Teletubbies scan used columns 6 through 11 and automatic calibration. These are checks on specific copies. Only the last row is bundled for reuse. The [tests](../tests) also make a silent video from scratch when FFmpeg is installed.

## Files and timing

- `events.csv` has one row per event. Frames and word positions start at zero. Command and parameter are hexadecimal.
- `events.json` includes calibration changes, speech frames, cue destinations and counts. A rejected start is a possible packet start that didn’t pass the checks.
- A WAV for a channel starts at the beginning of the scan. A selected WAV starts at the line itself. Both are mono 16-bit PCM at 10 kHz.
- Times are estimated from frame rate and word position. They refer to when a command was sent. A physical toy can react later. Variable frame rates, dropped frames and gaps in a capture can shift the timing.
- `--from` is measured in seconds. The first picture in an excerpt is time zero in the results. The CLI also writes the requested offset in `sourceStart`.
- `.col` is one column and `.edge` is 24 columns. Both are headerless 8-bit grayscale, left to right and top to bottom, 480 rows per picture. Supply `--strip WIDTH` for other widths up to 128. Keep a note of the frame rate.

For a DVD transfer I’d try a short section before processing the whole thing.

```sh
node cli.mjs "input.mpg" first-pass --from 60 --seconds 20 --keep-column
node cli.mjs "input.mpg" fixed-column --from 60 --seconds 20 --column 9 --top 16 --threshold 79
node cli.mjs first-pass/measured.col check --report-only
```

If you only want a file to open in the browser, FFmpeg can save the left edge directly. This assumes a 480-line source. For a 59.94 fps strip, select the corresponding option under **Help** before opening it.

```sh
ffmpeg -i "input.mpg" -map 0:v:0 -an -t 3600 -vf "format=gray,crop=24:480:0:0" -fps_mode passthrough -f rawvideo tape.edge
```

## Software

The command line reader runs with Node.js 18 or later. For video files, install a recent FFmpeg with ffprobe. To make the same single-file browser version I use, run the following in the project folder.

```sh
npm ci
npm test
npm run build
```

Open `dist/index.html` directly. The test suite can also run without installing the browser dependencies. Video support depends on WebCodecs in the browser. The file reader runs in a local worker. There’s no upload endpoint or analytics client.

The original code is under the [MIT license](../LICENSE). The browser build bundles [Mediabunny 1.66.8](https://www.npmjs.com/package/mediabunny/v/1.66.8) by Vanilagy and contributors, under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). Its [unmodified source](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) is available from npm. Both licenses are included in the player under **Details**. FFmpeg is a separate installation.

This is an independent project. The download doesn’t include episodes, toy recordings or firmware.
