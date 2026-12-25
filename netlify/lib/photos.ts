import { HttpError } from './auth';

// Real photos of diecast models from the brands' fan wikis (MediaWiki sites with an open API). Nothing is generated.
const WIKIS: Record<string, [string, string]> = {
  'Hot Wheels': ['hotwheels.fandom.com', 'Hot Wheels Wiki'],
  Matchbox: ['matchbox.fandom.com', 'Matchbox Wiki'],
  'MINI GT': ['minigt.fandom.com', 'MINI GT Wiki'],
  'Kaido House': ['minigt.fandom.com', 'MINI GT Wiki'],
  'Tarmac Works': ['tarmacworks.fandom.com', 'Tarmac Works Wiki'],
  INNO64: ['inno64.fandom.com', 'INNO64 Wiki'],
  Tomica: ['tomica.fandom.com', 'Tomica Wiki'],
  Maisto: ['maisto.fandom.com', 'Maisto Wiki'],
};
const IMAGE_HOST = 'static.wikia.nocookie.net';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_PHOTO = 4 * 1024 * 1024;
const MAX_WIKITEXT = 300_000;
const UA = 'Astryx/1.0 (personal diecast collection app)';
// Wiki stand-ins for a missing photo.
const NO_PHOTO = /image[_ ]?not[_ ]?available|no[_ ]?image|placeholder|coming[_ ]?soon/i;

export type Car = { name: string; brand?: string | null; series?: string | null; year?: number | null; color?: string | null };
// sure = the page is exactly this model, so its photo may be used without asking.
export type Photo = { url: string; label: string; page: string; sure: boolean };
export type Found = { photos: Photo[]; site: string | null };

// Each call stops at 4 seconds, and all of them together by the deadline, so the request ends before Netlify's 10.
async function wiki(host: string, params: Record<string, string>, until: number) {
  const ms = Math.min(4000, until - Date.now());
  if (ms < 300) throw new Error('wiki: out of time');
  const u = new URL(`https://${host}/api.php`);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: '2', ...params })) u.searchParams.set(k, v);
  const res = await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`wiki ${res.status}`);
  return res.json() as Promise<any>;
}

const lower = (s?: string | null) => (s ?? '').toLowerCase();
// Accents and spellings are made the same: Huracán = Huracan, gray = grey.
const plain = (s?: string | null) => lower(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\bgray\b/g, 'grey');
const words = (s?: string | null) => plain(s).replace(/hot ?wheels?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>' };
const unescape = (s: string) => s.replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m));
const compact = (s: string) => words(s).join('');
const hasWord = (text: string, w: string) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`).test(text);
// A bracketed code at the end, such as (BNR34), names one version of a casting.
const unbracketed = (t: string) => t.replace(/\s*\([^)]*\)\s*$/, '');
// The car still in its package (card, blister or box) is the photo collectors want; the back of a card does not show the car.
const PACKAGE = /\b(card|carded|package|packaged|packaging|blister|boxed|box|moc)\b/;
const BACK = /\bback of\b|\bcard ?back\b/;
const fileWords = (f: string) => plain(f.replace(/\.[a-z]+$/i, '').replace(/[_-]+/g, ' '));
// Colour names some versions use instead, such as Arancio for orange.
const COLOUR_NAMES: Record<string, string[]> = { orange: ['arancio', 'arancione'], red: ['rosso'], yellow: ['giallo'], white: ['bianco'], black: ['nero'], blue: ['blu'], green: ['verde'], grey: ['grigio'], silver: ['argento'] };
const colourIn = (text: string, w: string) => [w, ...(COLOUR_NAMES[w] ?? [])].some((x) => hasWord(text, x));

// Share of the name's words found as whole words in the page title.
function titleScore(name: string, title: string) {
  const w = words(name);
  const t = new Set(words(title));
  return w.length ? w.filter((x) => t.has(x)).length / w.length : 0;
}

// The tables of a page, read line by line so a broken page cannot make it slow.
function tablesOf(text: string) {
  const out: string[] = [];
  let cur: string[] | null = null, depth = 0;
  for (const line of text.split('\n')) {
    const l = line.trimStart();
    if (l.startsWith('{|')) { depth++; if (depth === 1) cur = []; }
    cur?.push(line);
    if (l.startsWith('|}') && depth > 0 && --depth === 0 && cur) { out.push(cur.join('\n')); cur = null; }
  }
  return out;
}

function galleriesOf(text: string) {
  const out: string[] = [];
  for (let at = text.indexOf('<gallery'); at >= 0; at = text.indexOf('<gallery', at)) {
    const open = text.indexOf('>', at), close = text.indexOf('</gallery>', at);
    if (open < 0 || close < 0) break;
    out.push(text.slice(open + 1, close));
    at = close;
  }
  return out;
}

// One row of a casting page's versions table: its photo, and the text (year, series, colour) to match against.
function versionRows(wikitext: string) {
  const text = wikitext.slice(0, MAX_WIKITEXT);
  const rows: { file: string | null; text: string; label: string; about: string }[] = [];
  for (const t of tablesOf(text)) {
    let last: string | null = null;
    for (const whole of t.split(/\n\|-/).slice(1)) {
      const raw = whole.slice(0, 3000);
      const file = raw.match(/\[\[(?:File|Image):([^|\]]+)/i)?.[1]?.trim() ?? null;
      const flat = unescape(raw).replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, ' ').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
        .replace(/<[^>]+>/g, ' ').replace(/(rowspan|colspan|style|class)="[^"]*"/g, ' ').replace(/'{2,}/g, '');
      // A photo cell spanning rows belongs to the rows under it too.
      last = file ?? last;
      const cells = flat.split(/\n\||\|\|/).map((c) => c.replace(/\s+/g, ' ').replace(/^[\s|]+|[\s|]+$/g, '').trim()).filter((c) => c && !/^\d+\/\d+$/.test(c));
      rows.push({ file: file ?? last, text: plain(flat), label: cells.slice(0, 3).join(' · ').slice(0, 70), about: fileWords(file ?? last ?? '') });
    }
  }
  const gallery = galleriesOf(text).flatMap((g) => g.split('\n').map((l) => l.trim().slice(0, 500)).filter(Boolean)
    .map((l) => {
      const file = l.split('|')[0].replace(/^(File|Image):/i, '').trim(), label = unescape(l.split('|')[1] ?? '').trim().slice(0, 70);
      return { file, text: plain(unescape(l)), label, about: `${fileWords(file)} ${plain(label)}` };
    }));
  return [...rows, ...gallery].filter((r) => r.file && /\.(jpe?g|png|webp|gif)$/i.test(r.file) && !NO_PHOTO.test(r.file) && !BACK.test(r.about))
    .map(({ about, ...r }) => ({ ...r, pack: PACKAGE.test(about) }));
}

const detailWords = (s?: string | null) => words(s).filter((w) => w.length > 2);
function rowScore(r: { text: string }, car: Car) {
  let s = 0;
  if (car.year && hasWord(r.text, String(car.year))) s += 3;
  for (const w of detailWords(car.color)) if (colourIn(r.text, w)) s += 2;
  for (const w of detailWords(car.series)) if (hasWord(r.text, w)) s += 1;
  return s;
}
// A version that has every detail given: the year, and all the colour and series words.
const hasAll = (r: { text: string }, car: Car) =>
  (!!car.year || detailWords(car.color).length > 0) &&
  (!car.year || hasWord(r.text, String(car.year))) && detailWords(car.color).every((w) => colourIn(r.text, w)) &&
  detailWords(car.series).every((w) => hasWord(r.text, w));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The best photos for a car, best first. Everything given is used: the brand picks the wiki, the name finds the model's pages,
// and the year, colour and series find the pages and versions that have them.
export async function findPhotos(car: Car, until = Date.now() + 7000): Promise<Found> {
  const brand = car.brand ?? 'Hot Wheels';
  const [host, site] = Object.hasOwn(WIKIS, brand) ? WIKIS[brand] : [null, null];
  // The brand's own name is not part of the model's name.
  const name = car.name.replace(new RegExp(`\\b${escapeRe(brand)}\\b`, 'gi'), ' ').replace(/\s+/g, ' ').trim() || car.name.trim();
  if (!host || !words(name).length) return { photos: [], site };
  const pageUrl = (t: string) => `https://${host}/wiki/${encodeURIComponent(t.replace(/ /g, '_'))}`;
  // A brand that shares its wiki with another is added to the search, and its own pages rank above the other brand's.
  const others = Object.keys(WIKIS).filter((b) => b !== brand && WIKIS[b][0] === host);
  const marked = (b: string, t: string) => words(b).filter((w) => w.length > 3 && !words(name).includes(w)).some((w) => hasWord(plain(t), w));
  // A brand that is a guest on another brand's wiki (Kaido House on MINI GT) owns only the pages that carry its name.
  const guest = others.length > 0 && !plain(site).startsWith(plain(brand));
  const ownPage = (t: string) => (guest ? marked(brand, t) : !others.some((b) => marked(b, t)));
  const brandFit = (t: string) => (others.length && marked(brand, t) ? 0.3 : 0) - (others.some((b) => marked(b, t)) ? 0.3 : 0);
  const extra = [car.year ? String(car.year) : '', car.color ?? '', car.series ?? '', others.length ? brand : ''].map((x) => x.trim()).filter(Boolean);
  const search = async (q: string) => {
    const r = await wiki(host, { action: 'query', list: 'search', srsearch: q, srlimit: '10', srnamespace: '0' }, until);
    return (r?.query?.search ?? []).map((x: any) => unescape(String(x.title))).filter((t: string) => !/^list of/i.test(t)) as string[];
  };
  // One search by the name, one by the name with the details; the pages found by both rank first.
  const [byName, byAll] = await Promise.all([search(name), extra.length ? search([name, ...extra].join(' ')).catch(() => [] as string[]) : Promise.resolve([] as string[])]);
  const titles = [...new Set([...byName, ...byAll])];
  const pages = titles
    .map((t) => {
      const a = byName.indexOf(t), b = byAll.indexOf(t);
      return { t, s: titleScore(name, t) - (a < 0 ? 0.1 : a * 0.01) + (b < 0 ? 0 : 0.2 - b * 0.01) + brandFit(t) - (/\((police|race|custom)\)/i.test(t) ? 0.05 : 0) };
    })
    .filter((p) => titleScore(name, p.t) >= 0.5).sort((a, b) => b.s - a.s).slice(0, 4).map((p) => p.t);
  if (!pages.length) return { photos: [], site };
  // Exactly this model: the same name, or the only page that is this name plus a version code.
  const key = compact(name);
  const versions = titles.filter((t) => compact(unbracketed(t)) === key);
  const sure = (t: string) => ownPage(t) && (compact(t) === key || (versions.length === 1 && versions[0] === t));

  // The versions tables of the closest pages are read, so the year, colour and series can find the right one.
  const [mains, ...parsed] = await Promise.all([
    wiki(host, { action: 'query', titles: pages.join('|'), prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '500' }, until).catch(() => null),
    ...pages.map((t) => wiki(host, { action: 'parse', page: t, prop: 'wikitext' }, until).catch(() => null)),
  ]);
  const main = new Map<string, string>((mains?.query?.pages ?? []).filter((p: any) => p.thumbnail?.source).map((p: any) => [p.title, p.thumbnail.source]));
  const detail = !!(car.year || car.color || car.series);
  const rows = parsed.flatMap((x, n) => versionRows(String(x?.parse?.wikitext ?? '')).map((r, i) => ({ ...r, page: pages[n], s: rowScore(r, car), i })));
  const matched = detail ? rows.filter((r) => r.s > 0) : [];
  // The best match first: most details, a package photo ahead of a loose car that matches no more, the page of exactly this model, then the closer page.
  const mine = (t: string) => (sure(t) ? 0 : 1);
  const rank = (r: (typeof rows)[number]) => r.s + (r.pack ? 1.5 : 0);
  matched.sort((x, y) => rank(y) - rank(x) || mine(x.page) - mine(y.page) || pages.indexOf(x.page) - pages.indexOf(y.page) || x.i - y.i);
  const rest = [...rows].sort((x, y) => mine(x.page) - mine(y.page) || Number(y.pack) - Number(x.pack));
  // One version of this model's name that has every detail given is the car, so it may be used without asking.
  const full = [...new Set(rows.filter((r) => titleScore(name, r.page) === 1 && hasAll(r, car)).map((r) => r.file))];
  const exact = (r: (typeof rows)[number]) => full.length === 1 && full[0] === r.file && titleScore(name, r.page) === 1 && ownPage(r.page);
  const files = [...new Set([...matched, ...rest].map((r) => r.file!))].slice(0, 16);
  const info = files.length
    ? await wiki(host, { action: 'query', titles: files.map((f) => `File:${f}`).join('|'), prop: 'imageinfo', iiprop: 'url', iiurlwidth: '500' }, until).catch(() => null)
    : null;
  const thumbs = new Map<string, string>((info?.query?.pages ?? []).filter((p: any) => p.imageinfo?.[0]?.thumburl)
    .map((p: any) => [lower(String(p.title).replace(/^File:/, '').replace(/_/g, ' ')), p.imageinfo[0].thumburl]));
  const version = (r: (typeof rows)[number]) => {
    const url = thumbs.get(lower(r.file!.replace(/_/g, ' ')));
    return url ? { url, label: [r.page, r.label].filter(Boolean).join(' · '), page: pageUrl(r.page), sure: sure(r.page) || exact(r) } : null;
  };
  const out: Photo[] = [];
  const add = (p: Photo | null) => { if (p && !out.some((x) => x.url === p.url)) out.push(p); };
  for (const r of matched) add(version(r));
  for (const t of [...pages].sort((x, y) => mine(x) - mine(y))) {
    const m = main.get(t);
    if (m && !NO_PHOTO.test(m)) add({ url: m, label: t, page: pageUrl(t), sure: sure(t) });
  }
  for (const r of rest) add(version(r));
  return { photos: out.slice(0, 8), site };
}

const imageUrl = (u: URL) => u.protocol === 'https:' && u.hostname === IMAGE_HOST && !u.port && !u.username && !u.password;
const refused = () => new HttpError(502, 'Could not get that photo. Try another, or upload your own.');

// Only the wikis' own image server is fetched, also after a redirect, so this cannot be used to reach anything else.
export async function fetchPhoto(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'Not a photo link'); }
  if (!imageUrl(u)) throw new HttpError(400, 'Photos can only come from the diecast wikis');
  const signal = AbortSignal.timeout(6000);
  let res = await fetch(u, { headers: { 'user-agent': UA, accept: IMAGE_TYPES.join(',') }, redirect: 'manual', signal });
  for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop++) {
    const next = res.headers.get('location');
    await res.body?.cancel();
    if (!next) throw refused();
    u = new URL(next, u);
    if (!imageUrl(u)) throw refused();
    res = await fetch(u, { headers: { 'user-agent': UA, accept: IMAGE_TYPES.join(',') }, redirect: 'manual', signal });
  }
  const type = lower(res.headers.get('content-type')).split(';')[0].trim();
  if (!res.ok || !IMAGE_TYPES.includes(type)) { await res.body?.cancel(); throw refused(); }
  const tooBig = () => new HttpError(413, 'That photo is too big. Try another.');
  if (Number(res.headers.get('content-length')) > MAX_PHOTO) { await res.body?.cancel(); throw tooBig(); }
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PHOTO) { await reader.cancel(); throw tooBig(); }
    parts.push(value);
  }
  const data = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { data.set(p, at); at += p.byteLength; }
  return { data, type };
}
