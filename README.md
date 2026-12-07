# Enter the Matrix

A short Three.js piece in six acts:

1. **Cold open**: a worn CRT asks for the password, then in the dark types its messages one key at a time, then a knock at the door. Any key takes you through the glass.
2. **White room**: an endless white construct with two armchairs and an old TV that flips channels. Walk with WASD and the mouse, run with Shift. Sprint in one direction for 5 seconds and the white tears open.
3. **The void**: falling code and a cascade of slabs to jump down (Space), pulsing with the music, ending on a landing with a glowing door. The sentinels come from all sides and lash out with their tentacles on the way down; a step short of the door they all strike at once, every time, and the world bleaches out.
4. **The dojo**: Morpheus bows and asks if that is air you are breathing. Then a bare-knuckle fight: left / right mouse button for the left / right fist (hold for a hook), Space for the guard. Lose and he helps you up ("Again.") and the bout starts over; beat him and the story goes on.
5. **The office**: a floor of 90s cubicles under tube lights. A phone rings by the south wall (E to answer); the voice on it points to a service window in the far corner. Anonymous agents in black suits and dark glasses walk the aisles: each sees in a cone, the cubicle walls hide you only when you crouch (C or Ctrl), and running is heard. Seen for long enough, an agent gives chase; caught, the floor starts over.
6. **The metro**: a tiled platform at night, built from boxes and canvas textures; an express runs through without stopping. A pay phone rings at the far end. Half way, a man waits at the edge, until an agent takes him over: the body turns to green code from the crown down (a shader on the model: the clothes change under a sweeping front, the skin tears and drops out in cells, glyphs crawl over it and peel off as sprites) and steps out in a black suit. The fight is the dojo's, against the agent; he always gets up again, so knock him down at the edge of the platform, onto the tracks, where the next train takes him. Then the phone (E), and out.

## Run

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/ (relative paths, any sub-path)
```

Debug URL parameters: `?world=room`, `?world=void`, `?world=dojo`, `?world=office`, `?world=metro` (the last three need the password stored), `?tp=0.6` (freeze the transition lens at that point), `?shot` (start the intro without a gesture).

## Password

The borrowed recordings (the music in the void, the swell of the crossing, the knock, Morpheus's lines) are not ours to publish, and neither are the Mixamo animation files.
They ship only as ciphertext in `public/assets/audio/*.enc` `public/assets/models/morpheus.enc` and `public/assets/models/agent.enc` (`tools/encrypt.mjs`: PBKDF2-SHA256, 600 000 iterations, AES-256-GCM).
The terminal asks for the password, decrypts them in the browser and remembers the password in localStorage.
The plain files stay on the author's machine (`assets/`, untracked).

Re-encrypt after changing a recording:

```sh
MATRIX_PASSWORD=... node tools/encrypt.mjs assets/audio/clubbed.mp3 public/assets/audio/clubbed.enc
```

`node tools/flow.mjs` runs the cold open end to end in headless Chrome (reads the password from `.secrets/HASLO.txt`).
`node tools/fight.mjs void` checks the sentinels (a wind-up, a hit, the door, the joint strike, the fall into the dojo); `node tools/fight.mjs dojo` lets a bot fight Morpheus (`SMART=1`: a bot that guards; `LOSE=1`: a bout lost on purpose, to see him help the player up).
`node tools/office.mjs` walks the office (the call, a crouch, an agent who catches the player, the window, on into the metro).
`node tools/metro.mjs` plays the metro (the express, the takeover, the fight, a lost round, a knock-down that he gets up from, one onto the tracks, the train, the phone, the way out).
`RECORD=out.mp4 node tools/film.mjs` records an autopilot run from the white room to the end of the bout, with sound.

### Model pipeline (Blender, `tools/blender/`)

- `sentinel.py`: the ~170 pieces of the sentinel joined per part (body, ten arms) and decimated to ~80k vertices; each arm stays its own node so the page can bend it into a tentacle.
- `to_mixamo.py`: Morpheus as FBX for the Mixamo auto-rigger (`NOTEX=1`: without textures, under the upload limit).
- `office.py`: the office pack cut into modules (a workstation with its cubicle walls, printers, cooler, cabinet, plant, fan, boxes), each joined with its origin on the floor.
- `agent.py`: the suited man with plain dark glasses added; his skeleton already uses Mixamo's bone names (with numeric suffixes), so renamed it takes the Mixamo clips (`assets/mixamo/agent/anim_*.fbx`: walk, look around, run, strike) without the auto-rigger, and Morpheus's fight clips for the metro (`assets/mixamo/anim_*.fbx`, passed as a further folder). Sealed like Morpheus.
- `morpheus.py`: the rigged character from Mixamo, the scan's material put back, and the clips (`assets/mixamo/anim_*.fbx`: bow, talk, reaching out, fight idle, jab, hook, cross, kick, block, two hit reactions, knock-down) as one GLB, then sealed.

## Credits

3D models, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/):

- "The Matrix White Room" by commonfactory: https://sketchfab.com/3d-models/the-matrix-white-room-063bcbf52b4e489e8920f6ff596238c5
- "Matrix Void" by Elin: https://sketchfab.com/3d-models/matrix-void-abbe6f13ce8f477999fb0501476658bf (cat and figure removed)
- "Monitor Old Worn-out" by Jeremy (thedoctah): https://sketchfab.com/3d-models/monitor-old-worn-out-9cd373afde0644e884e470d6c1999b61 (screen glass replaced by a CRT shader)

- "Sentinel" by DuduOliveira: https://sketchfab.com/3d-models/sentinel-cce7deaefb0841ba9da042d328b3a90b (parts joined, decimated)
- "Matrix Dojo Replica" by imanboer: https://sketchfab.com/3d-models/matrix-dojo-replica-b311ef14fc7c4c5ab28ba74176c4ffa6 (converted to metal/roughness)
- "Morpheus T-Pose in a Long Black Coat" by IlTeroon: https://sketchfab.com/3d-models/morpheus-t-pose-in-a-long-black-coat-27050719fb644e0c87f935a4cf678ce1 (rigged with Mixamo, decimated)
- "FPS Hands (rigged)" by Evolve_Games: https://sketchfab.com/3d-models/fps-hands-rigged-by-evolvegames-ebba3db8bdab40fa8bd7da5f12fd9ba7 (fists and punch clips from an earlier project of the author)

- "90s Retro Office Pack" by MadeByYeshe: https://sketchfab.com/3d-models/dadca97505214b9481d35e22c48e18df (cut into modules)
- "Nokia 8110" by marcosramone25: https://sketchfab.com/3d-models/e5bb877f250a4ab38b564995cf751ceb (simplified)
- "Male Character in Suit" by sthaarpit: https://sketchfab.com/3d-models/14d3dd2000cf46cca34a4f5fc621ce74 (glasses added, hair decimated)

All were converted to WebP textures and meshopt compression with gltf-transform.

Animations of Morpheus and the agents: Mixamo (Adobe), used under the Mixamo terms; shipped only inside the sealed model.

Punch sounds: "Punch Flesh", "Hard Punch Flesh", "Punch Gut" by Gravity Sound, CC BY 4.0. Tentacle hits: Freesound "VisceralBulletImpacts" by u1769092 (423301), CC0. The sentinels' shriek, the swish of the fists, the phone's ring, the agents' alarm, the pay phone's bell, the trains (rumble, rail joints, wheel squeal, horn) and the crackle of a takeover are synthesised.

Footstep recordings are reused from an earlier project of the author. Keyboard clicks and TV static are synthesised in WebAudio.

A fan project, not affiliated with Warner Bros.
