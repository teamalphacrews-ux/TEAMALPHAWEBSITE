import { createContext, useContext } from 'react';

export const SupportContext = createContext({ enabled: false });
export function useSupport() { return useContext(SupportContext); }
