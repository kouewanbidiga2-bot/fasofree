# Koliwa Équipe

Application web interne, déployée séparément de Koliwa et de la PWA Koliwa Pro. Les livraisons, positions et notifications proviennent du serveur commun.

## Démarrage local

1. Utiliser une base PostgreSQL de développement et Redis. Le serveur NestJS écoute par défaut sur le port 3100. Avec les migrations actives, appliquer `1795900000000-add-dashboard-workspace`.
2. Dans ce dossier, lancer `npm ci` puis `npm run dev -- --host 127.0.0.1`. L'application est accessible sur `http://127.0.0.1:5373`. Le proxy local peut être réglé via `DASHBOARD_DEV_API`.
3. Se connecter avec un compte de direction vérifié. Les nouveaux comptes d'équipe s'activent depuis leur invitation et ouvrent l'espace correspondant à leur poste.

## Déploiement

- Construire ce dossier avec `npm run build` et servir `dist/` avec la redirection SPA. Le dashboard ne possède pas de service worker.
- Côté dashboard, définir `VITE_API_BASE_URL` avec le préfixe `/api/v1`. Pour la carte, définir `VITE_GOOGLE_MAPS_API_KEY` avec une clé navigateur limitée au domaine du dashboard.
- Côté serveur, définir `DASHBOARD_URL`, ajouter son origine exacte à `CORS_ORIGIN` et configurer l'expéditeur transactionnel Resend. Pour les redirections depuis Koliwa, définir `VITE_DASHBOARD_URL` et `VITE_COURIER_APP_URL` si les adresses diffèrent des valeurs par défaut.
- Les notifications de diffusion sont disponibles dans les boîtes des deux apps. Les sons personnalisés sont activables dans l'interface et émis quand l'app est au premier plan.
