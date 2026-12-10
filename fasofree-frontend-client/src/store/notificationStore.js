/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { create } from 'zustand';
import { apiFetch } from '../services/api';

let generation = 0;

const useNotificationStore = create((set, get) => ({
  items: [],
  unreadCount: 0,
  loading: false,
  loaded: false,

  reset: () => {
    generation += 1;
    set({ items: [], unreadCount: 0, loading: false, loaded: false });
  },

  fetch: async () => {
    const current = generation;
    set({ loading: true });
    try {
      const data = await apiFetch('/notifications?limit=30');
      if (current !== generation) return;
      set({
        items: data.items || [],
        unreadCount: data.unreadCount || 0,
        loaded: true,
      });
    } catch {
      // silent — keep empty
    } finally {
      if (current === generation) set({ loading: false });
    }
  },

  markAsRead: async (id) => {
    const current = generation;
    // Optimistic: mark locally first
    set((s) => ({
      items: s.items.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
      unreadCount: Math.max(0, s.unreadCount - 1),
    }));
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' });
    } catch {
      if (current !== generation) return;
      // rollback
      set((s) => ({
        items: s.items.map((n) => (n.id === id ? { ...n, isRead: false } : n)),
        unreadCount: s.unreadCount + 1,
      }));
    }
  },

  markAllAsRead: async () => {
    const current = generation;
    set((s) => ({
      items: s.items.map((n) => ({ ...n, isRead: true })),
      unreadCount: 0,
    }));
    try {
      await apiFetch('/notifications/read-all', { method: 'PATCH' });
    } catch {
      if (current === generation) get().fetch(); // full reload on failure
    }
  },

  incrementUnread: () => set((s) => ({ unreadCount: s.unreadCount + 1 })),
}));

export default useNotificationStore;
