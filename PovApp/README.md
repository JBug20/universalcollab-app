# UniversalCollab POV

A small app that only sends your POV to a UniversalCollab relay, for your collaborators' POV boxes. It has none of
UniversalCollab's stream controls, chat or layout tools.

1. **Relay:** sign in with the relay address, your username and your personal token (UniversalCollab: Settings →
   Relay → Personal login & server address), or make an account with the relay's join password.
2. **OBS:** your own OBS, with its WebSocket server on (Tools → WebSocket Server Settings) and the Source Record
   plugin installed for your OBS version.
3. **Your POV:** choose the scene to send, or leave it on Automatic (the scene on air without your VTuber model,
   alerts and chat), then Start. It is sent while the app is open, live or not, and the app says whether the relay
   receives it. Closing the app stops it.
4. **A collaborator's POV in your OBS (optional):** if you go live yourself, add a collaborator's POV to one of your
   OBS scenes (muted, removed when the app closes).

Needs relay 1.2.0-preview.3 or newer (preview.4 or newer for a collaborator's POV in your OBS while they are not
sending a POV feed). Collab must be active between you and the people who show your POV.

The app shares UniversalCollab's OBS and POV code (`DesktopSource/obs-link.cjs`, `obs-controls.cjs`,
`relay-video.cjs`); `build/build-pov.mjs` copies them into `shared/`. Run it while developing with
`npx electron PovApp` from the repo (it then uses `DesktopSource/` directly).
