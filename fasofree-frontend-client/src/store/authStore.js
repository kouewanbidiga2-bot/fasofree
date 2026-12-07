/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { create } from 'zustand';
import { disconnectRealtime } from '../services/realtime';
// Cache TanStack Query : purgé à chaque login/logout — sinon un autre compte
// sur le même onglet verrait instantanément les données mises en cache du
// compte précédent (commandes, wallet, statut VIP…).
import queryClient from '../services/queryClient';

const loadInitial = () => {
  try {
    const token = localStorage.getItem('access_token');
    const userRaw = localStorage.getItem('fasofree_user');
    if (token && userRaw) {
      return { user: JSON.parse(userRaw), isAuthenticated: true };
    }
  } catch {}
  return { user: null, isAuthenticated: false };
};

const ADMIN_APP_URL = 'https://admin.fasofree.site';
const DASHBOARD_APP_URL = import.meta.env.VITE_DASHBOARD_URL?.trim() || (import.meta.env.DEV ? 'http://127.0.0.1:5373' : 'https://koliwa-equipe.vercel.app');
const COURIER_APP_URL = import.meta.env.VITE_COURIER_APP_URL?.trim() || (import.meta.env.DEV ? 'http://127.0.0.1:5273' : 'https://admin.fasofree.site/livreur');

export const getHomeRoute = (role) => {
  const r = String(role || '').toUpperCase();
  if (['DRIVER', 'COURIER'].includes(r)) return COURIER_APP_URL;
  if (['BUSINESS_ADMIN', 'MERCHANT'].includes(r)) return ADMIN_APP_URL;
  if (['STAFF', 'SUPPORT', 'ADMIN', 'SUPER_ADMIN'].includes(r)) return DASHBOARD_APP_URL;
  return '/';
};

const useAuthStore = create((set) => ({
  user: loadInitial().user,
  isAuthenticated: loadInitial().isAuthenticated,
  isLoading: false,
  orders: [],

  loginWithPhone: (phone, userData = {}) => {
    const user = {
      phone,
      name: userData.name || '',
      email: userData.email || '',
      role: userData.role || 'CLIENT',
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem('fasofree_user', JSON.stringify(user));
    set({ user, isAuthenticated: true });
    queryClient.clear();
  },

  loginWithToken: (token, userData = {}) => {
    localStorage.setItem('access_token', token);
    const user = {
      id: userData.id,
      email: userData.email,
      phone: userData.phone,
      firstName: userData.firstName,
      lastName: userData.lastName,
      role: userData.role || 'CLIENT',
      isPremium: !!userData.isPremium,
      isEmailVerified: !!userData.isEmailVerified,
      isPhoneVerified: !!userData.isPhoneVerified,
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem('fasofree_user', JSON.stringify(user));
    set({ user, isAuthenticated: true });
    queryClient.clear();
  },

  setPremium: (isPremium) => set((state) => ({
    user: state.user ? { ...state.user, isPremium: !!isPremium } : state.user,
  })),

  setVerified: () => set((state) => {
    if (!state.user) return { user: null };
    const updated = { ...state.user, isEmailVerified: true, isPhoneVerified: true };
    localStorage.setItem('fasofree_user', JSON.stringify(updated));
    return { user: updated };
  }),

  updateUser: (userData) => set((state) => {
    const updated = { ...state.user, ...userData };
    localStorage.setItem('fasofree_user', JSON.stringify(updated));
    return { user: updated };
  }),

  logout: () => {
    disconnectRealtime();
    localStorage.removeItem('access_token');
    localStorage.removeItem('fasofree_user');
    // Purge des brouillons locaux (ex. course P2P) : un autre compte sur le
    // même onglet ne doit pas voir les données du compte précédent.
    try {
      sessionStorage.removeItem('fasofree_p2p_draft_parcel');
      sessionStorage.removeItem('fasofree_p2p_draft_merchant-pickup');
    } catch { /* RAS */ }
    // Purge du cache de données : pas de commandes/wallet du compte précédent
    // visibles par le prochain utilisateur de cet onglet.
    queryClient.clear();
    set({ user: null, isAuthenticated: false, orders: [] });
  },

  setLoading: (isLoading) => set({ isLoading }),

}));

export const needsVerification = (user) => {
  if (!user) return false;
  if (['ADMIN', 'SUPER_ADMIN'].includes(user.role?.toUpperCase())) return false;
  return !user.isEmailVerified || !user.isPhoneVerified;
};

export default useAuthStore;
