// Les montants des courses sont regroupés par création. Le statut d'un
// paiement peut changer sans que la date du remboursement soit conservée.
export const financeSeriesSql = `
  WITH bounds AS (
    SELECT (NOW() AT TIME ZONE 'UTC')::date AS today
  ), course_days AS (
    SELECT o."createdAt"::date AS day,
      SUM(t.amount) FILTER (WHERE t.status IN ('success', 'refund_pending', 'refunded')) AS collected,
      SUM(t.amount) FILTER (WHERE t.status = 'refunded') AS refunded,
      SUM(o."deliveryFee") FILTER (WHERE o.status IN ('DELIVERED', 'COMPLETED')) AS "deliveryFees",
      SUM(o."driverCommissionAmount") FILTER (WHERE o.status IN ('DELIVERED', 'COMPLETED')) AS commission,
      SUM(GREATEST(o."deliveryFee" - COALESCE(o."driverCommissionAmount", 0), 0))
        FILTER (WHERE o.status IN ('DELIVERED', 'COMPLETED') AND o."driverId" IS NOT NULL) AS "driverNet"
    FROM orders o
    CROSS JOIN bounds b
    LEFT JOIN transactions t ON t.reference = o."paymentTransactionRef" AND t."orderId" = o.id
    WHERE o."orderType" = 'P2P_DELIVERY'
      AND o."createdAt" >= b.today - 59
      AND o."createdAt" < b.today + 1
    GROUP BY 1
  ), payout_days AS (
    SELECT (p."completedAt" AT TIME ZONE 'UTC')::date AS day, SUM(p."netAmount") AS paid
    FROM payout_requests p
    CROSS JOIN bounds b
    WHERE p.status = 'EXECUTED'
      AND UPPER(p."userRole") IN ('DRIVER', 'COURIER')
      AND p."completedAt" >= ((b.today - 59)::timestamp AT TIME ZONE 'UTC')
      AND p."completedAt" < ((b.today + 1)::timestamp AT TIME ZONE 'UTC')
    GROUP BY 1
  )
  SELECT TO_CHAR(b.today - days.ago, 'YYYY-MM-DD') AS day,
    COALESCE(c.collected, 0) AS collected,
    COALESCE(c.refunded, 0) AS refunded,
    COALESCE(c."deliveryFees", 0) AS "deliveryFees",
    COALESCE(c.commission, 0) AS commission,
    COALESCE(c."driverNet", 0) AS "driverNet",
    COALESCE(p.paid, 0) AS "paidOut"
  FROM bounds b CROSS JOIN GENERATE_SERIES(59, 0, -1) AS days(ago)
  LEFT JOIN course_days c ON c.day = b.today - days.ago
  LEFT JOIN payout_days p ON p.day = b.today - days.ago
  ORDER BY day
`;
