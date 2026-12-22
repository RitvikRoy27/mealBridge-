export type PillTone = 'emerald' | 'amber' | 'danger' | 'neutral';

export function getDonationStatusTone(status: string): PillTone {
  switch (status?.toUpperCase()) {
    case 'AVAILABLE':
    case 'PICKED_UP':
    case 'PARTIALLY_DELIVERED':
    case 'DELIVERED':
    case 'APPROVED':
    case 'RESOLVED':
      return 'emerald';
    case 'CLAIMED':
    case 'PARTIALLY_CLAIMED':
    case 'FULLY_CLAIMED':
    case 'IN_PROGRESS':
    case 'ESCALATED':
      return 'amber';
    case 'EXPIRED':
    case 'REJECTED':
    case 'FLAGGED':
      return 'danger';
    case 'CANCELLED':
      return 'neutral';
    default:
      return 'neutral';
  }
}
