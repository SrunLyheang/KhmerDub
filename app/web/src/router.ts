import { hrefOf, parseRoute, sameRoute, type Route } from './logic/route.js';
import { createStore, useStore } from './state/store.js';

const routeStore = createStore<{ route: Route }>({ route: parseRoute(location.hash) });

let leaveGuard: (() => boolean) | null = null;
export const setLeaveGuard = (g: (() => boolean) | null): void => {
  leaveGuard = g;
};

window.addEventListener('hashchange', () => {
  const route = parseRoute(location.hash);
  const prev = routeStore.get().route;
  if (sameRoute(route, prev)) return;
  if (leaveGuard && !leaveGuard()) return history.replaceState(null, '', hrefOf(prev));
  routeStore.set({ route });
});

export const useRoute = (): Route => useStore(routeStore, (s) => s.route, sameRoute);

export function navigate(route: Route): void {
  const href = hrefOf(route);
  if (location.hash === href) routeStore.set({ route });
  else location.hash = href;
}

export function focusView(route: Route): void {
  if (route.name === 'settings' && route.section) {
    const h = document.getElementById(`settings-${route.section}`);
    if (h) {
      h.scrollIntoView({ block: 'start' });
      h.focus({ preventScroll: true });
      return;
    }
  }
  if (route.name === 'new' && route.step !== 'source') {
    const h = document.getElementById(`new-${route.step}-h`);
    if (h) {
      h.closest('section')?.scrollIntoView({ block: 'start' });
      h.focus({ preventScroll: true });
      return;
    }
  }
  window.scrollTo(0, 0);
  document.querySelector<HTMLElement>('main [data-heading]')?.focus({ preventScroll: true });
}
