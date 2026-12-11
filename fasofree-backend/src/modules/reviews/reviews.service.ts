/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Review, ReviewTargetType } from './entities/review.entity';
import { CreateReviewDto } from './dto/create-review.dto';

// Une note n'est possible qu'après une commande réellement terminée.
const REVIEWABLE_STATUSES = [
  OrderStatus.COMPLETED,
  OrderStatus.DELIVERED,
];

@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);

  constructor(
    @InjectRepository(Review)
    private readonly reviewRepository: Repository<Review>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
  ) {}

  // Créer un avis (avec pourboire optionnel)
  async createReview(
    reviewerId: string,
    dto: CreateReviewDto,
  ): Promise<Review> {
    // 🔒 La commande doit appartenir à l'auteur de l'avis et être terminée.
    // La cible évaluée est DÉRIVÉE de la commande : le client ne choisit plus
    // qui il note, sinon n'importe quel compte pourrait salir un commerce.
    const order = await this.orderRepository.findOne({
      where: { id: dto.orderId },
    });
    if (!order) throw new NotFoundException('Commande introuvable');
    if (!order.clientId || order.clientId !== reviewerId) {
      throw new ForbiddenException(
        'Vous ne pouvez noter que vos propres commandes',
      );
    }
    if (!REVIEWABLE_STATUSES.includes(order.status)) {
      throw new BadRequestException(
        'Vous pourrez noter cette commande une fois terminée',
      );
    }

    const targetId =
      dto.targetType === ReviewTargetType.BUSINESS
        ? order.businessId
        : order.driverId;
    if (!targetId) {
      throw new BadRequestException(
        'Aucune cible à évaluer sur cette commande',
      );
    }
    if (dto.targetId && dto.targetId !== targetId) {
      throw new BadRequestException(
        'La cible évaluée ne correspond pas à cette commande',
      );
    }

    // Vérifier qu'il n'y a pas déjà un avis pour cette commande + ce type de cible
    const existing = await this.reviewRepository.findOne({
      where: { orderId: dto.orderId, targetType: dto.targetType },
    });
    if (existing) {
      throw new BadRequestException(
        'Vous avez déjà noté cette commande pour ce type de cible',
      );
    }

    const review = this.reviewRepository.create({
      orderId: dto.orderId,
      reviewerId,
      targetId,
      targetType: dto.targetType,
      score: dto.score,
      comment: dto.comment,
      tipAmount: dto.tipAmount || 0,
      tipPaid: false,
    });

    const saved = await this.reviewRepository.save(review);
    this.logger.log(
      `[Review Created] Commande #${dto.orderId} | Note: ${dto.score}/5 | Pourboire: ${dto.tipAmount || 0} FCFA`,
    );
    return saved;
  }

  // Obtenir les avis d'un livreur/coursier/commerce
  async getReviewsForTarget(targetId: string): Promise<Review[]> {
    return this.reviewRepository.find({
      where: { targetId },
      order: { createdAt: 'DESC' },
    });
  }

  // Calculer la note moyenne d'un livreur/coursier/commerce
  async getAverageRating(
    targetId: string,
  ): Promise<{ average: number; count: number }> {
    const result = await this.reviewRepository
      .createQueryBuilder('review')
      .select('AVG(review.score)', 'average')
      .addSelect('COUNT(review.id)', 'count')
      .where('review.targetId = :targetId', { targetId })
      .getRawOne();

    return {
      average: result?.average
        ? parseFloat(parseFloat(result.average).toFixed(1))
        : 0,
      count: parseInt(result?.count || '0', 10),
    };
  }

  // Obtenir les avis d'une commande
  async getReviewsForOrder(orderId: string): Promise<Review[]> {
    return this.reviewRepository.find({
      where: { orderId },
    });
  }

  // Marquer le pourboire comme payé
  async markTipAsPaid(reviewId: string): Promise<void> {
    await this.reviewRepository.update(reviewId, { tipPaid: true });
  }

  // Récupérer les pourboires non payés
  async getUnpaidTips(): Promise<Review[]> {
    return this.reviewRepository.find({
      where: { tipPaid: false },
    });
  }
}
