/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

/* eslint-env serviceworker */
/**
 * Service Worker unique de l'application CLIENT Koliwa.
 *
 * ⚠️ Pourquoi `injectManifest` (et non `generateSW`) :
 * le navigateur n'autorise qu'UN seul Service Worker par scope (ici `/`).
 * On fusionne donc dans CE fichier :
 *   1. le precache Workbox (mode hors-ligne de la PWA) ;
 *   2. le handler Firebase Messaging (notifications push en arrière-plan).
 * Auparavant `generateSW` + `public/firebase-messaging-sw.js` créaient deux
 * SW sur le même scope → le second échouait silencieusement (push cassé).
 *
 * La configuration Firebase ci-dessous est PUBLIQUE (clé navigateur) : elle est
 * injectée par Vite au build via `import.meta.env.VITE_FIREBASE_*`.
 */
import { addRoute, createHandlerBoundToURL, precache } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { initializeApp } from 'firebase/app';
import { getMessaging, onBackgroundMessage } from 'firebase/messaging/sw';

// 1) Precache des assets buildés (mode hors-ligne). Le manifeste est injecté
//    par vite-plugin-pwa sous forme de `self.__WB_MANIFEST`.
precache(self.__WB_MANIFEST);

// 1bis) Auto-update (`registerType: 'autoUpdate'`) : le nouveau SW prend la
//    main dès l'installation, SANS attendre que l'utilisateur tue la PWA.
//    Sans ces deux lignes, un correctif restait bloqué dans l'ancien SW jusqu'à
//    fermeture totale de l'app — on continuait d'observer l'ancien
//    comportement (« notification reçue deux fois ») malgré le fix déployé.
self.skipWaiting();
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// La navigation passe avant le précache, y compris sur / et /index.html.
// Le repli conserve la page et les fichiers de la même version hors ligne.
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

// 3) Firebase Messaging (notifications push en arrière-plan).
//    Aucune initialisation si la config est absente → le SW reste un simple
//    SW de precache (état d'aujourd'hui, push désactivé).
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

if (firebaseConfig.projectId) {
  try {
    initializeApp(firebaseConfig);
    const messaging = getMessaging();

    onBackgroundMessage(messaging, (payload) => {
      // ⚠️ DOUBLE AFFICHAGE CORRIGÉ (« la notification arrive deux fois ») :
      // le SDK Firebase AFFICHE DÉJÀ lui-même les messages à bloc
      // `notification` (onPush → showNotification) AVANT d'appeler ce handler,
      // mais UNIQUEMENT quand aucun onglet n'est visible. Rappeler
      // showNotification ici créait donc un 2ᵉ exemplaire identique en
      // arrière-plan. On ne reste utile que pour les messages « data » (sans
      // bloc notification), que le SDK n'affiche pas.
      if (payload?.notification?.title) return;

      const orderId = payload.data?.orderId;
      const url = orderId ? `/order-tracking?id=${orderId}` : '/';

      self.registration.showNotification(payload?.data?.title || 'Koliwa', {
        body: payload?.data?.body || '',
        icon: '/favicon.svg',
        data: { url },
      });
    });
  } catch (err) {
    // Un SW doit toujours rester fonctionnel (precache) même si FCM échoue.
    console.warn('[sw] Firebase Messaging non initialisé:', err);
  }
}

// 4) Clic sur une notification → ouvrir l'app sur la bonne page.
//    Deux formes de `data` possibles :
//      • { url } — notification affichée par NOTRE handler (messages « data ») ;
//      • { FCM_MSG: { fcmOptions:{link}, data:{actionUrl,…} } } — affichée par
//        le SDK Firebase (clé interne `FCM_MSG`) : on en extrait l'URL utile,
//        sinon repli sur '/'.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const msg = d.FCM_MSG;
  const url = d.url || msg?.fcmOptions?.link || msg?.data?.actionUrl || '/';
  event.waitUntil(self.clients.openWindow(url));
});
