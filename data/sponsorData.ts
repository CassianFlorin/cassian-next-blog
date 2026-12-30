export const FLORIN_STUDIO_URL = 'https://florin-studio.com/';
export const SUPPORT_EMAIL = 'support@florin-studio.com';

export interface SponsorTier {
  id: 'coffee' | 'supporter' | 'backer' | 'monthly';
  amount: string;
  cadence: 'oneTime' | 'monthly';
  baseUrl: string;
}

export const SPONSOR_TIERS: SponsorTier[] = [
  {
    id: 'coffee',
    amount: '$5',
    cadence: 'oneTime',
    baseUrl: 'https://buy.stripe.com/9B6bJ1e1K6Cc5p2aL18Vi04',
  },
  {
    id: 'supporter',
    amount: '$15',
    cadence: 'oneTime',
    baseUrl: 'https://buy.stripe.com/4gMeVde1K9Oog3G4mD8Vi05',
  },
  {
    id: 'backer',
    amount: '$30',
    cadence: 'oneTime',
    baseUrl: 'https://buy.stripe.com/3cI5kDe1K9OocRucT98Vi06',
  },
  {
    id: 'monthly',
    amount: '$5 / mo',
    cadence: 'monthly',
    baseUrl: 'https://buy.stripe.com/bJefZh5ve2lW3gU7yP8Vi07',
  },
];

export function buildSponsorUrl(baseUrl: string, refId: string): string {
  return `${baseUrl}?client_reference_id=${encodeURIComponent(refId)}`;
}
