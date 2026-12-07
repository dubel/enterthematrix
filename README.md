# Enter the Matrix

A short Three.js piece in four acts:

1. **Cold open**: a worn CRT asks for the password, then in the dark types its messages one key at a time, then a knock at the door. Any key takes you through the glass.
2. **White room**: an endless white construct with two armchairs and an old TV that flips channels. Walk with WASD and the mouse, run with Shift. Sprint in one direction for 5 seconds and the white tears open.
3. **The void**: falling code and a cascade of slabs to jump down (Space), pulsing with the music, ending on a landing with a glowing door. The sentinels come from all sides and lash out with their tentacles on the way down; a step short of the door they all strike at once, every time, and the world bleaches out.
4. **The dojo**: Morpheus bows and asks if that is air you are breathing. Then a bare-knuckle fight: left / right mouse button for the left / right fist (hold for a hook), Space for the guard. Lose and he helps you up ("Again.") and the bout starts over; beat him and the story goes on.

## Run

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/ (relative paths, any sub-path)
```

Debug URL parameters: `?world=room`, `?world=void`, `?world=dojo` (needs the password stored), `?tp=0.6` (freeze the transition lens at that point), `?shot` (start the intro without a gesture).

## Password

The borrowed recordings (the music in the void, the swell of the crossing, the knock, Morpheus's lines) are not ours to publish, and neither are the Mixamo animation files.
They ship only as ciphertext in `public/assets/audio/*.enc` and `public/assets/models/morpheus.enc` (`tools/encrypt.mjs`: PBKDF2-SHA256, 600 000 iterations, AES-256-GCM).
The terminal asks for the password, decrypts them in the browser and remembers the password in localStorage.
The plain files stay on the author's machine (`assets/`, untracked).

Re-encrypt after changing a recording:

```sh
MATRIX_PASSWORD=... node tools/encrypt.mjs assets/audio/clubbed.mp3 public/assets/audio/clubbed.enc
```

`node tools/flow.mjs` runs the cold open end to end in headless Chrome (reads the password from `.secrets/HASLO.txt`).
`node tools/fight.mjs void` checks the sentinels (a wind-up, a hit, the door, the joint strike, the fall into the dojo); `node tools/fight.mjs dojo` lets a bot fight Morpheus (`SMART=1`: a bot that guards; `LOSE=1`: a bout lost on purpose, to see him help the player up).
`RECORD=out.mp4 node tools/film.mjs` records an autopilot run from the white room to the end of the bout, with sound.

### Model pipeline (Blender, `tools/blender/`)

- `sentinel.py`: the ~170 pieces of the sentinel joined per part (body, ten arms) and decimated to ~80k vertices; each arm stays its own node so the page can bend it into a tentacle.
- `to_mixamo.py`: Morpheus as FBX for the Mixamo auto-rigger (`NOTEX=1`: without textures, under the upload limit).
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

All were converted to WebP textures and meshopt compression with gltf-transform.

Animations of Morpheus: Mixamo (Adobe), used under the Mixamo terms; shipped only inside the sealed model.

Punch sounds: "Punch Flesh", "Hard Punch Flesh", "Punch Gut" by Gravity Sound, CC BY 4.0. Tentacle hits: Freesound "VisceralBulletImpacts" by u1769092 (423301), CC0. The sentinels' shriek and the swish of the fists are synthesised.

Footstep recordings are reused from an earlier project of the author. Keyboard clicks and TV static are synthesised in WebAudio.

A fan project, not affiliated with Warner Bros.
