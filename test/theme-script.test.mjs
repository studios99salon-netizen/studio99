import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The app's files import each other without extensions, which Node needs spelled out.
registerHooks({ resolve: (id, context, next) => next(id.startsWith('.') && !/\.\w+$/.test(id) ? `${id}.ts` : id, context) });
const { themeScript } = await import('../src/theme-script.ts');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Version/26.2 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.2 Safari/605.1.15';

/** Runs the head script against a small stand-in for the browser and returns what it marked the page with. */
function mark({ pathname = '/', hostname = 'dashboard.salon99.studio', window = {}, ...navigator }) {
  const marks = {};
  const documentElement = { setAttribute: (name, value) => { marks[name] = value; }, hasAttribute: (name) => name in marks };
  new Function('window', 'document', 'navigator', 'location', 'localStorage', themeScript)(
    window, { documentElement }, navigator, { pathname, hostname }, { removeItem() {} });
  return marks;
}

test('the Home Screen app counts as the app, on every page', () => {
  for (const pathname of ['/', '/login/']) {
    const marks = mark({ userAgent: IPHONE, standalone: true, pathname });
    assert.equal(marks['data-ios'], 'app');
    assert.ok('data-native' in marks && !('data-install' in marks));
  }
});

test('an iPhone browser gets the install guide at the sign-in address only', () => {
  assert.ok('data-install' in mark({ userAgent: IPHONE, standalone: false, pathname: '/login/' }));
  const home = mark({ userAgent: IPHONE, standalone: false });
  assert.equal(home['data-ios'], 'browser');
  assert.ok(!('data-install' in home) && !('data-native' in home));
});

test('the iPhone address shows the guide in every browser and the app from the Home Screen', () => {
  const hostname = 'iphone.salon99.studio';
  assert.ok('data-install' in mark({ hostname, userAgent: IPHONE, standalone: false }));
  assert.ok('data-install' in mark({ hostname, userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0 }));
  const app = mark({ hostname, userAgent: IPHONE, standalone: true });
  assert.ok('data-native' in app && !('data-install' in app));
});

test('the sandbox opens on the iPhone address only', () => {
  const at = (hostname) => mark({ hostname, pathname: '/preview/tasks/', userAgent: IPHONE, standalone: false });
  const sandbox = at('iphone.salon99.studio');
  assert.ok('data-sandbox' in sandbox && !('data-install' in sandbox));
  assert.ok(!('data-sandbox' in at('dashboard.salon99.studio')));
});

test('an iPad that calls itself a Mac is still an iPad, and a Mac is not', () => {
  assert.equal(mark({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 5, standalone: false })['data-ios'], 'browser');
  assert.ok(!('data-ios' in mark({ userAgent: MAC, platform: 'MacIntel', maxTouchPoints: 0, pathname: '/login/' })));
});

test('Android is left as it was', () => {
  const marks = mark({ userAgent: 'Mozilla/5.0 (Linux; Android 13; RMX3151)', platform: 'Linux armv8l', window: { androidBridge: {} }, pathname: '/login/' });
  assert.ok('data-native' in marks && !('data-ios' in marks) && !('data-install' in marks));
});
