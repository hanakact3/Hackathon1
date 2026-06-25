/**
 * Cancellation & refund policy engine
 */

function daysUntil(eventDate) {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const event = new Date(eventDate + 'T12:00:00');
  return Math.ceil((event - now) / (1000 * 60 * 60 * 24));
}

function calculateRefund(booking, settings) {
  const days = daysUntil(booking.weddingDate);
  const paid = booking.amountPaid || 0;

  if (days >= settings.fullRefundDays) {
    return {
      eligible: true,
      refundPercent: 100,
      refundAmount: paid,
      reason: `Cancelled ${days} days before event (≥${settings.fullRefundDays} days = full refund)`,
      policyTier: 'full',
    };
  }

  if (days >= settings.partialRefundDays) {
    const pct = settings.partialRefundPercent;
    const amount = Math.round(paid * pct / 100 * 100) / 100;
    return {
      eligible: true,
      refundPercent: pct,
      refundAmount: amount,
      reason: `Cancelled ${days} days before event (${settings.partialRefundDays}-${settings.fullRefundDays} days = ${pct}% refund)`,
      policyTier: 'partial',
    };
  }

  return {
    eligible: false,
    refundPercent: 0,
    refundAmount: 0,
    reason: `Cancelled ${days} days before event (<${settings.partialRefundDays} days = deposit non-refundable)`,
    policyTier: 'none',
  };
}

function canCancel(booking, settings) {
  const days = daysUntil(booking.weddingDate);
  if (booking.status === 'cancelled') {
    return { allowed: false, reason: 'Already cancelled' };
  }
  if (days < 0) {
    return { allowed: false, reason: 'Event has already passed' };
  }
  if (days < settings.minCancelNoticeDays) {
    return {
      allowed: false,
      reason: `Minimum ${settings.minCancelNoticeDays} days notice required (only ${days} days left)`,
    };
  }
  return { allowed: true, daysRemaining: days };
}

module.exports = { daysUntil, calculateRefund, canCancel };
