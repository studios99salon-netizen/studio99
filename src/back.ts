// Only walk to a known in-app entry. A deep link may have no parent in history.
export function previousPage() {
  const nav = (window as Window & { navigation?: {
    currentEntry?: { index: number }; entries(): { url?: string }[];
  } }).navigation;
  const url = nav?.currentEntry && nav.entries()[nav.currentEntry.index - 1]?.url;
  if (!url) return null;
  const page = new URL(url);
  return page.origin === location.origin ? page.pathname.replace(/\/$/, '') || '/' : null;
}

export function backTo(parent: string, router: { back(): void; replace(path: string): void }) {
  if (previousPage() === parent) router.back();
  else router.replace(parent);
}

export function androidBack(event: Event, router: { back(): void; replace(path: string): void }) {
  const dialog = document.querySelectorAll('dialog[open]');
  const top = document.activeElement?.closest('dialog[open]') ?? dialog[dialog.length - 1];
  const control = document.querySelector<HTMLElement>('[data-android-back]');
  if (top) {
    event.preventDefault();
    top.dispatchEvent(new Event('cancel', { cancelable: true }));
  } else if (control) {
    event.preventDefault();
    control.click();
  } else if (document.querySelector('.app-surface .tabbar')) {
    const previous = previousPage();
    const path = location.pathname.replace(/\/$/, '') || '/';
    if (previous && previous !== path && previous !== '/login' && previous !== '/welcome') {
      event.preventDefault();
      router.back();
    } else if (path !== '/' && path !== '/preview') {
      event.preventDefault();
      router.replace(path.startsWith('/preview/') ? '/preview' : '/');
    }
  }
}
