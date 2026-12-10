/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  Injectable,
  Logger,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { promises as fs } from 'fs';
import { join } from 'path';
import { extname } from 'path';
import { v4 as uuidv4 } from 'uuid';
import {
  IStorageDriver,
  UploadedFileResult,
} from '../interfaces/storage-driver.interface';

/**
 * 🖥️ Stockage local (dev / fallback)
 *
 * Utilisé quand Amazon S3 n'est pas configuré (développement local).
 * Les fichiers sont écrits sous ./uploads/<folder>/<uuid><ext> et servis
 * par le backend sur l'URL publique /uploads/<folder>/<uuid><ext>.
 * Le storageKey stocké en base est le chemin relatif (ex: kyc/<ownerId>/xxx.jpg).
 */
@Injectable()
export class LocalStorageProvider implements IStorageDriver {
  private readonly logger = new Logger(LocalStorageProvider.name);
  private readonly rootDir = join(process.cwd(), 'uploads');

  private resolvePath(fileKey: string): string {
    // Sécurité : interdit toute remontée hors du dossier uploads.
    // On normalise les séparateurs et on rejette les segments absolus / '..'.
    const normalized = fileKey.replace(/\\/g, '/');
    const safeKey = normalized
      .split('/')
      .filter((seg) => seg && seg !== '..' && seg !== '.')
      .join('/');
    return join(this.rootDir, safeKey);
  }

  private publicUrl(fileKey: string): string {
    return `/uploads/${fileKey}`;
  }

  private static readonly ALLOWED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf',
  ]);

  private safeExtension(file: Express.Multer.File): string {
    // Dérive l'extension depuis le nom, validée contre une liste blanche.
    // Si l'extension déclarée n'est pas sûre, on la dérive du mimetype.
    const fromName = extname(file.originalname || '').toLowerCase();
    if (LocalStorageProvider.ALLOWED_EXTENSIONS.has(fromName)) {
      return fromName;
    }
    const mime = (file.mimetype || '').toLowerCase();
    const mimeMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/png': '.png',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'application/pdf': '.pdf',
    };
    const fromMime = mimeMap[mime];
    if (fromMime) return fromMime;
    return '';
  }

  private sanitizeFolder(folder: string): string {
    // Garde uniquement les caractères alphanumériques, tirets, underscores et
    // barres obliques pour éviter tout path traversal via le dossier.
    const cleaned = (folder || 'uploads')
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.replace(/[^a-zA-Z0-9_-]/g, ''))
      .filter(Boolean)
      .join('/');
    return cleaned || 'uploads';
  }

  private async ensureDir(dir: string): Promise<void> {
    await fs.mkdir(dir, { recursive: true });
  }

  async uploadFile(
    file: Express.Multer.File,
    folder: string,
  ): Promise<UploadedFileResult> {
    const safeFolder = this.sanitizeFolder(folder);
    const safeExt = this.safeExtension(file);
    const fileKey = `${safeFolder}/${uuidv4()}${safeExt}`;
    try {
      const absPath = this.resolvePath(fileKey);
      await this.ensureDir(join(this.rootDir, safeFolder));
      await fs.writeFile(absPath, file.buffer);
      return {
        url: this.publicUrl(fileKey),
        key: fileKey,
        mimeType: file.mimetype,
        size: file.size,
      };
    } catch (error) {
      this.logger.error(`Erreur stockage local (${fileKey}):`, error);
      throw new InternalServerErrorException(
        'Échec du stockage local du fichier',
      );
    }
  }

  async uploadPrivateFile(
    file: Express.Multer.File,
    folder: string,
  ): Promise<UploadedFileResult> {
    const safeFolder = this.sanitizeFolder(folder);
    const safeExt = this.safeExtension(file);
    const fileKey = `${safeFolder}/${uuidv4()}${safeExt}`;
    try {
      const absPath = this.resolvePath(fileKey);
      await this.ensureDir(join(this.rootDir, safeFolder));
      await fs.writeFile(absPath, file.buffer);
      return {
        url: this.publicUrl(fileKey),
        key: fileKey,
        mimeType: file.mimetype,
        size: file.size,
      };
    } catch (error) {
      this.logger.error(`Erreur stockage local privé (${fileKey}):`, error);
      throw new InternalServerErrorException(
        'Échec du stockage local du document',
      );
    }
  }

  async getSignedReadUrl(fileKey: string): Promise<string> {
    if (fileKey.startsWith('kyc/')) {
      throw new ServiceUnavailableException('Le stockage privé des pièces doit être configuré pour la consultation.');
    }
    return this.publicUrl(fileKey);
  }

  async deleteFile(fileKey: string): Promise<void> {
    try {
      const absPath = this.resolvePath(fileKey);
      await fs.unlink(absPath);
    } catch (error) {
      this.logger.error(`Erreur suppression locale (${fileKey}):`, error);
    }
  }
}
