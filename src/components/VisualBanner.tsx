import { useState, type ReactNode } from 'react';
import { Activity } from 'lucide-react';

interface VisualBannerProps {
  title: string;
  subtitle: string;
  imageSrc: string;
  imageAlt: string;
  eyebrow?: string;
  actions?: ReactNode;
  metrics?: Array<{ label: string; value: string }>;
}

export function VisualBanner({
  title,
  subtitle,
  imageSrc,
  imageAlt,
  eyebrow,
  actions,
  metrics,
}: VisualBannerProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="grid grid-cols-1 items-stretch lg:grid-cols-12">
        <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
          <div>
            {eyebrow && (
              <div className="text-xs font-semibold text-[#0d9488]">{eyebrow}</div>
            )}
            <h2 className="mt-1 text-lg font-bold tracking-tight text-[#0b1f3a] sm:text-xl">
              {title}
            </h2>
            <p className="mt-2 max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
              {subtitle}
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
            {metrics && metrics.length > 0 && (
              <div className="flex flex-wrap items-center gap-5">
                {metrics.map((m) => (
                  <div key={m.label}>
                    <div className="font-mono-tabular text-base font-bold text-[#0b1f3a]">
                      {m.value}
                    </div>
                    <div className="text-[11px] text-slate-500">{m.label}</div>
                  </div>
                ))}
              </div>
            )}
            {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
          </div>
        </div>

        <div className="relative min-h-[200px] bg-slate-900 lg:col-span-5 lg:min-h-[220px]">
          {!imgError ? (
            <img
              src={imageSrc}
              alt={imageAlt}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover lg:h-full"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0b1f3a] via-[#13335d] to-[#0d9488] p-6 text-center text-white">
              <Activity className="h-8 w-8 text-teal-200" />
              <div className="mt-2 text-xs font-semibold text-teal-100">{title}</div>
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0b1f3a]/15 via-transparent to-transparent" />
        </div>
      </div>
    </section>
  );
}
