# SwitchUp

Chat sends in song transitions (two YouTube videos + where they switch) and I react to them on stream.

- Send one in: https://imthegonz-prog.github.io/switchup/
- Listen + vote: https://imthegonz-prog.github.io/switchup/listen.html (likes, dislikes, hearts, on-fire, leaderboard)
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

## Listen page

Anyone can play transitions and like / dislike / heart them (one vote each, they get a silent guest login).
Score = likes + 2x hearts - dislikes. "Hot" weighs that against how old it is, and the top 3 hot ones
with a score of 5+ get the on fire tag. Tweak FIRE_MIN / FIRE_SLOTS at the top of `js/listen.js`.

## Setup notes

- Site is GitHub Pages off `main`. Push and it updates in a minute or so.
- Data + login is Firebase (`switchup-27ad9`). Rules are in `firestore.rules`. Paste them into Firestore > Rules to change who's a host.
- Viewer Twitch connect is just for showing their name/pfp. It uses the Twitch app's client ID in `js/config.js`.
