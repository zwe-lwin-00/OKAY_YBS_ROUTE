"use client";

import { LocaleProvider } from "@/lib/i18n";
import { InstallPrompt } from "./InstallPrompt";
import { ServiceWorkerRegister } from "./ServiceWorkerRegister";
import type { Locale } from "@/lib/i18n";

export function Providers({ children, initialLocale }: { children: React.ReactNode; initialLocale: Locale }) {
  return (
    <LocaleProvider initialLocale={initialLocale}>
      {children}
      <InstallPrompt />
      <ServiceWorkerRegister />
    </LocaleProvider>
  );
}
