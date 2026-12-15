import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { studioText } from '../../../utils/studioTranslations';
import { useStudioPreferences } from './StudioPreferences';
import { workspacePageNames } from './workspaceNavigation';

export default function useWorkspacePageName(section, personalName = workspacePageNames[section]) {
  const { preferences } = useStudioPreferences();
  return IS_COMMERCIAL_DEPLOYMENT ? studioText(preferences.language, workspacePageNames[section]) : personalName;
}
