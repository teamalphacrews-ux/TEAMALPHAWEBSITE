import { useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { workspaceId } from '../../../saas/workspaceValues';
import { canResetStudioData, studioResetNoticeKey } from '../../../utils/studioDataReset';
import './studioStartFresh.css';

export default function StudioResetNotice() {
  const { user } = useAuth();
  const studioId = workspaceId(user?.workspace);
  const key = studioResetNoticeKey(studioId);
  const [notice, setNotice] = useState(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(key) || 'null');
      return value?.workspaceId === studioId && Number.isSafeInteger(value.revision) && value.revision > 0 ? value : null;
    } catch { return null; }
  });
  if (!notice || !canResetStudioData(user) || notice.workspaceId !== studioId || !(user.workspaceDataVersion >= notice.revision)) return null;
  return <div className="studio-reset-completion" role="status">
    <div><strong>Studio data reset. Your workspace is ready for a fresh start.</strong>
      <p>Your accounts, permissions and plan are unchanged.</p>
      {notice.untrackedHostedAssets > 0 && <p>Some externally hosted uploads could not be verified as belonging to this studio and were kept. Review those files in their original service.</p>}
    </div>
    <button type="button" className="studio-button" onClick={() => {
      try { sessionStorage.removeItem(key); } catch { /* Dismiss still works in this view. */ }
      setNotice(null);
    }}>Dismiss</button>
  </div>;
}
