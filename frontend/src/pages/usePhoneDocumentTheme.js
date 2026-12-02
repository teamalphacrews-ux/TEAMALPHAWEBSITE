import { useLayoutEffect } from 'react';
import { IS_COMMERCIAL_DEPLOYMENT } from '../saas/release';
import { installStudioBrowserTheme } from '../utils/studioBrowserTheme';

export default function usePhoneDocumentTheme(enabled, theme, canvasColor) {
  useLayoutEffect(() => {
    if (!enabled || !IS_COMMERCIAL_DEPLOYMENT) return;
    const phone = window.matchMedia('(max-width: 680px)');
    let restoreTheme;
    const sync = () => {
      restoreTheme?.();
      restoreTheme = phone.matches ? installStudioBrowserTheme(document, theme, { canvasColor }) : undefined;
    };
    sync();
    phone.addEventListener('change', sync);
    return () => {
      phone.removeEventListener('change', sync);
      restoreTheme?.();
    };
  }, [enabled, theme, canvasColor]);
}
