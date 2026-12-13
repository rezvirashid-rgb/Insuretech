import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppProvider } from '@/lib/session';
import { LocaleToggle, SandboxBanner } from '@/components/Chrome';
import './globals.css';

export const metadata: Metadata = { title: 'Rokkhok', description: 'Integrated insurance platform (POC, synthetic data)' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppProvider>
          <SandboxBanner />
          <header className="top"><a className="brand" href="/">Rokkhok · রক্ষক</a><LocaleToggle /></header>
          <main>{children}</main>
        </AppProvider>
      </body>
    </html>
  );
}
