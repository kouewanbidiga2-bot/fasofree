/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate-limiting derrière un CDN + reverse proxy (Cloudflare → Render).
 *
 * Le guard par défaut utilise `req.ip`, qui prend l'IP du proxy immédiat
 * (edge Cloudflare) quand `trust proxy = 1`. Cette IP change à chaque
 * requête : chaque requête crée alors un bucket différent et le
 * rate-limit ne déclenche jamais (faille HAUTE « aucun rate-limit login »).
 *
 * Ici on prend l'IP RÉELLE du client :
 *   1. `CF-Connecting-IP` (posé par Cloudflare, non falsifiable par le client) ;
 *   2. sinon la 1re IP de `X-Forwarded-For` ;
 *   3. sinon `req.ip`.
 *
 * Le bucket devient stable par client → le 429 se déclenche vraiment.
 */
@Injectable()
export class ProxyThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const headers = req?.headers ?? {};

    const cf = headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.trim()) {
      return `cf:${cf.trim()}`;
    }

    const xff = headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      const first = xff.split(',')[0]?.trim();
      if (first) return `xff:${first}`;
    }

    return `ip:${req?.ip ?? 'unknown'}`;
  }
}
