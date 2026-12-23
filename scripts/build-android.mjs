// Prepares the Android project. The app opens the live site, so the APK carries no web pages: only android/shell, the
// "No connection" page. Bundled pages would go stale after the next deploy and break the installed app.
import { execFileSync } from 'node:child_process';

execFileSync('npx', ['cap', 'sync', 'android'], { stdio: 'inherit' });
