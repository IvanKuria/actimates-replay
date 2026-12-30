# ActiMates Replay

Someone in the comments of my [Barney video](https://www.youtube.com/watch?v=nJ9M1gatXN8&lc=UgyLwEp2jpIzODkzYyl4AaABAg) mentioned they’d been digitizing their childhood tapes and thought there was something wrong with the transfer because of this weird line on the left.

If you’re doing that, please keep a copy with the line in it. On one of the [Arthur recordings](https://www.youtube.com/watch?v=X22kvioKDwI), I got rid of the audio and cropped the video down to a single pixel wide and I could still hear Arthur and D.W. say “Yikes!” separately.

That line carried the extra dialogue for Microsoft’s ActiMates toys. A few of you asked what I used to read it, so I made a version you can run in your browser.

**[Open ActiMates Replay](https://ivankuria.github.io/actimates-replay/)** · [Download the offline version](https://github.com/IvanKuria/actimates-replay/releases/latest/download/actimates-replay.html)

[![The practice tape loaded in ActiMates Replay](docs/replay.png)](https://ivankuria.github.io/actimates-replay/)

## If you don’t have a tape

Press play. You should hear a little “hello.” I made that sound for the demo, encoded it into a strip of pixels and put it through the same reader that handles your recordings. You can save the strip under **Save → Practice tape** and open it again yourself.

## If you do

Start with the earliest transfer you have. Drag it onto the player or choose **Open file**. Everything runs locally, even if you’re using the web version. I don’t get a copy of your recording.

I’d start with a 480-line NTSC transfer at 29.97 or 59.94 fps in desktop Chrome or Edge. An H.264 MP4 is a good bet. If you have a DVD or an MPEG file, [keep the original and use FFmpeg](#terminal). The browser scans up to an hour at a time.

**Speech** means the picture carried enough information to synthesize the voice. Click a row to hear it. You can save a single line or a WAV for each channel with the pauses left in.

**Cue** is where I got stuck with Teletubbies. I could see when the TV was telling a toy to react, but I couldn’t get a voice out of the instruction alone. If you have a recording of that response, **Match WAV** lets you try it wherever that command and parameter show up in the file. Those rows say **Linked** so you can tell which sounds you supplied.

If nothing comes up, check the left edge of the original. Cropping, resizing and blending the two TV fields can wipe out the data. Plenty of recordings never had it to begin with.

## Terminal

With Node.js 18 or newer and FFmpeg on your path, run this from the project folder. The command line reader doesn’t need an npm install.

```sh
node cli.mjs "tape.mpg" results --keep-column
```

Pick a new folder for each run. You’ll get event times in CSV, the decoded data in JSON and a WAV for each channel that had speech. Open `results/measured.col` in the player to inspect just the picture column. For a 59.94 fps strip, check the box under **Help** first.

```sh
node cli.mjs "tape.mpg" excerpt --from 120 --seconds 30
node cli.mjs results/measured.col replay
node cli.mjs --help
```

The [reading notes](docs/format.md) cover the signal, timing, test results and how to build the browser version.

If you find something on a tape, [let me know what you heard](https://github.com/IvanKuria/actimates-replay/issues/new). The episode, timestamp and how you transferred it are especially helpful. Keep personal footage off the issue tracker.

[MIT license](LICENSE) · [Third-party software](docs/format.md#software)
