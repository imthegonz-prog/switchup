# SwitchUp

Chat sends in song transitions (two YouTube videos + where they switch) and I react to them on stream.

- Send one in: https://imthegonz-prog.github.io/switchup/
- Stream page: https://imthegonz-prog.github.io/switchup/stream (host login)

## Stream page keys

| Key | |
|---|---|
| Space | play / stop |
| R | run back just the switch |
| N | next one |
| 1-9, 0 | rate it (0 = 10) |
| S | skip |
| H | clean view for OBS (window capture) |
| B | start song B if it gets stuck |

"Submissions: open" up top turns sending on/off.

## Setup notes

- Site is GitHub Pages off `main`. Push and it updates in a minute or so.
- Data + login is Firebase (`switchup-27ad9`). Rules are in `firestore.rules`. Paste them into Firestore > Rules to change who's a host.
- Viewer Twitch connect is just for showing their name/pfp. It uses the Twitch app's client ID in `js/config.js`.
