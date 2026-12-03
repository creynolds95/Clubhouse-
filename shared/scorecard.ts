/**
 * Pre-round scorecard import: what a blank course scorecard holds, how to clean an AI read of it,
 * and checks that use the card's own printed totals (OUT / IN / TOT, par 36 / 36 / 72) to catch misreads.
 * Pure functions, shared by the Worker (cleaning the AI reply) and the app (confirm screen).
 */

/** One row of yardages. Cards label tee sets many ways: colour (Blue), number (1), roman numeral (III), name (Championship). */
export interface CardTee {
  /** The label exactly as printed on the card. */
  label: string
  /** One per hole, null when it couldn't be read. */
  yards: (number | null)[]
  /** Printed subtotals and total for this row, used only as checksums. */
  out?: number
  in?: number
  total?: number
  rating?: number
  slope?: number
  /** Women's rating and slope when the card prints both. */
  ratingW?: number
  slopeW?: number
}

export interface CardRead {
  courseName?: string
  /** One per hole (9 or 18 long). null when unread. */
  par: (number | null)[]
  /** Handicap / stroke index per hole. */
  hcp: (number | null)[]
  parOut?: number
  parIn?: number
  parTotal?: number
  /** Women's par / handicap rows, only when printed separately and different. */
  parW?: (number | null)[]
  hcpW?: (number | null)[]
  /** Short printed note per hole ("OB left", "Drop zone"), null when none. */
  notes?: (string | null)[]
  /** Local rules printed on the card, as written. */
  localRules?: string
  tees: CardTee[]
}

export interface CardIssue {
  /** Which row the problem is in. */
  row: 'par' | 'hcp' | 'hcpW' | 'yards'
  /** Tee label for yardage rows. */
  tee?: string
  /** Holes (1-based) to highlight. Empty when it's a total that's off and no single hole is to blame. */
  holes: number[]
  msg: string
}

const int = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = typeof v === 'string' ? parseInt(v.replace(/[^\d]/g, ''), 10) : Number(v)
  return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined
}
const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n * 10) / 10 : undefined
}
const list = (v: unknown, n: number, lo: number, hi: number) =>
  Array.from({ length: n }, (_, i) => (Array.isArray(v) ? int(v[i], lo, hi) ?? null : null))
const sum = (a: (number | null)[]) => a.reduce<number>((s, x) => s + (x ?? 0), 0)
const has = (a: (number | null)[]) => a.length > 0 && a.every((x) => x != null)
const opt = <K extends string>(k: K, v: number | undefined) => (v == null ? {} : ({ [k]: v } as { [P in K]: number }))

/** Turn whatever the model sent back into a well-formed CardRead. Out-of-range values become null, never guesses. */
export function cleanRead(raw: unknown): CardRead {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const lens = [r.par, r.hcp, ...(Array.isArray(r.tees) ? r.tees.map((t) => (t as { yards?: unknown })?.yards) : [])]
    .map((a) => (Array.isArray(a) ? a.length : 0))
  const n = Math.max(...lens, 0) > 9 || r.holes === 18 ? 18 : 9
  const tees: CardTee[] = (Array.isArray(r.tees) ? r.tees : []).flatMap((t, i) => {
    const o = (t ?? {}) as Record<string, unknown>
    const yards = list(o.yards, n, 40, 800)
    if (!yards.some((y) => y != null)) return []
    const label = String(o.label ?? '').trim().slice(0, 30) || `Tee ${i + 1}`
    return [{ label, yards, ...opt('out', int(o.out, 300, 4500)), ...opt('in', int(o.in, 300, 4500)), ...opt('total', int(o.total, 600, 9000)),
      ...opt('rating', num(o.rating, 50, 85)), ...opt('slope', int(o.slope, 55, 155)),
      ...opt('ratingW', num(o.ratingW, 50, 85)), ...opt('slopeW', int(o.slopeW, 55, 155)) }]
  })
  // The same label twice (e.g. two rows both read as "White") would collide on save, so number repeats.
  const seen = new Map<string, number>()
  for (const t of tees) { const k = t.label.toLowerCase(), c = (seen.get(k) ?? 0) + 1; seen.set(k, c); if (c > 1) t.label = `${t.label} ${c}` }
  const name = typeof r.courseName === 'string' ? r.courseName.trim().slice(0, 80) : ''
  const parW = list(r.parW, n, 3, 6), hcpW = list(r.hcpW, n, 1, 18)
  const notes = Array.from({ length: n }, (_, i) => {
    const v = Array.isArray(r.notes) ? r.notes[i] : null
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null
  })
  const rules = typeof r.localRules === 'string' ? r.localRules.trim().slice(0, 1500) : ''
  return {
    ...(name ? { courseName: name } : {}),
    ...(parW.some((x) => x != null) ? { parW } : {}),
    ...(hcpW.some((x) => x != null) ? { hcpW } : {}),
    ...(notes.some(Boolean) ? { notes } : {}),
    ...(rules ? { localRules: rules } : {}),
    par: list(r.par, n, 3, 6),
    hcp: list(r.hcp, n, 1, 18),
    ...opt('parOut', int(r.parOut, 27, 45)), ...opt('parIn', int(r.parIn, 27, 45)), ...opt('parTotal', int(r.parTotal, 27, 90)),
    tees,
  }
}

/** Check a read against itself: printed totals, handicap 1..N each once, and yardage that fits the par. */
export function checkCard(c: CardRead): CardIssue[] {
  const out: CardIssue[] = []
  const n = c.par.length, front = (a: (number | null)[]) => a.slice(0, 9), back = (a: (number | null)[]) => a.slice(9, 18)
  const missing = (a: (number | null)[]) => a.flatMap((x, i) => (x == null ? [i + 1] : []))

  // Par
  const pm = missing(c.par)
  if (pm.length) out.push({ row: 'par', holes: pm, msg: `Par missing on ${holeList(pm)}` })
  const totals = (row: 'par' | 'yards', a: (number | null)[], o?: number, i?: number, t?: number, tee?: string) => {
    const what = row === 'par' ? 'Par' : `${tee} yards`
    if (o != null && has(front(a)) && sum(front(a)) !== o) out.push({ row, tee, holes: [], msg: `${what}: holes 1–9 add to ${fmt(sum(front(a)))}, card says OUT ${fmt(o)}` })
    if (n === 18 && i != null && has(back(a)) && sum(back(a)) !== i) out.push({ row, tee, holes: [], msg: `${what}: holes 10–18 add to ${fmt(sum(back(a)))}, card says IN ${fmt(i)}` })
    if (t != null && has(a) && sum(a) !== t) out.push({ row, tee, holes: [], msg: `${what}: all holes add to ${fmt(sum(a))}, card says total ${fmt(t)}` })
    // Printed OUT + IN should equal the printed total even when a hole is unread.
    if (n === 18 && o != null && i != null && t != null && o + i !== t) out.push({ row, tee, holes: [], msg: `${what}: OUT ${fmt(o)} + IN ${fmt(i)} isn't the total ${fmt(t)}. One of those totals is misread.` })
  }
  totals('par', c.par, c.parOut, c.parIn, c.parTotal)

  // Handicap: each value once. 18-hole cards run 1..18; 9-hole cards often show odd or even only.
  const hcpRow = (row: 'hcp' | 'hcpW', a: (number | null)[], who: string) => {
    const hm = missing(a)
    if (hm.length && hm.length < n) out.push({ row, holes: hm, msg: `${who} missing on ${holeList(hm)}` })
    const at = new Map<number, number[]>()
    a.forEach((h, i) => { if (h != null) at.set(h, [...(at.get(h) ?? []), i + 1]) })
    for (const [h, hs] of at) if (hs.length > 1) out.push({ row, holes: hs, msg: `${who} ${h} appears on ${holeList(hs)}` })
  }
  hcpRow('hcp', c.hcp, 'Handicap')
  if (c.hcpW) hcpRow('hcpW', c.hcpW, "Women's handicap")

  // Yardage per tee
  for (const t of c.tees) {
    const ym = missing(t.yards)
    if (ym.length) out.push({ row: 'yards', tee: t.label, holes: ym, msg: `${t.label} yards missing on ${holeList(ym)}` })
    totals('yards', t.yards, t.out, t.in, t.total, t.label)
    const odd = t.yards.flatMap((y, i) => {
      const p = c.par[i]
      if (y == null || p == null) return []
      // Loose on purpose: forward tees have 160-yard par 4s. This only catches clear misreads (716 for 176).
      return (p === 3 && y > 300) || (p === 4 && (y < 120 || y > 560)) || (p >= 5 && y < 250) ? [i + 1] : []
    })
    if (odd.length) out.push({ row: 'yards', tee: t.label, holes: odd, msg: `${t.label} yards look wrong for the par on ${holeList(odd)}` })
  }
  return out
}

/** Holes to highlight per row, for the confirm screen. Key is "par", "hcp", "hcpW" or "yards:<tee label>". */
export function flaggedCells(issues: CardIssue[]): Map<string, Set<number>> {
  const m = new Map<string, Set<number>>()
  for (const i of issues) {
    const k = i.row === 'yards' ? `yards:${i.tee}` : i.row
    const s = m.get(k) ?? new Set<number>()
    i.holes.forEach((h) => s.add(h)); m.set(k, s)
  }
  return m
}

/** A blank 9 or 18 hole card, for entering by hand. */
export const blankCard = (n: 9 | 18, labels: string[] = []): CardRead => ({
  par: Array(n).fill(null), hcp: Array(n).fill(null),
  tees: labels.map((label) => ({ label, yards: Array(n).fill(null) })),
})

const fmt = (n: number) => n.toLocaleString('en-US')
function holeList(hs: number[]) {
  return hs.length === 1 ? `hole ${hs[0]}` : `holes ${hs.slice(0, -1).join(', ')} and ${hs[hs.length - 1]}`
}

/** The prompt that tells the model what a pre-round scorecard holds. Kept here so tests and the Worker share it. */
export const CARD_PROMPT = `This is a photo of a golf course scorecard, taken before the round. Read the PRINTED course layout only.
Ignore all handwriting: player names, scores, marks, crossings-out. Ignore SCORER, ATTEST and DATE.

Find:
- Hole numbers 1-9 (then OUT) and 10-18 (then IN and TOT). Some cards are 9 holes only.
- Every row of yardages (tee sets). Tee rows are labelled by colour (Blue, White), number (1, 2), roman numeral (I, II, III, IV), name (Championship, Member), or a colour swatch with no text. Use the label exactly as printed; for an unlabelled colour swatch use the colour name. Tee rows can sit anywhere on the card, including below PAR and HANDICAP, so look at the whole card.
- Each tee row's printed OUT, IN and TOT, and its course rating and slope if printed (often "71.2/128").
- PAR per hole and its printed OUT/IN/TOT (e.g. 36, 36, 72). If there are separate men's and women's rows, use the men's row here.
- HANDICAP (also called HCP, HDCP, Stroke Index or S.I.) per hole.
- If women's (ladies') par or handicap rows are printed separately and differ, also return them as parW and hcpW. Women's rating/slope go on the tee row as ratingW/slopeW.
- Short printed notes for a hole (e.g. "OB left", "Drop zone"), as notes[] in hole order, null where none.
- Local rules if printed (OB, cart path, preferred lies, etc.), as one plain-text string.
- The course name if printed.

Reply with JSON only, no prose, in this shape:
{"courseName":"...","par":[5,4,...],"parOut":36,"parIn":36,"parTotal":72,"hcp":[11,5,...],
 "tees":[{"label":"I","yards":[533,376,...],"out":3522,"in":3495,"total":7017,"rating":74.1,"slope":135}],
 "parW":[...],"hcpW":[...],"notes":[null,"OB left",...],"localRules":"..."}
Arrays are in hole order, 9 or 18 long. Put null for any value you cannot read clearly; never guess. Leave out keys that are not printed. List tee rows from longest to shortest.`
