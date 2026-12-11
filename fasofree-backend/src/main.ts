/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { writeFileSync } from 'fs';
import { join } from 'path';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { originAllowed } from './config/cors.config';

/**
 * Secrets indispensables au fonctionnement de l'API. En production, leur
 * absence empêche le démarrage (fail-fast) afin de ne JAMAIS tourner avec
 * une configuration dégradée ou des valeurs codées en dur.
 */
const CRITICAL_KEYS = [
  'JWT_SECRET',
  'DATABASE_URL',
  // CORS_ORIGIN est requis en prod : sans lui, le frontend fasofree.site
  // serait bloqué par la politique CORS (fail-fast).
  ...(process.env.NODE_ENV === 'production' ? ['CORS_ORIGIN'] : []),
];

function validateCriticalConfig(logger: Logger): void {
  const isProd = process.env.NODE_ENV === 'production';
  const isDev =
    process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

  // Fail-closed : un environnement inconnu (staging, preview, absent sur
  // l'hébergeur) ne doit pas basculer silencieusement en posture « dev »
  // (seed chargé, CORS permissif, secrets non exigés).
  if (!isProd && !isDev) {
    logger.error(
      `NODE_ENV invalide ou absent ('${process.env.NODE_ENV ?? ''}') : ` +
        "attendu 'production', 'development' ou 'test'. Démarrage refusé.",
    );
    process.exit(1);
  }

  const missing = CRITICAL_KEYS.filter(
    (k) => !process.env[k] || process.env[k].trim() === '',
  );
  if (missing.length === 0) return;

  // Fail-fast partout (dev ET prod) : ne jamais démarrer avec une
  // configuration critique manquante, même localement.
  logger.error(
    `Configuration critique manquante (${isProd ? 'production' : 'développement'}) : ` +
      `${missing.join(', ')}. Fixez-les dans l'environnement avant de démarrer.`,
  );
  process.exit(1);
}

async function bootstrap() {
  const startTime = Date.now();
  const logger = new Logger('Bootstrap');

  // 0. Validation de configuration critique au démarrage.
  //    En production, on REFUSE de démarrer sans les secrets vitaux
  //    (pas de valeur par défaut, pas de secret codé en dur).
  validateCriticalConfig(logger);

  // 1. Initialisation de l'application avec Raw Body (pour Webhooks Wave/Orange)
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger:
      process.env.NODE_ENV === 'production'
        ? ['error', 'warn', 'log']
        : ['verbose', 'debug', 'log', 'warn', 'error'],
  });

  // 2. Graceful Shutdown (Libère proprement le port 3000 lors de l'arrêt du serveur)
  app.enableShutdownHooks();

  // 2bis. Derrière le proxy Render, Express voit l'IP du load-balancer :
  // sans `trust proxy`, le Throttler partagerait UN bucket global pour
  // tous les utilisateurs (DoS trivial + rate limiting sans effet).
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // 3. Protection des en-têtes HTTP via Helmet
  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://fonts.googleapis.com',
          ],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
        },
      },
    }),
  );

  // 3bis. Tous les fichiers vont sur Cloudinary/S3 quand ils sont configurés ;
  // le driver local (fallback) est servi via /uploads/* (monté en 4bis).

  // 4. Stratégie CORS (strictes dans TOUS les environnements)
  const isProduction = process.env.NODE_ENV === 'production';

  app.enableCors({
    origin: (origin, callback) => {
      // Pas d'origine (curl, serveur-à-serveur, outils) → autorisé.
      // Sinon l'origine DOIT être explicitement autorisée (même en dev) :
      // plus d'allow-all en développement. La politique est partagée avec
      // les WebSockets (voir config/cors.config.ts).
      if (!origin || originAllowed(origin)) {
        callback(null, true);
      } else {
        // 🛡️ Origine refusée : rejet PROPRE (sans en-tête CORS), pas une
        // erreur 500. `callback(new Error(...))` remontait au filtre
        // d'exception et renvoyait un HTTP 500 (fuite d'info + bruit).
        logger.warn(`CORS bloquée : ${origin}`);
        callback(null, false);
      }
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'Accept',
      'x-signature', // Signature HMAC pour les paiements
    ],
    credentials: true,
  });

  // 4bis. Fichiers locaux servis par l'API : /uploads/<clé> (fallback du driver
  // local quand Cloudinary/S3 ne sont pas configurés — ex. KYC en dev).
  // Placé APRÈS helmet + CORS pour hériter des en-têtes (sécurité + fetch
  // cross-origin éventuel). En production, Cloudinary/S3 fournit des URLs
  // absolues et durables ; ce montage ne sert que le disque local.
  app.use('/uploads', (req: Request, res: Response, next: NextFunction) => {
    try {
      const segments = decodeURIComponent(req.path).split(/[\\/]+/);
      if (segments.some(segment => segment.split(':')[0].replace(/[. ]+$/, '').toLowerCase() === 'kyc')) {
        res.sendStatus(404);
        return;
      }
    } catch {
      res.sendStatus(400);
      return;
    }
    next();
  });
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
  });

  // 5. Validation Globale des DTOs (Strict & Typé)
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // 6. Filtre d'exception centralisé
  app.useGlobalFilters(new GlobalExceptionFilter());

  // 7. Versionnage et Préfixe global d'API
  // ⚠️ `r` est EXCLU du préfixe : les liens courts d'affiliation
  // (`https://api.fasofree.site/r/CODE`) doivent rester à la racine du
  // domaine pour être partageables tels quels sur WhatsApp/TikTok.
  const globalPrefix = 'api/v1';
  app.setGlobalPrefix(globalPrefix, { exclude: ['r'] });

  // 7bis. Root probe (Render / uptime health-checks). The global prefix does
  // not cover `/`, so every `HEAD /` ping used to log `Cannot HEAD /` (404).
  const httpServer = app.getHttpAdapter().getInstance();
  httpServer.get('/', (_req: unknown, res: any) =>
    res.json({
      name: 'Koliwa API',
      status: 'operational',
      docs: '/api/docs',
    }),
  );
  httpServer.head('/', (_req: unknown, res: any) => res.status(200).end());

  // 8. Documentation OpenAPI / Swagger (UX Améliorée)
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Koliwa API')
    .setDescription(
      [
        '## Koliwa — API Backend Marketplace & Livraison Burkina Faso',
        '',
        'Plateforme complète de **livraison de repas**, **courses FasoRide**, et **envoi de colis FasoColis** à Ouagadougou.',
        '',
        '### Modules principaux',
        '| Module | Description |',
        '|--------|-------------|',
        '| **Authentication** | Inscription, connexion, OTP, rôles (CLIENT, BUSINESS_ADMIN, DRIVER, SUPER_ADMIN) |',
        '| **Businesses** | Gestion des commerces, branches multi-agences, statut ouvert/fermé |',
        '| **Products** | Catalogue produits par commerce, gestion stock, disponibilité |',
        '| **Orders** | Création, suivi FSM (PENDING → PROCESSING → IN_DELIVERY → DELIVERED), annulation |',
        '| **Dispatch** | Attribution automatique livreur, cascade, timeout 10 min, refus |',
        '| **Payments** | SasPay (Orange Money, Moov Money, Wave), webhooks, escrow |',
        '| **Wallets** | Portefeuille marchand/agence, crédits automatiques, retraits Mobile Money |',
        '| **Financial** | Settlement marchand, commission plateforme, rapports financiers |',
        '| **Analytics** | Statistiques par agence/marque, graphiques de ventes, comparaison branches |',
        '| **Driver** | Dashboard livreur, statut disponibilité, assignation, validation OTP |',
        '| **Reviews** | Notes et avis clients, modération |',
        '| **Disputes** | Réclamations client, résolution admin |',
        '| **Chat** | Messagerie client-livreur en temps réel (Socket.IO) |',
        '| **Subscriptions** | Forfaits marchands, KYC obligatoire avant approbation |',
        '| **Notifications** | Push FCM, email (Resend), WhatsApp Cloud API |',
        '| **Stories** | Stories éphémères restaurants (likes, vues) |',
        '| **Loyalty** | Points de fidélité, programme de récompenses |',
        '| **Promotions** | Codes promo, réductions |',
        '',
        '### Rôles et permissions',
        '| Rôle | Accès |',
        '|------|-------|',
        '| `SUPER_ADMIN` | Tous les endpoints, gestion utilisateurs, finances globales |',
        '| `BUSINESS_ADMIN` | Ses propres commerces/branches, commandes, analytics, wallet |',
        '| `DRIVER` | Commandes assignées, statut disponibilité, wallet retrait |',
        '| `CLIENT` | Passer commandes, réclamations, profil, adresses, fidélité |',
        '',
        '### Authentification',
        'Tous les endpoints protégés nécessitent un token JWT dans le header `Authorization: Bearer <token>`.',
        'Le token contient `sub` (userId), `role`, et `brandId` (pour les marchands multi-agences).',
        '',
        '### Déploiement',
        '- **Backend** : Render (https://api.fasofree.site)',
        '- **Frontend Client** : Vercel (https://fasofree.site)',
        '- **Frontend Admin** : Vercel (https://admin.fasofree.site)',
        '- **Base de données** : PostgreSQL (Neon)',
        '- **Cache** : Redis (optionnel)',
        '- **Stockage fichiers** : Cloudinary',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .setContact('Koliwa', 'https://fasofree.site', 'contact@fasofree.site')
    .setLicense('Proprietary', 'https://fasofree.site/cgu')
    .addServer(`/${globalPrefix}`, 'Serveur courant')
    .addServer('/', 'Base URL (sans préfixe)')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description:
          'Token JWT obtenu via POST /auth/login ou POST /auth/register',
        in: 'header',
      },
      'JWT-auth',
    )
    .addTag('Authentication', 'Inscription, connexion, OTP, rôles utilisateur')
    .addTag('Users', 'Gestion des comptes utilisateurs, profil, adresses')
    .addTag('Businesses', 'Commerces, branches multi-agences, ownership')
    .addTag('Products', 'Catalogue produits, stock, disponibilité')
    .addTag('Orders', 'Commandes clients, suivi FSM, historique')
    .addTag('Dispatch', 'Attribution livreur, cascade, timeout, refus')
    .addTag('Payments', 'Paiements SasPay, Orange Money, Moov Money, Wave')
    .addTag('Wallets', 'Portefeuilles marchand/livreur, crédits, retraits')
    .addTag('Financial', 'Settlement marchand, commission, rapports financiers')
    .addTag(
      'Analytics',
      'Statistiques ventes, graphiques, comparaison branches',
    )
    .addTag('Reviews', 'Notes et avis clients')
    .addTag('Disputes', 'Réclamations client, résolution')
    .addTag('Chat', 'Messagerie temps réel client-livreur')
    .addTag('Subscriptions', 'Forfaits marchands, abonnements')
    .addTag('Notifications', 'Push, email, WhatsApp')
    .addTag('Stories', 'Stories éphémères restaurants')
    .addTag('Loyalty', 'Points de fidélité')
    .addTag('Promotions', 'Codes promo, réductions')
    .addTag('Settings', 'Configuration agence, tarification')
    .addTag('Tracking', 'Suivi en temps réel des livraisons')
    .addTag('Addresses', 'Adresses de livraison client')
    .addTag('Favorites', 'Restaurants favoris client')
    .addTag('Uploads', 'Upload fichiers vers Cloudinary')
    .addTag('Health', 'Healthcheck, statut système')
    .addTag('Seed', 'Données de test, re-seeding')
    .addTag('Ban Requests', 'Demandes de bannissement')
    .addTag('Internal Chat', 'Chat équipe admin')
    .addTag('OTP Verification', 'Vérification OTP par email')
    .addTag('KYC', 'Vérification identité marchands/livreurs')
    .addTag('Onboarding', 'Candidature marchand/livreur')
    .addTag('SasPay', 'Intégration paiement SasPay')
    .addTag('Webhooks', 'Webhooks paiement, WhatsApp')
    .build();

  // 🔒 Swagger (UI + doc OpenAPI) exposé UNIQUEMENT hors production :
  // la documentation de l'API interne ne doit pas être publique en prod.
  if (!isProduction) {
    const document = SwaggerModule.createDocument(app, swaggerConfig);

    // Génère la spec JSON pour les outils de développement
    try {
      writeFileSync('./swagger-spec.json', JSON.stringify(document, null, 2));
    } catch (err) {
      logger.warn(`Impossible d'écrire swagger-spec.json : ${err.message}`);
    }

    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        docExpansion: 'none', // Garde la documentation lisible au démarrage
        filter: true, // Barre de recherche intégrée dans Swagger
        tagsSorter: 'alpha',
        operationsSorter: 'alpha',
      },
      customSiteTitle: 'Koliwa API Docs',
    });
  }

  // 9. Démarrage du serveur (Adapté pour Render / Cloud / Ngrok)
  const port = Number(process.env.PORT) || 3100;

  // Binding sur '0.0.0.0' impératif pour Render / Docker / Tunnels
  await app.listen(port, '0.0.0.0');

  const bootDuration = Date.now() - startTime;
  logger.log(`⚡ Koliwa Backend prêt en ${bootDuration}ms`);
  logger.log(
    `🚀 API Base URL          : http://0.0.0.0:${port}/${globalPrefix}`,
  );
  // Swagger n'étant monté que hors production, on ne l'annonce pas en prod.
  if (!isProduction) {
    logger.log(`📚 Swagger Documentation : http://0.0.0.0:${port}/api/docs`);
  }
  logger.log(
    `🩺 Healthcheck Endpoint  : http://0.0.0.0:${port}/${globalPrefix}/health`,
  );
}

// Capture propre des erreurs au démarrage
bootstrap().catch((err) => {
  new Logger('Bootstrap').error('❌ Échec critique lors du démarrage :', err);
  process.exit(1);
});

// 10. Gestion des erreurs non capturées
// ✅ FIX #16 : uncaughtException tue le process car l'état est indéfini
process.on('uncaughtException', (error) => {
  new Logger('Bootstrap').error(
    'Uncaught Exception — arrêt du process:',
    error?.message ?? error,
  );
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  new Logger('Bootstrap').error(
    'Unhandled Rejection — arrêt du process:',
    (reason as any)?.message ?? reason,
  );
  process.exit(1);
});
