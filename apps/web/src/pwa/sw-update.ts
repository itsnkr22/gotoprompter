// Service worker registration and "update available" toast (spec §14.4).
import { registerSW } from 'virtual:pwa-register';
import { track } from '../analytics';
import { COPY } from '../modals/copy';
import { useFlagsStore } from '../state/flags';
import { useRuntimeStore } from '../state/runtime';

const SUPPRESS_MS = 24 * 60 * 60 * 1000;

export function installServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  let waiting = false;

  /** Only in the editor: nothing may cover the script or tempt anyone to reload while reading. */
  const offer = (): void => {
    const runtime = useRuntimeStore.getState();
    if (!waiting || runtime.phase !== 'setup') return runtime.dismissToast('swUpdate');
    const dismissedAt = useFlagsStore.getState().swUpdateDismissedAt;
    if (dismissedAt && Date.now() - Date.parse(dismissedAt) < SUPPRESS_MS) return;
    runtime.showToast('swUpdate', COPY.swUpdate, Infinity, {
      label: COPY.swUpdateReload,
      onClick: () => {
        track('sw-update-reload');
        void updateSW(true);
      },
    });
  };
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      waiting = true;
      offer();
    },
  });
  useRuntimeStore.subscribe((state, before) => {
    if (state.phase !== before.phase) offer();
  });
  window.addEventListener('appinstalled', () => track('pwa-installed'));
}
