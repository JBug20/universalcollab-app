# Windows test checklist: 1.2.0-preview.2 to .4

Tick each box on a Windows PC with the "with OBS" installer. Everything here was tested in a simulated setup (fake OBS, relay and Stream Deck), not yet on real Windows. Write down anything that doesn't match, with a screenshot.

You need:
- the joined installer `UniversalCollab-Private-Setup-1.2.0-preview.2-with-OBS.exe`;
- a relay connection;
- at least two destinations, ideally Twitch plus YouTube or Kick;
- about an hour.

## 1. Install (preview.2)

- [ ] `join-installer.cmd` shows a SHA-256 ending in `…6c9ed`.
- [ ] Close UniversalCollab and the included OBS (tray icon → Exit) first.
- [ ] Run the installer. Windows may warn about an unknown publisher: choose More info → Run anyway.
- [ ] If UniversalCollab is still open, the installer asks you to close it, with Retry and Cancel.
- [ ] It installs to `%LOCALAPPDATA%\Programs\UniversalCollabPrivate`, the same folder as before.
- [ ] The Start menu has **UniversalCollab Private**; Settings → Apps shows **UniversalCollab Private Preview (with OBS Studio)**, version 1.2.0-preview.2.
- [ ] The app opens with your accounts, relay servers and layout as before.
- [ ] Help → About shows 1.2.0-preview.2.

## 2. OBS start-up and shut-down

- [ ] **Included OBS:** it starts in the tray and the app connects (OBS: Connected). No "Safe Mode" question appears, even after OBS was ended in Task Manager.
- [ ] **Your own OBS** (Settings → OBS → OBS to use → your own):
  - [ ] "Start my OBS with UniversalCollab" starts it in the tray.
  - [ ] "Close my OBS when UniversalCollab closes" closes it with the app.
- [ ] End your own OBS in Task Manager, then open it by hand. It does **not** ask about Safe Mode if UniversalCollab closed it.
- [ ] Open OBS by hand and choose **Safe Mode** when asked. Within about 20 seconds the notice line says "OBS is open but not accepting connections…". Reopen OBS normally: it reconnects and says "OBS connected."
- [ ] Settings → OBS set to **My own OBS installation** while only the included OBS is open: the box says the open OBS is the included one, and **Use the included OBS** switches to it and connects.
- [ ] Your own OBS open with its WebSocket server turned off (Tools → WebSocket Server Settings): the box says what to tick and which port, and **OBS connection settings** opens Connect OBS.
- [ ] Close UniversalCollab, then open it again straight away while it's still closing OBS. There's no "Object has been destroyed" error, and the app opens once the old one has finished.

- [ ] **OBS window** (Settings → OBS, included OBS): Open OBS window shows it; Hide OBS window puts it back in the tray. Afterwards OBS's own tray icon → Show / Hide and its minimise button still work, in any order. The window always opens on a screen (also after a monitor was unplugged). Right after OBS starts in the tray (window never shown yet), the first Open OBS window shows it and it stays open, in front of UniversalCollab. After restarting UniversalCollab while OBS kept running, Open OBS window still works. If it fails, the message ends with a reason in brackets: note it. **Tools → Show OBS window** shows OBS too, for the included OBS and for your own OBS, also when OBS thinks its window is open but it is off every screen (it is moved to the middle of the main screen). **Reset OBS window position** (Settings → OBS, included OBS) restarts OBS and opens its window in the middle of the main screen. Your own OBS, started by UniversalCollab, no longer opens off-screen after a monitor was unplugged. With a second display that is switched off (or a dummy plug / virtual display) and OBS last open on it, Tools → Show OBS window brings OBS to the screen UniversalCollab is on; the message ends with a report in brackets (was=… now=… screen=…). Hide OBS window never leaves the tray saying Hide while nothing is on screen.
- [ ] **Closing always works:** make a vertical clip and close UniversalCollab while it is being made: the app closes completely (nothing left in Task Manager → Details for StreamRelay.exe after about 20 seconds), and opening it again works. Also try closing it while OBS is not responding: it still closes within about 20 seconds.

## 2b. Tool windows (UI rework)

- [ ] Open Tools → Live captions and Tools → Stream labels: both open as windows, and the rest of the app still works while they are open (click a scene, type in chat).
- [ ] Drag a window by its title bar; resize it from any edge or the bottom-right corner; long windows scroll while the title bar with × stays at the top.
- [ ] Close it (× or Escape) and open it again: same place and size. Double-click the title bar: back to the middle at its normal size.
- [ ] Click a window behind another: it comes to the front.
- [ ] Pin → Pin right: the window becomes a panel in the right column, with a divider to resize it against the panel above. Close it and open it again from Tools: it opens in the same place in the layout. Float: it is a window again where it was before.
- [ ] Make the UniversalCollab window small: open windows stay reachable on screen.

## 2b2. Tools menu (UI rework)

- [ ] Tools shows four groups (On screen, Going live, Recording & clips, Controls), Find a tool or setting, and Relay Admin. Connection items are only in ⚙ Settings; Show OBS window is in View.
- [ ] Each group opens one window with its tools listed down the side; clicking another tool swaps it in the same window. Close it and open the group again: it opens on the tool you used last.
- [ ] Opening a tool from elsewhere (Stream controls ⋯ → Check stream readiness, the stream report at the end of a broadcast) opens it inside its group window.
- [ ] A group window moves, resizes and pins like any window. A tool you pinned on its own in preview.48–50 stays pinned on its own.
- [ ] Ctrl+K (or Tools → Find a tool or setting): type "capt" → Live captions; "kick" → Platform connections; Enter opens it, Escape closes the search.

## 2b3. Panels (UI rework)

- [ ] Panels use main's rework (1.2.0-preview.56): drag a panel's title bar to a column (start, middle or end); right-click a title bar → Pop out floats it, Dock back returns it, Open in a new window puts it in its own window (e.g. on a second monitor), Remove hides it.
- [ ] Chat settings → Read chat aloud (chat voice from main): Test speaks; the OBS link plays it on stream; volume and Mute work.
- [ ] With a small window (e.g. 1366×768) Stream controls scrolls to show Destination health; every panel scrolls when it is too small, with its title bar staying at the top.
- [ ] The dividers between panels and columns show a short line and light up under the mouse.

## 2d2. Collaborators' POV before going live (needs relay 1.2.0-preview.3, app 1.2.0-preview.59 on both PCs)

- [ ] Install relay 1.2.0-preview.3 (UniversalCollab-ServerUpdate-1.2.0-preview.3.zip). Its first console line says UNIVERSALCOLLAB 1.2.0-preview.3; the panel's Stop button stops it.
- [ ] Person A: Settings → OBS → POV feed set up, then tick "Send my POV to the relay when I'm not live" (off by default). The settings say "Sending when not live is on". OBS → the POV scene → Filters → UniversalCollab POV feed → Stream mode: Always.
- [ ] Person B (with Collab active with A): Tools → Going live → Collaborators' POV lists A; the Collab menu shows "Preview A's POV". Preview POV shows A's POV (no model), muted, within a few seconds, with neither person live.
- [ ] A unticks the box: within a few seconds B's preview stops ("no longer sharing"), and A's OBS filter is back to Stream mode: Streaming.
- [ ] A disconnects from the relay with the box ticked: OBS's filter goes back to Streaming; reconnecting turns it back to Always.
- [ ] Someone without Collab with A cannot see A in the list.
- [ ] B streams while A only plays (UniversalCollab and OBS open, box ticked, not streaming): A's box shows A's POV on B's stream.

## 2d3. Collaborators' POV boxes in recordings (needs relay 1.2.0-preview.4, app 1.2.0-preview.61)

- [ ] Relay layout has a POV box for a collaborator (e.g. JBug), and Collab is active. Settings → OBS → Recording scene: "Start Recording records" is the recording scene (or Both), and "Include collaborators' POV boxes" is ticked (on by default).
- [ ] Start Recording while the collaborator is live (or sharing a POV preview): within a few seconds OBS's recording scene gets a source "UC collab POV - <name>" in the same place as their box, muted, showing their POV (or their stream if they have no POV feed). The stream itself is unchanged.
- [ ] Stop Recording: the source is removed from OBS. The recorded file shows their box for the time it was there.
- [ ] Move or resize a box in OBS (or Stream layout → OBS scene) while recording, then stop: the next recording puts it where you left it.
- [ ] Settings → OBS → Recording scene → Arrange POV boxes (not recording): the boxes appear in the recording scene now; move them, then Save box positions: they are removed and the next recording uses those places. Use relay layout positions goes back to the layout's places.
- [ ] Untick the option: the next recording has no boxes.
- [ ] Close UniversalCollab while recording, open it again: the leftover source is removed once OBS connects and nothing is recording.

## 2d4. Game in recording file names (1.2.0-preview.66)

- [ ] Settings → OBS: "Add the game to recording file names" is ticked; with a game in New stream (or a Twitch / Kick category) the line under it shows the next file name with the game.
- [ ] Start Recording: OBS's recording is named like "2026-12-23 20-15-03 Monster Hunter Wilds.mkv"; the recording scene's like "2026-12-23 20-15-03 Monster Hunter Wilds Recording scene.mkv"; the caption transcript (.srt) still gets the same name.
- [ ] Change the game and record again: only the new game is in the name. Untick the option: back to your own OBS name format.

## 2e. Relay moved to a new address

- [ ] Settings → Relay: the Relay server list shows each saved relay's full name.
- [ ] Change address → enter the new address (e.g. 66.59.211.162:25567, http:// optional) → Save address → Connect: it connects with the same login; Relay Admin still knows this PC as the owner.

## 2d. POV feed (needs relay 1.2.0-preview.2)

- [ ] Install relay 1.2.0-preview.2 on the server (UniversalCollab-ServerUpdate-1.2.0-preview.2.zip, see its UPDATE notes). Tools → Relay Admin shows the new version; Kick still stays connected and the status bar still shows My storage.
- [ ] One click (1.2.0-preview.55): with OBS on your main scene and POV scene left on "Automatic", Set up POV feed makes "<scene> POV" without your VTuber model/alerts/chat and sets it up. If it can't, the reason stays under the buttons.
- [ ] Settings → OBS → POV feed → Make a POV scene from another scene: choose your game scene; your VTuber model (and alerts/chat) are ticked to leave out. Make POV scene adds "<scene> POV" in OBS with everything else in the same places.
- [ ] Choose the POV scene, 1280×720 and 30 fps, Set up POV feed. OBS → the scene → Filters shows "UniversalCollab POV feed" (Source Record, Stream mode: Streaming).
- [ ] Start the stream: Settings → OBS → POV feed says "The relay is receiving it". In a collaborator's stream your POV box shows the POV scene (no model) within a few seconds; your own stream is unchanged.
- [ ] Stop OBS's POV feed (Turn off): within a few seconds collaborators' POV box shows your whole stream again.
- [ ] Automatic start: with a POV scene chosen and "Start my POV feed automatically" ticked, reconnect to the relay: the notice says "POV feed ready". After Turn off it does not come back by itself.
- [ ] Check stream readiness lists the POV feed among the encodes; Connection test leaves room for it; OBS Stats shows no extra lag at 720p 30 fps.
- [ ] Try 1920×1080 and 60 fps: it works; the load check and Connection test account for the extra.

## 2b4. Settings sections (UI rework 4)

- [ ] Settings shows Recording scene, Vertical (9:16) and POV feed indented under OBS. Each shows only its own settings; OBS shows the connection, video and recording basics.
- [ ] Scroll a long Settings page: the sidebar stays in view.
- [ ] Ctrl+K "pov" or "recording scene" opens that section.

## 2c. OBS scenes in the main window (UI rework)

- [ ] With OBS connected, the Stream layout panel's title bar shows **OBS scene** and **Relay layout**. Click OBS scene: the main preview shows the OBS scene on OBS's program with its sources outlined, and the sources list beside it. The choice is kept after restarting the app.
- [ ] Drag a source to move it, drag the red handles to resize (Shift stretches, Alt crops), right-click for Fit / Centre / Rotate / Flip: OBS changes at the same time. Ctrl+Z undoes.
- [ ] Click a source in the list to select it; 👁 hides it, 🔓 locks it; ▲ ▼ change its order; Remove takes it out of the scene (asks first); + Add opens Add OBS source for this scene.
- [ ] Click another scene in the OBS scenes panel (or switch in OBS): the preview follows it. Pick another scene from the list above the preview to edit it without switching OBS.
- [ ] With the OBS preview set to Live video (Settings → OBS → Preview type), the scene on air shows as live video; another scene shows pictures about once a second. While streaming, the OBS Stats dock shows no extra lag from the preview.
- [ ] Relay layout brings the relay layout back. Tools → Edit OBS scene on screen still opens the editor as a window when the panel shows the relay layout.

## 3. Streaming

- [ ] New stream with two or more destinations → Create & prepare → Start Stream: every destination goes green in Destination health.
- [ ] Hovering a Destination health icon shows kbps and fps; clicking it shows Restart and Pause.
- [ ] Kick stays connected (no reconnect loop).
- [ ] **Twitch quality check:**
  - [ ] Set Twitch to 720p while YouTube or Kick is at source size: a yellow warning appears under "Stream to".
  - [ ] Create & prepare then asks first.
  - [ ] Set all destinations the same: no warning.
- [ ] **Destination drop alert:** pause or end one destination on the platform side, or pull its stream key.
  - [ ] After about 20 seconds you hear two falling tones.
  - [ ] The notice line says "<platform> stopped receiving your stream".
  - [ ] Destination health shows the warning.
  - [ ] When it is back: a softer sound and "<platform> is receiving your stream again".
  - [ ] "Alert sound when a destination drops" turns the sound off.
- [ ] Stream controls on a short window (e.g. 1280×800): Destination health is not cut off; scroll if needed.

- [ ] **Readiness check** (Tools → Check stream readiness, or Stream controls ⋯ → Check readiness):
  - [ ] Before preparing a stream it says "Not ready" and lists what's missing.
  - [ ] Set OBS to an HEVC or AV1 encoder: it's listed under "Fix before going live". Set it back to H.264: it's ready.
  - [ ] Nothing in OBS or the relay changes just by checking.

- [ ] **Themes** (Settings → Appearance):
  - [ ] Try each theme. Text stays readable, warnings stay red/yellow/green, and the stream preview stays black.
  - [ ] The chosen theme is still there after restarting the app.
  - [ ] Dark purple puts everything back exactly.

- [ ] **Edit OBS scene on screen** (OBS sources → Edit on screen…, or Tools → Edit OBS scene on screen):
  - [ ] The scene's picture shows with a box around each visible source, in the same places as in OBS.
  - [ ] Drag a source: it moves in OBS too. Near an edge, the centre or another source it snaps (yellow line); hold Ctrl to place freely.
  - [ ] Drag a corner handle: it keeps its shape. Hold Shift: it stretches. Edge handles stretch one side.
  - [ ] Alt+drag a handle: it crops, like Alt in OBS.
  - [ ] Right-click: Fit to screen, Stretch, Centre, Rotate 90°, Flip, Reset, Bring forward, Send backward, Hide and Lock all match OBS.
  - [ ] Arrow keys nudge 1 px (Shift: 10 px); Ctrl+Z undoes the last change.
  - [ ] Lock a source (🔓 → 🔒): it can't be moved here or in OBS. Rotated sources move but are not resized by handles.
  - [ ] Edit a scene that is not live (e.g. BRB): the stream does not change.

- [ ] **Relay layout handles** (Stream layout): select an item; it has 8 handles. Corners keep the shape, Shift stretches, edges stretch one side and snap. Right-click: Fit to screen, Stretch to screen, Centre horizontally / vertically, Undo. Ctrl+Z undoes moves and resizes.
- [ ] **Live performance warnings** (status bar): while OBS streams normally, the bar shows "OBS frames OK" after about 15 seconds; hovering shows rendering, encoding and dropped frames over the last 30 seconds. Overload OBS on purpose (e.g. set it to 120 fps with the recording scene and vertical recording on): within about 30 seconds the bar shows "⚠ OBS encoding …%" in yellow or red, and the notice line says what to do, once (again after 5 minutes if it goes on). It disappears when the stream stops.
- [ ] **Stream load check** (Stream controls ⋯ → Check stream readiness): lists the videos OBS encodes at once (stream, recording scene, vertical recording) with sizes and frame rates. At 60 fps with your usual setup it is an info line; at 120 fps it warns "Heavy load … Going back to 60 fps halves it". Set the replay buffer's own encoder (Recording → Video Encoder not "(Use stream encoder)"): it says so. Set the Elgato source's Resolution to 3840×2160: it warns the capture is bigger than the canvas.
- [ ] **Capture change alert**: with the Elgato at 2560×1440, open UniversalCollab once. Change the Elgato source (or the gaming PC's display) to 3840×2160: within 30 seconds the notice line says "Elgato 4K Pro" now captures at 3840×2160 (it was 2560×1440). Changing it back says so too. Unplugging the signal (no picture) says nothing.
- [ ] **Post-stream report:** end a relay broadcast. The report pops up with length, drops, dropped frames, peak viewers, markers and clips, and "Stream report <date> <time>.txt" is next to your recordings. Tools → Stream reports shows it again.
- [ ] **Stream report folder** (Tools → Stream reports): "Save report files in" says the recordings folder. Change… → pick another folder: the next report's .txt is saved there, and the choice is kept after restarting the app. Unplug or delete that folder: the report goes next to the recordings instead. "Use the recordings folder" goes back.

## 4. Recording, clips and storage

- [ ] Recording scene left on: start a recording-scene recording, then close OBS (not UniversalCollab) while it records. Open OBS again: UniversalCollab says OBS had started recording the scene by itself and stops it (no "Recording scene.mkv" growing in the recordings folder). Stop Recording in UniversalCollab normally: the "UniversalCollab recording" filter on that scene is switched off (OBS → scene → Filters).

- [ ] Start Recording, then stop: the file is in OBS's recordings folder.
- [ ] **Recording scene, all tracks:** Settings → OBS → Recording scene → Recording sound → "All OBS audio tracks, kept separate". With sources on different tracks (OBS: Edit → Advanced Audio Properties), Record in UniversalCollab makes an MKV/MP4 whose tracks open separately in an editor (e.g. DaVinci Resolve).
- [ ] **Vertical recording (Aitum Vertical):** with Aitum Vertical installed and its Vertical dock set up, Settings → OBS → Vertical recording says it is ready; tick "Also record vertical (9:16) when I record". Start Recording (button, Stream Deck, Ctrl+Alt shortcut) also records the vertical canvas into the folder set in the Vertical dock → gear → Recording; Pause, Mark and Stop include it. Without the plugin, Record still records normally and says no vertical recording was made. Check stream readiness lists it.
- [ ] **Recordings drive health:** Check stream readiness says whether Windows reports a problem with the recordings drive (compare with CrystalDiskInfo). With a drive Windows marks as Warning/Unhealthy, a notice appears a few seconds after OBS connects.
- [ ] **Out-of-date OBS plugins:** with a plugin made for another OBS version installed, a notice names it a few seconds after OBS connects, and Check stream readiness lists it. OBS's own modules (e.g. QuickSync on an AMD PC) are never listed.
- [ ] **Recording scene sound "All tracks":** switch Recording sound between "Only sources inside the recording scene" and "All OBS audio tracks" without restarting OBS, record each time: every track has sound (no silent Tracks 2–6). The filter's own settings (format, encoder) are kept.
- [ ] **Bad drive anywhere:** with the recordings drive unplugged or asleep, ending a stream (report saved to Videos\UniversalCollab instead), making a vertical clip, and choosing a recordings folder each answer within seconds; the app never freezes.
- [ ] **Recordings drive not answering:** with the recordings folder on a USB drive, unplug it (or let it sleep) and press Record, open Settings → OBS and Check stream readiness: UniversalCollab stays responsive, says the drive is not answering within a few seconds, and closes normally.
- [ ] **Clip** saves the last 60 seconds; Show file opens it.
- [ ] **Recordings folder** (Tools → Recordings folder, or Settings → OBS):
  - [ ] Choose folder… picks a folder on another drive. The next recording and the next clip are saved there.
  - [ ] Open folder opens it in Explorer.
  - [ ] Typing a folder that doesn't exist yet creates it.
  - [ ] A folder you can't write to (e.g. `C:\Windows`) is refused with the reason.
  - [ ] Changing it while recording asks you to stop recording first.
  - [ ] "This PC" in the status bar then shows that drive.
- [ ] **Auto-record** (Settings → OBS, under the recordings folder):
  - [ ] With "Start recording when I start streaming" on, Start Stream also starts a recording, and Stop Stream stops it.
  - [ ] A recording you started yourself keeps going when the stream stops.
- [ ] **Keyboard shortcuts** (Tools → Keyboard shortcuts):
  - [ ] Turn them on. Ctrl+Alt+C saves a clip and Ctrl+Alt+R starts/stops recording, even while a full-screen game has focus.
  - [ ] A shortcut another program uses (e.g. one set in Discord) shows in red.
  - [ ] **AFK** (Ctrl+Alt+A, during a live relay broadcast with a collaborator chosen in End Relay ⚙ → fallback):
    - [ ] Viewers see the collaborator's stream, and the AFK banner shows.
    - [ ] Pressing it again, or I'm back, returns your stream.
    - [ ] Check what viewers see and hear on each platform.
  - [ ] Stream Deck AFK key (install the new 1.2.1 plugin) does the same and lights up while AFK.
- [ ] **Recording scene** (Settings → OBS → Recording scene; needs the Source Record plugin):
  - [ ] Without the plugin: it says Source Record is not installed, and **Get Source Record** opens its page. Install it with OBS closed, start OBS, then **Check again** says it is installed.
  - [ ] Make a second scene in OBS (e.g. "Recording" without alerts or chat). Choose **The recording scene only** and that scene.
  - [ ] Stream the other scene and press Start Recording (button, Stream Deck or Ctrl+Alt+R). The status bar shows REC. Stop Recording: the file in the recordings folder ends in "Recording scene" and shows the recording scene, not the stream.
  - [ ] The recording-scene file has sound: your mic and desktop audio, the same as the stream (Recording sound → Same as the stream). Try another track or "Only sources inside the recording scene" too.
  - [ ] **Both, as two files** saves the normal recording and the recording-scene file.
  - [ ] The choices are greyed out while recording.
  - [ ] Auto-record with the recording scene chosen records the recording scene.
  - [ ] Quit UniversalCollab while recording the recording scene: it asks first, and the file plays afterwards.
- [ ] **Pause and split** (needs OBS 30 or newer):
  - [ ] While recording, **Pause** appears next to Stop Recording. Pause → the status bar shows REC PAUSED; Resume carries on in the same file. Ctrl+Alt+P and the Stream Deck Pause key (lit while paused) do the same.
  - [ ] Recording scene only, and Both: pause pauses both files.
  - [ ] Settings → OBS → "Start a new recording file every" 30 minutes: after 30 minutes a second file starts with no gap. If OBS says it can't, follow the message (Advanced output → Automatic File Splitting → Split Manually) and try again.
- [ ] **Stream markers:** during a broadcast press **Mark** (next to Clip), Ctrl+Alt+K or the Stream Deck Mark key.
  - [ ] The notice line says "Marker 1 at stream 0:12:34, recording …".
  - [ ] Twitch: the marker shows in the Twitch dashboard (Stream Manager → markers, or the VOD).
  - [ ] Recording in Hybrid MP4: the marker is a chapter in the file (e.g. VLC → Playback → Chapter).
- [ ] **Vertical clips** (Settings → OBS → Vertical clips, recording format MP4 or Hybrid MP4):
  - [ ] Turn on, Layout "Facecam on top": it names your webcam source.
  - [ ] Press Clip: after about as long as the clip, "Vertical clip saved: … (vertical).mp4". It is 1080 × 1920, the facecam is on top, the gameplay below, and it has sound.
  - [ ] Press Clip three times, a few seconds apart. The line under Clip shows "Making the vertical copy: 0:42 of 1:00 · 2 more waiting", and all three vertical copies are made, one after another.
  - [ ] If one is not made, the line under Clip says why. Send `%APPDATA%\Stream Relay\vertical-clips.log`.
  - [ ] Try "Whole picture over a blurred background" and "Centre of the picture".
  - [ ] With MKV recordings it says to switch to MP4.
- [ ] The status bar shows **This PC <free> free**, and the details show the drive and OBS's recordings folder. Try with OBS recording to a drive other than C: if you have one.
- [ ] **My storage** shows your relay allowance (needs the per-user storage relay change).
- [ ] Optional: fill a USB stick or a small drive below 10 GB and set OBS to record there. "This PC" turns yellow and the notice line warns once.

## 5. Stream Deck

- [ ] Install `UniversalCollab.streamDeckPlugin`.
- [ ] In Tools → Stream Deck: Enable, then Copy pairing token, then paste the token into a key.
- [ ] Start / Stop Stream, Record, Clip, OBS Scene, Relay Scene, Studio Mode, Transition, Mute and Stream Assist keys work and light up.
- [ ] Stop Stream and End Relay need a second press within 3 seconds; the first press shows "Press again" on the key.
- [ ] **Live key (plugin 1.2.4):** while live, a press (and the second press) ends the whole broadcast: OBS stops and the relay broadcast ends. The notice line says "Stream Deck · Stop Stream: …".
  - [ ] In the key's settings, "When stopping → Stop OBS only" stops OBS but leaves the relay on your fallback.
  - [ ] Untick "Needs a second press to stop": one press stops.

## 6. Stream Assist and Kick receiver

- [ ] Assist shows Kick connected; alerts and chat sending work.
- [ ] Revoke the app in Kick → Settings → Connections. Within 5 minutes Assist shows "waiting for sign-in". Reconnect works. (Already passed.)

## 6b. End credits and alerts (Tools → End credits & alerts)

- [ ] Copy credits link. In OBS: Sources → + → Browser → paste it as the URL, 1920 × 1080. The credits roll with your title.
- [ ] Copy alerts link and add it the same way. Send a test alert: the card shows on stream with a chime.
- [ ] To hear the chime on stream, tick "Control audio via OBS" on the browser source.
- [ ] During a stream with Stream Assist running:
  - [ ] Real follows, subs, tips, raids and chatters appear in the credits under their headings, each name once.
  - [ ] Each real event (except chat) pops up on the Alerts overlay.
- [ ] Starting a new relay broadcast starts a new list.
- [ ] Optional: add the credits link to the relay layout as a browser source; it shows in the relay picture.

## 6b2. Stream labels (Tools → Stream labels)

- [ ] `Documents\UniversalCollab\Stream Labels` holds one .txt file per label (Open folder shows it).
- [ ] With Stream Assist running, a follow, sub, cheer, Super Chat, Kicks or Streamlabs tip updates the matching file within a few seconds, and the window shows it.
- [ ] Add to OBS puts a "Label: …" Text source in the current scene that shows the label; its font and colour can be changed in OBS and it updates live. Pressing Add to OBS again does not make a second source.
- [ ] An own format (e.g. `Follower: {name}`) and the "None yet" text appear in the file and in OBS.
- [ ] A new relay broadcast puts the "this stream" counts back to 0; the latest follower etc. stay, also after restarting the app.
- [ ] Choose folder… moves the files; Add to OBS then uses the new folder.

- [ ] **Follower totals** (Tools → Stream labels → Follower totals): with Twitch, YouTube and Kick connected, "Twitch followers", "YouTube subscribers", "Kick followers" and "Followers (all platforms)" show only the number within a minute of opening UniversalCollab, and match the platforms (YouTube rounds its count). Add to OBS shows the number in a Text source; a new follow is counted within about a minute.

## 6b3. Live captions (Tools → Live captions, LocalVocal plugin)

- [ ] Without LocalVocal: the window says it is not installed and offers Get LocalVocal.
- [ ] With LocalVocal installed (restart OBS after installing): choose the mic, English, Fast; Set up captions in OBS adds "UniversalCollab captions" at the bottom of the current scene (large white text, black outline) and the filter on the mic (OBS → mic → Filters).
- [ ] Tools → Live captions → Captions now shows the words as they appear; muting the mic in OBS says LocalVocal is not listening; Show OBS window shows the captions in the scene.
- [ ] Captions on: speech appears as text within a second or two; viewers see it on Twitch / YouTube / Kick; it is in recordings and clips. Captions off clears the text.
- [ ] Look (Tools → Live captions): font, size, text colour, outline and box behind the words change the captions in OBS within a moment; the preview matches; Reset look goes back to white bold Arial with a black outline.
- [ ] Ctrl+Alt+L (Tools → Keyboard shortcuts on) and the phone remote's Captions action switch captions on and off.
- [ ] Balanced / Accurate: OBS downloads the model the first time (OBS shows the download), then captions work.
- [ ] Save a transcript: after a recording, an .srt named like the recording is in the recordings folder.
- [ ] **Transcript with the recording scene**: Save a transcript ticked, Set up captions in OBS, captions on. Record with the recording scene only (Settings → OBS → Recording scene, "the scene only"), talk for a minute, stop. Next to "… Recording scene.mkv" is "… Recording scene.srt" with the same name; opening the video in VLC or MPC shows the captions in time with your voice. Recording with nothing said leaves no .srt.
- [ ] **Reset (catch up)**: with Accurate, talk for a few minutes until the captions lag behind; Reset (catch up) clears the old words and the captions follow your voice again. Reset automatically (every 5 minutes) does the same by itself while captions are on. The "Reset live captions" keyboard shortcut (Tools → Keyboard shortcuts) works too.
- [ ] OBS → Stats with captions on (Fast): no "Encoding overloaded" and no rising missed/skipped frames.
- [ ] **No duplicate caption box**: with captions set up, restart OBS. The "LocalVocal Subtitles" source LocalVocal makes for itself is hidden (eye off) in every scene once UniversalCollab connects, so only "UniversalCollab captions" shows on stream. It is not deleted.
- [ ] **Translation** (Tools → Live captions → Translation): choose Spanish, Set up captions in OBS: a second line "UniversalCollab captions (translated)" appears above the captions with the Spanish words; English (Whisper) shows English when you speak another language; Off removes the translated line's text. The first time, OBS downloads the translation model (about 500 MB).

## 6b4. Clips library, automatic markers, countdown & BRB, chat overlay

- [ ] **Clips library** (Tools → Clips library): clips from Clip and older OBS "Replay …" clips are listed newest first by day, with vertical copies. Play opens the player; Show opens the folder; Rename (in place) renames the vertical copy too; Delete asks, then the clip is in the Recycle Bin and can be restored; Make vertical makes a copy with the usual layout.
- [ ] **Automatic markers** (Tools → Automatic markers): while live, a raid, 5+ gifted subs, 500+ bits and a tip of 5+ each add a marker (Twitch marker, recording chapter, report) with a notice; a sudden burst of chat adds "Chat spike"; turning a trigger off stops it; nothing is added when not live or recording.
- [ ] **Countdown & BRB** (Tools → Countdown & BRB): Add to OBS puts the overlay in the scene; Start countdown shows a smooth countdown; +1 minute adds a minute; at zero OBS switches to the chosen scene and the overlay goes away. Be right back switches to the BRB scene with "away" time; I'm back returns to the previous scene. The BRB action works from the phone remote / Stream Deck.
- [ ] **Chat overlay** (Tools → Chat overlay): Add to OBS; Twitch and YouTube (UniversalCollab chat) and Kick (Stream Assist) messages appear with their colours, no doubles; Nightbot and !commands are hidden by default; messages fade after the chosen seconds.
- [ ] **Connection test** (Tools → Connection test): Run the test gives an upload speed close to speed.cloudflare.com's and the relay's answer time; the suggestion keeps about 30% of the upload free. OBS in Simple output mode: Use this bitrate in OBS sets it (OBS → Settings → Output shows the new bitrate); Advanced mode says where to change it. While live, the test asks first.
- [ ] **Crash recovery**: while streaming and recording with the included OBS, end obs64.exe in Task Manager. UniversalCollab says OBS stopped unexpectedly and restarts it; within about a minute the stream is live again and a new recording file has started ("Back live …"). Close OBS normally while live instead: UniversalCollab says it was closed and does not restart it. With your own OBS: the same, if UniversalCollab knows where OBS is (Settings → OBS → Start OBS with UniversalCollab).
- [ ] **UniversalCollab crash**: while live, end UniversalCollab in Task Manager and open it again: it says it closed unexpectedly while you were live and whether OBS is still streaming.
- [ ] **Gaming PC helper** (Tools → Gaming PC helper, 2-PC setup with the Elgato): turn it on (allow UniversalCollab in Windows Firewall on Private networks); the Elgato source is chosen by itself; Add the cover to this scene; Test the cover shows "One moment…" over everything for 3 s. Save the helper, copy the folder to the gaming PC, double-click "Start UniversalCollab game helper": its window says Connected, and the UniversalCollab window shows the gaming PC.
- [ ] In a Steam game on the gaming PC: Shift+Tab covers the game on stream before the overlay shows on the capture; Shift+Tab or Esc shows it again. The controller Guide button does the same. Shift+Tab on the desktop or in a browser does nothing. A scene without the cover: the Elgato source is hidden instead.
- [ ] Close the helper window while the overlay is open: the game is shown again after about 10 s. Uncover now works. Changing the key in UniversalCollab: the helper reconnects and uses the new key.

## 6b6. Editing the stream info while live

- [ ] While live (prepared with Twitch, YouTube and Kick): Stream controls → ⋯ → **Edit title & category (live)** opens the stream form without Create & prepare. Change the title and the game (the search fills the Kick category too), press Update platform info: "Twitch: updated · YouTube: updated · Kick: updated", and each platform shows the new title within a minute.

## 6b5. Kick stream information (Connections → Kick)

- [ ] On kick.com → Settings → Developer: create an app with the redirect URL `http://localhost:18754/kick/callback` and the scopes to read user and channel information and to write channel information.
- [ ] Connections → Kick opens Application connections: enter the Client ID and Client Secret, save. Click Kick again: Kick's approval page opens in the browser; after approving, Kick shows "Connected" in UniversalCollab.
- [ ] Kick → Title & category…: Load current info shows the title and category from kick.com; search a category, change the title, Save Kick info: kick.com shows the new title and category.
- [ ] Create & prepare stream with the Kick · RTMP destination ticked: Kick's title (and the Kick category chosen with the game search) is set together with Twitch and YouTube; "Kick title and category set." Update platform info updates it again. Separate titles (sync off): the Kick title field is used.
- [ ] Disconnect Kick: Kick is no longer updated; the Kick · RTMP stream key still works.

## 6c. Go-live announcements (Tools → Go-live announcements)

- [ ] In Discord: Server Settings → Integrations → Webhooks → New Webhook → pick a channel → Copy Webhook URL. Paste it and Save webhook: it says "connected", and the link is not shown again.
- [ ] Send test post: the message appears in that channel.
- [ ] Add your Twitch/YouTube/Kick links. The Preview line shows the message with them.
- [ ] Start a relay broadcast: the "You are live: post on Discord?" window appears once. Edit the text, Post to Discord: the edited text is posted.
- [ ] Ping → @here or a role (Role ID from Server Settings → Roles → ⋯ → Copy Role ID): the post pings only that.
- [ ] Next broadcast: Skip posts nothing.
- [ ] "Also post when the broadcast ends" on: End Relay posts the end message.
- [ ] Delete the webhook in Discord, then post: the app says the webhook no longer exists.

## 7. Automatic updates (needs JBug20 to publish 1.2.0-preview.3)

JBug20 attaches the three update files to a GitHub **pre-release** tagged `1.2.0-preview.3`:
- `UniversalCollab-app-1.2.0-preview.3.zip`
- `update-manifest.json`
- `update-manifest.json.sig`

Then:

- [ ] Help → Check for updates → Check now: "Version 1.2.0-preview.3 is downloaded". An **Update ready** button appears in the menu bar.
- [ ] Restart to update asks first. The app closes (OBS asks if it is streaming or recording) and reopens.
- [ ] Help → About shows 1.2.0-preview.3; accounts, servers and layout are unchanged.
- [ ] Help → Check for updates → **Settings backups** lists "Before updating to 1.2.0-preview.3".
- [ ] Change something small (e.g. move a panel), Restore that backup, and confirm: the app restarts with the old setting and says "Settings restored…".
- [ ] A second backup "Before restoring…" is listed; restoring it brings your change back.
- [ ] "Check for updates automatically" off: no check at the next start (on again afterwards).

## 8. Uninstall (optional, last)

- [ ] Settings → Apps → UniversalCollab Private → Uninstall removes the app and the Start menu shortcut.
- [ ] `%APPDATA%\Stream Relay` (accounts and settings) is still there.
- [ ] `obs-studio\config` (the included OBS's scenes) is still in the install folder.
- [ ] Reinstalling brings everything back.
