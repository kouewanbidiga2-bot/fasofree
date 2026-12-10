/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import * as crypto from 'crypto';

export type GeniusPayPaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface GeniusPayPaymentResult {
  id: string;
  status: GeniusPayPaymentStatus;
  checkoutUrl: string | null;
  message: string;
  amount?: number;
  currency?: string;
}

export interface GeniusPayCustomer {
  name?: string;
  email?: string;
  phone?: string;
  country?: string;
}

/**
 * Code USSD Orange Money Burkina Faso. Le client le compose sur son
 * téléphone pour obtenir le code OTP de paiement, qu'il saisit ensuite
 * dans l'application. Le même code fonctionne avec tous les agrégateurs
 * (Orange le génère côté réseau).
 */
export const ORANGE_BF_USSD = '*144*4*6#';

/** Moyen de paiement Koliwa → code GeniusPay. */
const NETWORKS_BF: Record<string, string> = {
  wave: 'wave',
  orange_money: 'orange_money',
  moov_money: 'moov_money',
};

/** Codes acceptés par GeniusPay comme `payment_method` (sinon on utilise `gateway`). */
const PAYMENT_METHOD_CODES = new Set([
  'wave',
  'pawapay',
  'paystack',
  'orange_money',
  'mtn_money',
  'card',
]);

/** Retourne le code GeniusPay, ou null si le moyen n'est pas disponible au Burkina Faso. */
export function toGeniusPayNetwork(method: string): string | null {
  return NETWORKS_BF[String(method).toLowerCase()] ?? null;
}

/** Statuts GeniusPay (`pending`, `processing`, `completed`…) → statuts Koliwa. */
const STATUS: Record<string, GeniusPayPaymentStatus> = {
  pending: 'PENDING',
  initiated: 'PENDING',
  processing: 'PENDING',
  completed: 'SUCCESS',
  success: 'SUCCESS',
  succeeded: 'SUCCESS',
  failed: 'FAILED',
  expired: 'FAILED',
  cancelled: 'FAILED',
  canceled: 'FAILED',
  refunded: 'FAILED',
};

@Injectable()
export class GeniusPayService {
  private readonly logger = new Logger(GeniusPayService.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly country: string;

  constructor(private readonly configService: ConfigService) {
    this.baseUrl = (
      this.configService.get<string>('GENIUSPAY_BASE_URL')?.trim() ||
      'https://geniuspay.ci/api/v1/merchant'
    ).replace(/\/+$/, '');
    this.apiKey = this.configService.get<string>('GENIUSPAY_API_KEY', '').trim();
    this.apiSecret = this.configService
      .get<string>('GENIUSPAY_API_SECRET', '')
      .trim();
    const rawCountry =
      this.configService.get<string>('GENIUSPAY_COUNTRY')?.trim().toUpperCase() ??
      '';
    this.country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : 'BF';

    if (!this.apiKey || !this.apiSecret) {
      this.logger.warn('⚠️ GeniusPay non configuré (GENIUSPAY_API_KEY / GENIUSPAY_API_SECRET manquants)');
    } else {
      this.logger.log(`✅ GeniusPay initialisé — URL: ${this.baseUrl}, pays: ${this.country}`);
    }
  }

  get defaultCountry(): string {
    return this.country;
  }

  get configured(): boolean {
    return Boolean(this.apiKey && this.apiSecret);
  }

  get webhookSecret(): string {
    return this.configService.get<string>('GENIUSPAY_WEBHOOK_SECRET', '').trim();
  }

  private get headers(): Record<string, string> {
    return {
      'X-API-Key': this.apiKey,
      'X-API-Secret': this.apiSecret,
      'Content-Type': 'application/json',
    };
  }

  /** GeniusPay répond sous l'enveloppe `{ success, data }`. */
  private unwrap<T = any>(body: any): T {
    return (body?.data ?? body ?? {}) as T;
  }

  /** Liens renvoyés sans schéma → URL absolue. */
  private absoluteUrl(url?: string | null): string | null {
    if (!url) return null;
    return /^https?:\/\//i.test(url) ? url : `https://${url}`;
  }

  private normalizeStatus(status?: string): GeniusPayPaymentStatus {
    return STATUS[String(status ?? '').toLowerCase()] ?? 'PENDING';
  }

  /**
   * Crée un paiement. Sans `network`, GeniusPay ouvre sa page de checkout où
   * le client choisit lui-même son opérateur. Avec `network`, le client part
   * directement chez l'opérateur (`payment_url`).
   *
   * Au Burkina Faso, Orange Money exige un code OTP : le client le génère en
   * composant `*144*4*6#`, puis l'application l'envoie dans `otp`.
   */
  async createPayment(params: {
    amount: number;
    currency?: string;
    country?: string;
    customer: GeniusPayCustomer;
    network?: string | null;
    gateway?: string;
    description?: string;
    metadata?: Record<string, any>;
    returnUrl?: string;
    errorUrl?: string;
    otp?: string;
    idempotencyKey?: string;
  }): Promise<GeniusPayPaymentResult> {
    if (!this.configured) {
      throw new Error('GeniusPay n’est pas configuré.');
    }

    const body: Record<string, any> = {
      amount: Number(params.amount.toFixed(2)),
      currency: params.currency ?? 'XOF',
      customer: {
        name: params.customer.name,
        email: params.customer.email,
        phone: params.customer.phone,
        country: params.country ?? this.country,
      },
    };
    if (params.network) {
      if (PAYMENT_METHOD_CODES.has(params.network)) {
        body.payment_method = params.network;
      } else {
        body.gateway = params.network;
      }
    }
    if (params.gateway) body.gateway = params.gateway;
    if (params.description) body.description = params.description.slice(0, 500);
    if (params.returnUrl) body.success_url = params.returnUrl;
    if (params.errorUrl) body.error_url = params.errorUrl;
    if (params.metadata) body.metadata = params.metadata;
    // OTP uniquement pour Orange Money : le code USSD *144*4*6# ne sert
    // qu'à cet opérateur. GeniusPay ne documente pas ce champ ; il est
    // transmis en plus pour l'Orange Money du Burkina Faso.
    if (params.otp && params.network === 'orange_money') body.otp = params.otp;

    const headers = { ...this.headers };
    if (params.idempotencyKey) headers['Idempotency-Key'] = params.idempotencyKey;

    try {
      const response = await axios.post(`${this.baseUrl}/payments`, body, {
        headers,
        timeout: 30000,
      });
      const d = this.unwrap<any>(response.data);
      this.logger.log(
        `✅ GeniusPay paiement créé: ${d.reference ?? d.id} (${d.status})`,
      );
      return {
        id: String(d.reference ?? d.id ?? ''),
        status: this.normalizeStatus(d.status),
        checkoutUrl: this.absoluteUrl(d.payment_url ?? d.checkout_url),
        message: d.message ?? 'Paiement initié',
      };
    } catch (error: any) {
      this.logger.error(
        `❌ GeniusPay createPayment HTTP ${error.response?.status}: ${JSON.stringify(error.response?.data ?? error.message)}`,
      );
      throw error;
    }
  }

  /**
   * Paiement hébergé : le client choisit son opérateur sur la page GeniusPay.
   * Utilisé quand le moyen de paiement n'est pas connu à la création.
   */
  async createCheckoutSession(params: {
    amount: number;
    currency?: string;
    description?: string;
    customerEmail: string;
    customerName: string;
    customerPhone?: string;
    returnUrl?: string;
    metadata?: Record<string, any>;
  }): Promise<{ id: string; checkoutUrl: string | null }> {
    const payment = await this.createPayment({
      amount: params.amount,
      currency: params.currency,
      customer: {
        name: params.customerName,
        email: params.customerEmail,
        phone: params.customerPhone,
        country: this.country,
      },
      description: params.description,
      metadata: params.metadata,
      returnUrl: params.returnUrl,
    });
    return { id: payment.id, checkoutUrl: payment.checkoutUrl };
  }

  /** Statut réel d'un paiement côté GeniusPay (réconciliation). */
  async verifyPayment(reference: string): Promise<GeniusPayPaymentResult> {
    if (!this.configured) {
      throw new Error('GeniusPay n’est pas configuré.');
    }
    try {
      const response = await axios.get(
        `${this.baseUrl}/payments/${encodeURIComponent(reference)}`,
        { headers: this.headers, timeout: 15000 },
      );
      const d = this.unwrap<any>(response.data);
      return {
        id: String(d.reference ?? d.id ?? reference),
        status: this.normalizeStatus(d.status),
        checkoutUrl: null,
        message: d.message ?? '',
        amount: d.amount != null ? Number(d.amount) : undefined,
        currency:
          typeof d.currency === 'string'
            ? d.currency.trim().toUpperCase()
            : undefined,
      };
    } catch (error: any) {
      this.logger.error(`❌ GeniusPay verifyPayment ${reference}: ${error.message}`);
      throw error;
    }
  }

  /**
   * Signature webhook GeniusPay : HMAC-SHA256 de `${timestamp}.${rawBody}`,
   * contrôle d'âge ±5 minutes. Fail-closed : toute absence renvoie false.
   */
  verifyWebhookSignature(
    rawBody: string,
    signature: string,
    timestamp: string,
    secret: string,
  ): boolean {
    if (!secret || !signature || !timestamp) return false;

    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(Number(timestamp)) || Math.abs(now - Number(timestamp)) > 300) {
      return false;
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const receivedBuf = Buffer.from(signature.trim().toLowerCase(), 'utf8');
    if (expectedBuf.length !== receivedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, receivedBuf);
  }
}
