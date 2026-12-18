import { useAuthStore } from "./authStore";

export const useAuth = () => {
  const {
    isAuthenticated,
    isInitialized,
    externalSessionChange,
    sessionRevision,
    user,
    login,
    logout,
    checkAuthStatus,
  } = useAuthStore();

  return {
    isAuthenticated,
    isInitialized,
    externalSessionChange,
    sessionKey: isInitialized && isAuthenticated ? sessionRevision : null,
    user,
    login,
    logout,
    checkAuthStatus,
  };
};
