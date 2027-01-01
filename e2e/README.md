# End-to-end tests

[Maestro](https://maestro.mobile.dev) drives a test build of the Android app on an emulator. The app talks to a fake Chatwoot server on this computer (`server.js`), so no real server or contact is involved.

## Run

You need Maestro in `~/.maestro/bin`, an Android emulator that is already running, and everything that `scripts/build-android.sh` needs.

```sh
e2e/build.sh                            # after every change in the app
e2e/run.sh                              # everything
e2e/run.sh voice-message failed-send    # only these flows
```

`run.sh` ends with one line per flow and exits with an error if any flow fails. `e2e/out` then has:

- `screenshots/`: login, list, chat, 24-hour banner and settings at font sizes 1.0, 1.15 and 1.3. Look at them for cut text; nothing checks that automatically.
- `debug/`: the screen at the moment of each failure.
- `server.log`: every request.

## How it works

- The test build has its own package name (`<real package>.teste`) and installs next to the real app, which the tests never touch. It trusts only the certificate of the fake server, so it cannot reach a real one.
- The screen is as wide as on a Galaxy S24 Ultra (384 dp), with font size 1.15 and the app in Portuguese. `run.sh` puts the emulator back to its defaults at the end.
- The `login` flow signs in and saves the data of the app. The other flows start from that copy, with a clean server, so they run in any order or alone.
- Flows change the server with `scripts/control.js` (fail, hang, delays) and check what it received with `scripts/expect-sent.js`, which also fails on a duplicate.

## What it covers

| Flow                     | Checks                                                                      |
| ------------------------ | --------------------------------------------------------------------------- |
| `login`                  | Language, server address, email and password                                |
| `send-text`              | A double tap on send sends one message                                      |
| `sent-message-visible`   | The sent message shows at the bottom when the socket answers in 2 to 150 ms |
| `voice-message`          | A double tap on send uploads one Ogg file, marked as a voice message        |
| `failed-send`            | A failed message says so, survives a restart and is sent once on retry      |
| `killed-while-recording` | The recording is still there after the app is killed, and can be sent       |
| `reply-window-banner`    | The 24-hour banner shows only in the conversation outside the window        |
| `screenshots`            | Nothing by itself: the screenshots are for a person to look at              |

## Known bugs

`flows/known-bugs` has flows that fail because of a bug in the app. They only run by name, for example `e2e/run.sh known-bugs/double-tap-starts-recording`. After the fix, move the flow to `flows`.

## What it cannot cover

- Real WhatsApp: whether it accepts a message and how it shows it.
- How a recording sounds. The emulator records silence.
- Real calls, and recordings interrupted by one.
- Push notifications.
- Other Android versions and the changes that Samsung makes.
