import { createContext, useContext } from 'react';
import API from './apiConfig';
import { TEAM_ALPHA_LOGO, STUDIO_X_MARK } from './branding';
import { useAuth } from '../context/AuthContext';
import { resolveProfileImage } from './studioProfileImage';

export const StudioIdentityContext = createContext({ identity: null, loading: false });
export const studioImageUrl = value => resolveProfileImage(value, API) || TEAM_ALPHA_LOGO;
export const studioImageFallback = event => {
  if (event.currentTarget.getAttribute('src') !== TEAM_ALPHA_LOGO) event.currentTarget.src = TEAM_ALPHA_LOGO;
};
export const whatsappContactUrl = (number, message = '') => {
  const digits = String(number || '').replace(/\D/g, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? `https://wa.me/${digits}${message ? '?text=' + encodeURIComponent(message) : ''}` : '';
};
export function useStudioIdentity() {
  const { user } = useAuth();
  const { identity, loading } = useContext(StudioIdentityContext);
  return { name: identity?.studioName || user?.workspace?.name || 'Team Alpha', photo: studioImageUrl(identity?.profilePhotoUrl || identity?.logoUrl || (user?.workspace ? STUDIO_X_MARK : '')), identity, loading };
}
