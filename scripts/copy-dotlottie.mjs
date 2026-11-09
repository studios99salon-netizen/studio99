// Keep the locally hosted player matched to the installed package on every build.
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/animations', { recursive: true });
copyFileSync('node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm', 'public/animations/dotlottie-player.wasm');
