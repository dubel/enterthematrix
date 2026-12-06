import { defineConfig } from 'vite';

// relative base: the build runs from any sub-path (dubel.dev/enterthematrix/)
export default defineConfig({ base: './', build: { target: 'es2022' } });
