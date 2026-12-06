# Enter the Matrix

A short Three.js piece in three acts:

1. **Cold open**: a worn CRT asks for the password, then in the dark types its messages one key at a time, then a knock at the door. Any key takes you through the glass.
2. **White room**: an endless white construct with two armchairs and an old TV that flips channels. Walk with WASD and the mouse, run with Shift. Sprint in one direction for 5 seconds and the white tears open.
3. **The void**: falling code and an endless cascade of slabs to jump down (Space), pulsing with the music.

## Run

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/ (relative paths, any sub-path)
```

Debug URL parameters: `?world=room`, `?world=void`, `?tp=0.6` (freeze the transition lens at that point), `?shot` (start the intro without a gesture).

## Password

The borrowed recordings (the music in the void, the swell of the crossing, the knock) are not ours to publish.
They ship only as ciphertext in `public/assets/audio/*.enc` (`tools/encrypt.mjs`: PBKDF2-SHA256, 600 000 iterations, AES-256-GCM).
The terminal asks for the password, decrypts them in the browser and remembers the password in localStorage.
The plain files stay on the author's machine (`assets/`, untracked).

Re-encrypt after changing a recording:

```sh
MATRIX_PASSWORD=... node tools/encrypt.mjs assets/audio/clubbed.mp3 public/assets/audio/clubbed.enc
```

`node tools/flow.mjs` runs the cold open end to end in headless Chrome (reads the password from `.secrets/HASLO.txt`).

## Credits

3D models, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/):

- "The Matrix White Room" by commonfactory: https://sketchfab.com/3d-models/the-matrix-white-room-063bcbf52b4e489e8920f6ff596238c5
- "Matrix Void" by Elin: https://sketchfab.com/3d-models/matrix-void-abbe6f13ce8f477999fb0501476658bf (cat and figure removed)
- "Monitor Old Worn-out" by Jeremy (thedoctah): https://sketchfab.com/3d-models/monitor-old-worn-out-9cd373afde0644e884e470d6c1999b61 (screen glass replaced by a CRT shader)

All three were converted to WebP textures and meshopt compression with gltf-transform.

Footstep recordings are reused from an earlier project of the author. Keyboard clicks and TV static are synthesised in WebAudio.

A fan project, not affiliated with Warner Bros.
