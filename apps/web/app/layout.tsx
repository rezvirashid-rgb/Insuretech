import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/anek-bangla';
import { AppProvider } from '@/lib/session';
import { Shell } from '@/components/Chrome';
import './globals.css';

export const metadata: Metadata = { title: 'Rokkhok', description: 'Integrated insurance platform (POC, synthetic data)' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0a4748' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body><AppProvider><Shell>{children}</Shell></AppProvider></body></html>;
}
