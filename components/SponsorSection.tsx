import { getTranslations } from 'next-intl/server';
import {
  FLORIN_STUDIO_URL,
  SPONSOR_TIERS,
  SUPPORT_EMAIL,
  buildSponsorUrl,
} from '@/data/sponsorData';
import Link from './Link';

interface SponsorSectionProps {
  refId: string;
  projectName?: string;
  variant?: 'full' | 'compact';
  id?: string;
}

export default async function SponsorSection({
  refId,
  projectName,
  variant = 'full',
  id,
}: SponsorSectionProps) {
  const t = await getTranslations('sponsor');
  const isCompact = variant === 'compact';

  const heading = isCompact
    ? t('projectTitle', { project: projectName ?? '' })
    : t('title');
  const intro = isCompact
    ? t('projectIntro', { project: projectName ?? '' })
    : t('intro');

  return (
    <section
      id={id}
      aria-labelledby={id ? `${id}-heading` : undefined}
      className={
        isCompact
          ? 'scroll-mt-8 space-y-6 border-t border-gray-900/15 pt-12 dark:border-white/15'
          : 'mt-24 scroll-mt-8 space-y-8 border-t border-gray-900/15 pt-16 dark:border-white/15'
      }
    >
      <header
        className={
          isCompact
            ? 'space-y-3'
            : 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_28rem] lg:items-end'
        }
      >
        <div className="space-y-3">
          <p className="type-meta text-gray-500 dark:text-gray-400">
            {t('kicker')}
          </p>
          <h2
            id={id ? `${id}-heading` : undefined}
            className={
              isCompact
                ? 'text-2xl font-semibold tracking-tight text-gray-950 dark:text-gray-50'
                : 'type-editorial text-3xl text-gray-950 sm:text-4xl dark:text-gray-50'
            }
          >
            {heading}
          </h2>
        </div>
        <p className="max-w-2xl text-base leading-7 text-gray-600 dark:text-gray-400">
          {intro}
        </p>
      </header>

      <div className="grid border-y border-gray-900/15 sm:grid-cols-2 lg:grid-cols-4 dark:border-white/15">
        {SPONSOR_TIERS.map((tier) => (
          <Link
            key={tier.id}
            href={buildSponsorUrl(tier.baseUrl, refId)}
            className="group ease-atelier flex flex-col justify-between gap-4 border-b border-gray-900/10 py-6 transition-colors duration-300 last:border-b-0 hover:bg-gray-900/[0.025] sm:odd:border-r sm:odd:pr-5 sm:even:pl-5 lg:border-r lg:border-b-0 lg:px-5 lg:first:pl-0 lg:last:border-r-0 lg:last:pr-0 dark:border-white/10 dark:hover:bg-white/[0.03] sm:[&:nth-last-child(-n+2)]:border-b-0"
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="type-meta text-gray-600 transition-colors group-hover:text-gray-950 dark:text-gray-400 dark:group-hover:text-gray-50">
                {t(`tiers.${tier.id}.label`)}
              </span>
              <span
                aria-hidden="true"
                className="ease-atelier text-gray-400 transition-[color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-gray-950 dark:group-hover:text-gray-50"
              >
                ↗
              </span>
            </div>
            <div className="space-y-1">
              <p className="text-2xl font-semibold tracking-tight text-gray-950 tabular-nums dark:text-gray-50">
                {tier.amount}
              </p>
              <p className="type-meta text-gray-500 dark:text-gray-400">
                {t(`cadence.${tier.cadence}`)}
              </p>
            </div>
          </Link>
        ))}
      </div>

      <p className="max-w-3xl text-sm leading-6 text-gray-500 dark:text-gray-400">
        {t.rich('disclosure', {
          studio: (chunks) => (
            <Link
              href={FLORIN_STUDIO_URL}
              className="text-gray-700 underline underline-offset-4 transition-colors hover:text-gray-950 dark:text-gray-300 dark:hover:text-gray-50"
            >
              {chunks}
            </Link>
          ),
          email: (chunks) => (
            <Link
              href={`mailto:${SUPPORT_EMAIL}`}
              className="text-gray-700 underline underline-offset-4 transition-colors hover:text-gray-950 dark:text-gray-300 dark:hover:text-gray-50"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </section>
  );
}
