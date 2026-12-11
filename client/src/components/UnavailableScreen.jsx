import { useEffect } from 'react';
import { Building2, Archive } from 'lucide-react';
import clsx from 'clsx';
import { ThemeToggle } from './ui/ThemeToggle.jsx';

const COPY = {
  suspended: {
    icon: Building2,
    heading: 'This Company Is Temporarily Unavailable',
    message: 'We’re sorry, but this company’s online system is currently unavailable. Please contact the business administrator for further information.',
    tone: 'from-amber-500 to-orange-500', ring: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  deleted: {
    icon: Archive,
    heading: 'This Company’s Website Is No Longer Available',
    message: 'The website or service you are trying to access is no longer available. Please contact the business directly if you need further assistance.',
    tone: 'from-slate-500 to-slate-700', ring: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
  },
};

// Shown instead of a company's pages when it has been suspended or deleted. Deliberately plain: it never says why,
// and shows only the company's own name and logo, so nothing private (or from another company) leaks.
export function UnavailableScreen({ kind, brandName, logoUrl }) {
  const c = COPY[kind] ?? COPY.suspended;
  const Icon = c.icon;
  useEffect(() => {
    const previous = document.title;
    document.title = brandName ? `Unavailable — ${brandName}` : 'Unavailable';
    return () => { document.title = previous; };
  }, [brandName]);

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-slate-50 via-slate-100 to-slate-50 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {logoUrl && <img src={logoUrl} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl object-contain" />}
          {brandName && <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{brandName}</p>}
        </div>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">
        <div className="w-full max-w-lg text-center" role="alert">
          <span className={clsx('mx-auto flex h-24 w-24 items-center justify-center rounded-full', c.ring)}><Icon size={44} aria-hidden="true" /></span>
          <div className={clsx('mx-auto mt-6 h-1 w-16 rounded-full bg-gradient-to-r', c.tone)} aria-hidden="true" />
          <h1 className="mt-6 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-3xl">{c.heading}</h1>
          <p className="mt-4 text-base text-slate-600 dark:text-slate-400">{c.message}</p>
        </div>
      </main>
    </div>
  );
}
