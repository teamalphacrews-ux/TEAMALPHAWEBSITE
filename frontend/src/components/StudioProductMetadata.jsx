import { useEffect, useLayoutEffect } from 'react';
import { installStudioProductIcons } from '../utils/studioProductMetadata';
import { installStudioBrowserTheme } from '../utils/studioBrowserTheme';

export default function StudioProductMetadata({ accountTheme }) {
  useLayoutEffect(() => {
    if (accountTheme) return installStudioBrowserTheme(document, accountTheme);
  }, [accountTheme]);
  useEffect(() => installStudioProductIcons(document), []);
  return null;
}
