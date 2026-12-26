import { HttpError } from './auth';

// Real photos of diecast models from Amazon India (through SerpApi) and the brands' fan wikis (MediaWiki sites with an open API). Nothing is generated.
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
// Diecast brands whose name in an Amazon title means it is not the brand searched for.
const OTHER_BRANDS = ['matchbox', 'mini gt', 'minigt', 'tarmac works', 'inno64', 'inno 64', 'tomica', 'kaido house', 'maisto', 'welly', 'kinsmart', 'bburago',
  'burago', 'majorette', 'jada', 'greenlight', 'siku', 'centy', 'norev', 'solido', 'autoart', 'minichamps', 'kyosho', 'm2 machines', 'johnny lightning', 'racing champions'];
const SISTER: Record<string, string[]> = { 'Kaido House': ['minigt'] };
const SMALL_SCALE = new Set(['Hot Wheels', 'Matchbox', 'MINI GT', 'Tarmac Works', 'INNO64', 'Kaido House', 'Tomica']);
const BIG_SCALE = /\b1\s*[:/]\s*(12|18|24|32|36|43)\b/;
const PACK = /\bpack of \d+|\b\d+[- ]?(car )?pack\b|\bset of \d+/;
const IMAGE_HOST = 'static.wikia.nocookie.net';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_PHOTO = 4 * 1024 * 1024;
const MAX_WIKITEXT = 300_000;
const UA = 'Astryx/1.0 (personal diecast collection app)';
// Wiki stand-ins for a missing photo.
const NO_PHOTO = /image[_ ]?not[_ ]?available|no[_ ]?image|placeholder|coming[_ ]?soon/i;

export type Car = { name: string; brand?: string | null; series?: string | null; year?: number | null; color?: string | null };
// sure = the page is exactly this model, so its photo may be used without asking. thumb = a small copy to show in the list.
export type Photo = { url: string; thumb?: string; label: string; page: string; sure: boolean };
// retry: the wiki could not be reached and no photo is sure, so a car added by voice should look again later.
export type Found = { photos: Photo[]; site: string | null; amazon: boolean; amazonError?: string; retry?: boolean };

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
// The brand's own name is not part of the model's name.
const nameOnly = (car: Car, brand: string) => car.name.replace(new RegExp(`\\b${escapeRe(brand)}\\b`, 'gi'), ' ').replace(/\s+/g, ' ').trim() || car.name.trim();

async function findOnWiki(car: Car, until: number): Promise<{ photos: Photo[]; site: string | null }> {
  const brand = car.brand ?? 'Hot Wheels';
  const [host, site] = Object.hasOwn(WIKIS, brand) ? WIKIS[brand] : [null, null];
  const name = nameOnly(car, brand);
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

// Amazon India, searched with the brand, name, series and colour. Its photos are mostly the car in its package.
// A listing whose title has the whole name (and the colour given) ranks first; sponsored listings are left out.
async function findOnAmazon(key: string, car: Car, until: number): Promise<Photo[]> {
  const ms = Math.min(7500, until - Date.now());
  if (ms < 500) throw new Error('amazon: out of time');
  const brand = car.brand ?? 'Hot Wheels';
  const name = nameOnly(car, brand);
  // A name with no English letters or digits cannot be matched to a listing.
  if (!words(name).length) return [];
  const k = [brand, name, car.series ?? '', car.color ?? ''].map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
  const u = new URL('https://serpapi.com/search');
  for (const [p, v] of Object.entries({ engine: 'amazon', amazon_domain: 'amazon.in', k, api_key: key })) u.searchParams.set(p, v);
  const res = await fetch(u, { signal: AbortSignal.timeout(ms) });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data || data.error) throw new Error(`Amazon search ${res.status}: ${data ? String(data.error ?? '').slice(0, 200) : 'the answer was cut off or could not be read'}`);
  const nameWords = words(name);
  const colour = detailWords(car.color);
  const hasName = (t: string) => nameWords.every((w) => hasWord(t, w));
  const fits = (t: string) => hasName(t) && colour.every((w) => colourIn(t, w));
  // Another brand's car, a bigger scale than the brand makes, or a multi-car pack is not this car, so it goes lower.
  const mine = [compact(brand), ...(SISTER[brand] ?? [])];
  const others = OTHER_BRANDS.filter((b) => !mine.includes(compact(b)));
  const otherBrand = (t: string) => { const s = ` ${words(t).join(' ')} `; return others.some((b) => s.includes(` ${b} `)); };
  const notThisCar = (t: string) => otherBrand(t) || (SMALL_SCALE.has(brand) && BIG_SCALE.test(t)) || PACK.test(t);
  const ownBrand = (t: string) => (brand === 'Hot Wheels' ? /\b(hot ?wheels|hw)\b/.test(t) : compact(t).includes(compact(brand)));
  const https = (s: unknown): s is string => typeof s === 'string' && s.startsWith('https://');
  const items = (Array.isArray(data?.organic_results) ? data.organic_results : [])
    .filter((x: any) => !x?.sponsored && https(x?.thumbnail) && typeof x.title === 'string')
    .slice(0, 40)
    .map((x: any, i: number) => {
      const t = plain(unescape(x.title));
      const fit = fits(t), off = notThisCar(t);
      return { x, i, fit: fit && !off && ownBrand(t), s: (fit ? 2 : hasName(t) ? 1 : 0) + (car.year && hasWord(t, String(car.year)) ? 0.5 : 0) - (off ? 2 : 0) };
    })
    .sort((a: any, b: any) => b.s - a.s || a.i - b.i)
    .slice(0, 8);
  return items.map(({ x, fit }: any, n: number) => ({
    // The list's small photo, and the same photo at full size (the size code in its name taken out).
    url: x.thumbnail.replace(/\._[^/]+?_\.(jpe?g|png|webp)$/i, '.$1'),
    thumb: x.thumbnail,
    label: [unescape(x.title).slice(0, 90), typeof x.price === 'string' ? x.price.slice(0, 20) : ''].filter(Boolean).join(' · '),
    page: https(x.link_clean) ? x.link_clean : https(x.link) ? x.link : x.thumbnail,
    sure: n === 0 && fit,
  }));
}

// Amazon and the wiki are searched at the same time, and Amazon's photos come first. When the wiki has exactly this model,
// that one is the photo a voice-added car gets. Without the SerpApi key, or when Amazon fails, the wiki's photos are still shown.
export async function findPhotos(given: Car, until = Date.now() + 8000): Promise<Found> {
  const key = process.env.SERPAPI_KEY;
  // Only Hot Wheels cars have a series. Amazon is searched with it (Mainline when none is given);
  // the wiki has no page named Mainline, so there it is left out.
  const hw = (given.brand ?? 'Hot Wheels') === 'Hot Wheels';
  const series = hw ? given.series?.trim() || 'Mainline' : null;
  const forAmazon = { ...given, series };
  const forWiki = { ...given, series: series && !/^main ?line$/i.test(series) ? series : null };
  const [a, w] = await Promise.allSettled([key ? findOnAmazon(key, forAmazon, until) : Promise.resolve(null), findOnWiki(forWiki, until)]);
  const amazon = a.status === 'fulfilled' ? a.value : null;
  const amazonError = a.status === 'rejected' ? String(a.reason?.message ?? a.reason).slice(0, 300) : undefined;
  if (amazonError) console.error('amazon photos', amazonError);
  if (w.status === 'rejected' && !amazon?.length) throw w.reason;
  const wiki = w.status === 'fulfilled' ? w.value : { photos: [], site: null };
  const wikiSure = wiki.photos.filter((p) => p.sure);
  const out: Photo[] = [];
  for (const p of [...(amazon ?? []).map((p) => (wikiSure.length ? { ...p, sure: false } : p)), ...wikiSure, ...wiki.photos.filter((p) => !p.sure)])
    if (!out.some((x) => x.url === p.url)) out.push(p);
  const retry = w.status === 'rejected' && !out.some((p) => p.sure);
  return { photos: out.slice(0, 12), site: wiki.site, amazon: !!amazon, ...(amazonError ? { amazonError } : {}), ...(retry ? { retry } : {}) };
}

const imageUrl = (u: URL) => u.protocol === 'https:' && u.hostname === IMAGE_HOST && !u.port && !u.username && !u.password;
// A link the server signed came from an Amazon search result; it must still be on Amazon's image servers.
const AMAZON_IMAGES = /^(m\.media-amazon\.com|images-(na|eu|fe)\.ssl-images-amazon\.com)$/i;
const amazonUrl = (u: URL) => u.protocol === 'https:' && !u.port && !u.username && !u.password && AMAZON_IMAGES.test(u.hostname);
const allowed = (u: URL, signed: boolean) => imageUrl(u) || (signed && amazonUrl(u));
const refused = () => new HttpError(502, 'Could not get that photo. Try another, or upload your own.');

// Only the wikis' image server, or an Amazon image link this server found and signed, is fetched (also after a redirect), so this cannot reach anything else.
export async function fetchPhoto(raw: string, signed = false) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'Not a photo link'); }
  if (!allowed(u, signed)) throw new HttpError(400, 'Not a photo link found by Astryx');
  const signal = AbortSignal.timeout(6000);
  let res = await fetch(u, { headers: { 'user-agent': UA, accept: IMAGE_TYPES.join(',') }, redirect: 'manual', signal });
  for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop++) {
    const next = res.headers.get('location');
    await res.body?.cancel();
    if (!next) throw refused();
    u = new URL(next, u);
    if (!allowed(u, signed)) throw refused();
    res = await fetch(u, { headers: { 'user-agent': UA, accept: IMAGE_TYPES.join(',') }, redirect: 'manual', signal });
  }
  const said = lower(res.headers.get('content-type')).split(';')[0].trim();
  const type = said === 'image/jpg' ? 'image/jpeg' : said;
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

// SerpApi's own count of this month's searches; asking it costs no search. Only numbers are kept from its answer.
export async function serpAccount() {
  const key = process.env.SERPAPI_KEY;
  if (!key) return null;
  const res = await fetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(4000) });
  const d: any = await res.json().catch(() => null);
  if (!res.ok || !d || d.error) throw new Error(`SerpApi ${res.status}: ${String(d?.error ?? '').slice(0, 200)}`);
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    plan: typeof d.plan_name === 'string' ? d.plan_name.slice(0, 40) : null,
    perMonth: n(d.searches_per_month), used: n(d.this_month_usage), left: n(d.total_searches_left) ?? n(d.plan_searches_left),
  };
}
