import { create } from 'zustand';
import type { User } from '../api/types';

interface AuthState {
  user: User | null;
  accessToken: string | null;
  setSession: (user: User, token: string) => void;
  setUser: (user: User) => void;
  clear: () => void;
}

/** Access token lives in memory only; the refresh token stays in an httpOnly cookie. */
export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  accessToken: null,
  setSession: (user, token) => set({ user, accessToken: token }),
  setUser: (user) => set({ user }),
  clear: () => set({ user: null, accessToken: null }),
}));

export function getToken(): string | null {
  return useAuthStore.getState().accessToken;
}
