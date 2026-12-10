/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { addRoute, createHandlerBoundToURL, precache } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

precache(self.__WB_MANIFEST);
self.skipWaiting();
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Enregistrer la navigation avant le précache pour que / et /index.html
// consultent aussi le serveur avant de recourir à la version installée.
const offlinePage = createHandlerBoundToURL('index.html');
registerRoute(
  new NavigationRoute(
    async ({ event, request }) => {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.status < 500) return response;
      } catch {
        // En l’absence de réseau, ouvrir la version installée.
      }
      return offlinePage({ event, request });
    },
    { denylist: [/^\/(?:api|socket\.io|assets)(?:[/?]|$)/] },
  ),
);
addRoute();
