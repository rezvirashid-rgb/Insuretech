'use client';
import { NightPanel } from '@/components/night';

export default function NightPage() {
  return <><h1>Night run</h1><p className="muted">Every night the system does the routine by itself. It never closes a month and never pays anyone.</p><NightPanel full /></>;
}
