// The recordings that are not ours to publish ship only as ciphertext (tools/encrypt.mjs):
// salt (16 B) | IV (12 B) | AES-256-GCM ciphertext, key from PBKDF2-SHA256 of the password.
const ITERATIONS = 600000; // as in tools/encrypt.mjs
const STORAGE_KEY = 'enterthematrix.haslo';

export async function decrypt(buf: ArrayBuffer, password: string): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buf);
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes.slice(0, 16), iterations: ITERATIONS, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(16, 28) }, key, bytes.slice(28)); // throws on a wrong password
}

/** The password this browser was last let in with, if any. */
export function storedPassword(): string | null {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

export function storePassword(p: string | null): void {
  try { if (p) localStorage.setItem(STORAGE_KEY, p); else localStorage.removeItem(STORAGE_KEY); } catch { /* no storage: ask every visit */ }
}
