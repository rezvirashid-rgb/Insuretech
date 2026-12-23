import { Check, HeartPulse } from 'lucide-react';
import { Mark, River, Stat, Status } from '@/components/ui';

/** The living style page: what the design tokens and shared parts look like. Rules are in docs/design-system.md. */
const TEAL = ['50', '100', '200', '300', '400', '600', '700', '800', '900', '950'].map((n) => `--teal-${n}`);
const Swatch = ({ v }: { v: string }) => <div><div style={{ background: `var(${v})`, height: '3.5rem', borderRadius: 'var(--r-m)', border: '1px solid var(--line)' }} /><small className="muted">{v.slice(2)}</small></div>;
const palette = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(5.5rem,1fr))', gap: '.6rem' } as const;

export default function Design() {
  return (
    <>
      <section className="hero"><River /><span style={{ display: 'block', width: '4rem' }}><Mark /></span><h1>Rokkhok design system</h1><p>A shield over a river, with the sun above it. রক্ষক means protector.</p></section>
      <section className="card"><h2>Colour</h2>
        <h3>River teal, the brand</h3><div style={palette}>{TEAL.map((v) => <Swatch key={v} v={v} />)}</div>
        <h3>Marigold, the accent, and neutrals</h3><div style={palette}>{['--sun-100', '--sun-300', '--sun-400', '--bg', '--sunken', '--line', '--line-strong', '--muted', '--ink'].map((v) => <Swatch key={v} v={v} />)}</div>
        <h3>Meaning</h3><div style={palette}>{['--ok-bg', '--ok', '--warn-bg', '--warn', '--danger-bg', '--danger', '--info-bg', '--info'].map((v) => <Swatch key={v} v={v} />)}</div>
      </section>
      <section className="card"><h2>Type: Anek Bangla</h2><p style={{ fontSize: '1.75rem', fontWeight: 700, margin: 0 }}>Your cover starts today. আপনার কভার আজ থেকে শুরু।</p><p>One family for English and Bangla, so both read with the same voice. ইংরেজি ও বাংলা একই পরিবারে।</p><p className="muted">Quiet text explains. Numbers line up: Tk 9,545 and Tk 12,360.</p></section>
      <section className="card"><h2>Actions and fields</h2>
        <div className="row"><button className="primary">Buy</button><button>Show the price</button><button className="quiet">Cancel</button><button className="primary" disabled>Not ready</button><div className="seg"><button className="on">Health</button><button>Motor</button><button>Life</button></div></div>
        <div className="grid"><div><label htmlFor="d1">Age</label><input id="d1" defaultValue="35" /></div><div><label htmlFor="d2">Plan</label><select id="d2" defaultValue="Silver"><option>Silver</option><option>Gold</option></select></div></div></section>
      <section className="card"><h2>Status: words first, colour second</h2><div className="row">{['IN_FORCE', 'PAID', 'PAYMENT_PENDING', 'UW_REFERRED', 'UNDER_REVIEW', 'REJECTED', 'LAPSED', 'DRAFT'].map((v) => <Status key={v} v={v} />)}</div>
        <p role="status">Your change is saved.</p><p className="err" role="alert">This quote has expired. Please get a new one.</p><p role="note">A person will look at this first.</p></section>
      <section className="card"><h2>Figures</h2><div className="stats"><Stat label="Policies in force" value="128" /><Stat label="Written premium" value="Tk 12,40,500" /><Stat label="Claims past deadline" value="2" tone="bad" /></div></section>
      <article className="card policy"><header className="policy-head"><River /><HeartPulse className="icon" aria-hidden="true" /><div><h2>Family Health Shield</h2><p>Example insurer · Tk 9,545 a year</p><p className="no"><strong>EXAMPLE-H-0001</strong></p></div><Status v="IN_FORCE" /></header>
        <div className="policy-body"><ul className="ticks"><li><Check className="icon" aria-hidden="true" /><span>Hospital stay<small>Starts after 30 days</small></span></li></ul></div></article>
    </>
  );
}
