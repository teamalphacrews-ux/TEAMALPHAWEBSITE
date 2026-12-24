import { studioPhoneQuery } from '../../../utils/mobileViewport';

export const phoneQuery = studioPhoneQuery;
export const isPhone = () => window.matchMedia(phoneQuery).matches;
