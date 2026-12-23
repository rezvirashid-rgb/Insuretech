import { formatTaka } from '@rokkhok/shared';

interface L { en: string; bn?: string }
export interface Offer { danger: string; areaName: L; line: number; floodedPct: number | null; history: { years: number; crossed: number }; stages: { code: string; name: L; sharePct: number }[]; startsAt: string; endsAt: string; open: boolean; closed: L | null }
export interface MyCover { danger: string; areaName: L; sumPaisa: number; startsAt: string; endsAt: string; line: number | null }
const num = (v: number, bn: boolean) => v.toLocaleString(bn ? 'bn-BD' : 'en-GB');
/** 850 cm is written 8.5 m; shaking is kept in tenths. */
export const level = (danger: string, v: number, bn = false) => (danger === 'FLOOD' ? `${num(v / 100, bn)} ${bn ? 'মি.' : 'm'}` : num(v / 10, bn));
const day = (s: string, bn: boolean, end = false) => new Date(Date.parse(s) - (end ? 1 : 0)).toLocaleDateString(bn ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });

/** What a buyer must know before paying. The warning is never folded away. */
export function ClimateOffer({ o, bn }: { o: Offer; bn: boolean }) {
  const s = (x: L) => (bn && x.bn) || x.en, flood = o.danger === 'FLOOD', line = level(o.danger, o.line, bn);
  return (
    <div data-testid="climate-offer">
      <p>{bn ? `${s(o.areaName)}: ${flood ? 'নদী' : 'কম্পন'} ${line} পার হলে টাকা আসে।` : `${s(o.areaName)}: the money comes when ${flood ? 'the river' : 'the shaking'} crosses ${line}${flood ? '' : ' points'}.`}</p>
      <ul>{o.stages.map((x) => <li key={x.code}>{num(x.sharePct, bn)}%: {s(x.name)}</li>)}</ul>
      <p>{bn ? `কভার ${day(o.startsAt, bn)} থেকে ${day(o.endsAt, bn, true)} পর্যন্ত।` : `Cover runs from ${day(o.startsAt, bn)} to ${day(o.endsAt, bn, true)}.`}</p>
      <div className="said" role="note" data-testid="climate-warning"><strong>{bn ? 'ক্ষতি হলেও টাকা না পেতে পারেন' : 'You can have damage and get nothing'}</strong>{'\n'}{bn ? `${flood ? 'নদী' : 'কম্পন'} সীমার নিচে থাকলে আমরা টাকা দিই না। গত ${num(o.history.years, bn)} বছরে সীমা পার হয়েছে ${num(o.history.crossed, bn)} বছর।` : `We pay nothing if ${flood ? 'the river' : 'the shaking'} stays below the line. It was crossed in ${o.history.crossed} of the last ${o.history.years} years.`}</div>
      {o.closed && <p className="err" data-testid="climate-closed">{s(o.closed)}</p>}
    </div>
  );
}
export function MyClimate({ c, bn }: { c: MyCover; bn: boolean }) {
  const area = (bn && c.areaName.bn) || c.areaName.en, money = formatTaka(c.sumPaisa, bn ? 'bn' : 'en');
  return <div data-testid="my-climate"><p>{bn ? `${area}, ${day(c.startsAt, bn)} থেকে ${day(c.endsAt, bn, true)}। মোট ${money}।` : `${area}, from ${day(c.startsAt, bn)} to ${day(c.endsAt, bn, true)}. ${money} in all.`}</p>
    <p className="muted">{bn ? <>আপনাকে কিছু করতে হবে না। {c.line !== null && `${c.danger === 'FLOOD' ? 'নদী' : 'কম্পন'} ${level(c.danger, c.line, bn)} পার হলে `}টাকা <a href="/wallet">আপনার ওয়ালেটে</a> আসবে।</> : <>You do not need to do anything. {c.line !== null ? `If ${c.danger === 'FLOOD' ? 'the river' : 'the shaking'} crosses ${level(c.danger, c.line)}, ` : ''}the money comes to <a href="/wallet">your wallet</a>.</>}</p></div>;
}
