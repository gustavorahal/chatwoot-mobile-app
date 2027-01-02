# End-to-end tests

[Maestro](https://maestro.mobile.dev) drives a test build of the Android app on an emulator. The app talks to a fake Chatwoot server on this computer (`server.js`), so no real server or contact is involved.

## Run

You need a Mac, Maestro in `~/.maestro/bin`, everything that `scripts/build-android.sh` needs, and a running Android emulator with the system in English (the flows use the labels of its photo picker).

```sh
e2e/build.sh                            # after every change in the app
e2e/run.sh                              # everything
e2e/run.sh voice-message failed-send    # only these flows
```

`run.sh` ends with one line per flow and exits with an error if any flow fails. `e2e/out` then has:

- `screenshots/`: login, list, chat, message menu, chosen photos, 24-hour banner, offline bar and settings at font sizes 1.0, 1.15 and 1.3, and the photo viewer with both kinds of navigation. Look at them for cut text; nothing checks that automatically.
- `debug/`: the screen at the moment of each failure.
- `server.log`: every request.

Only one tool can read the screen of an Android device at a time. If Maestro says that its driver did not start, close the other tool (for example `agent-device`).

## How it works

- The test build has its own package name (`<real package>.teste`) and installs next to the real app, which the tests never touch. It trusts only the certificate of the fake server, so it cannot reach a real one.
- The screen is as wide as on a Galaxy S24 Ultra (384 dp), with font size 1.15 and the app in Portuguese. `run.sh` puts the emulator back to its defaults at the end.
- The `login` flow signs in and saves the data of the app. The other flows start from that copy, with a clean server, so they run in any order or alone.
- `photos.js` creates the test photos: a portrait of more than 5 MB that is only upright through its EXIF data, a HEIC and a small JPEG.
- Flows change the server and the network with `scripts/control.js` (fail, drop, delay, offline) and check what it received with `scripts/expect-sent.js`, which also fails on a duplicate.

## What it covers

| Flow                            | Checks                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `login`                         | Language, server address, email and password                                        |
| `send-text`                     | A double tap on send sends one message                                              |
| `sent-message-visible`          | The sent message shows at the bottom when the socket answers in 2 to 150 ms         |
| `failed-send`                   | A failed message says so, survives a restart and is sent once on retry              |
| `voice-message`                 | A double tap on send uploads one Ogg file, marked as a voice message                |
| `killed-while-recording`        | The recording is still there after the app is killed, and can be sent               |
| `leaving-a-recording`           | Going back during a recording asks before it discards it                            |
| `voice-message-during-catch-up` | A recording sent while the app fetches what it missed arrives once                  |
| `photos-in-order`               | Three photos arrive in the picked order, one per message, upright, JPEG, up to 5 MB |
| `photos-connection-lost`        | After a lost connection the other photos fail, and each is sent once on retry       |
| `photo-as-document`             | The file arrives byte for byte the same, as `application/octet-stream`              |
| `received-photo`                | Saving and sharing from the menu and the viewer, without a permission prompt        |
| `catch-up`                      | 25 messages and a failed status from while the phone was offline show up, in order  |
| `failed-refresh`                | The list stays on screen when the server does not answer                            |
| `reply-window-reopens`          | The 24-hour banner goes away when the app comes back to the front                   |
| `reply-window-banner`           | The 24-hour banner shows only in the conversation outside the window                |
| `opened-by-notification`        | A cold start through the link of a notification: messages, live updates and back    |
| `screenshots`                   | Nothing by itself: the screenshots are for a person to look at                      |

## Known bugs

`flows/known-bugs` has flows that fail because of a bug in the app. They only run by name, for example `e2e/run.sh known-bugs/double-tap-starts-recording`. After the fix, move the flow to `flows`.

## What it cannot cover

- Real WhatsApp: whether it accepts a message and how it shows it.
- How a recording sounds. The emulator records silence.
- Real calls, and recordings interrupted by one.
- The push itself. The flow opens the link that a tapped notification would open.
- The original name of a photo. Android's photo picker gives apps a number instead, such as `21.jpg`.
- Other Android versions and the changes that Samsung makes.
