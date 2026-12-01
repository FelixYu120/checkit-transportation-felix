import { createContext, useContext } from 'react';

// Supplied only after the portal's existing identity, membership and MFA checks.
export const PortalProfileContext = createContext(null);
export const usePortalProfile = () => useContext(PortalProfileContext);
