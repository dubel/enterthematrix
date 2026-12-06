// Encrypts a file for publication so it is unreadable without the password (decrypted in the page, src/vault.ts):
// PBKDF2-SHA256 (ITERATIONS) -> AES-256-GCM key; output: salt (16 B) | IV (12 B) | ciphertext with tag.
// Usage: MATRIX_PASSWORD=... node tools/encrypt.mjs input output
import { webcrypto as crypto } from 'node:crypto';
import fs from 'node:fs';

const ITERATIONS = 600000; // keep in step with src/vault.ts

const [src, dst] = process.argv.slice(2);
const password = process.env.MATRIX_PASSWORD;
if (!src || !dst || !password) {
  console.error('Usage: MATRIX_PASSWORD=... node tools/encrypt.mjs input output');
  process.exit(1);
}
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base,
  { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, fs.readFileSync(src)));
fs.writeFileSync(dst, Buffer.concat([salt, iv, data]));
console.log(`encrypted ${dst} (${(data.length / 1024 / 1024).toFixed(2)} MB)`);
