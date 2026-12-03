import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { backFrom, useHeader } from '../components/Shell'
import { api } from '../lib/api'
import { floater } from '../lib/floater'
import { useData } from '../lib/useData'
import type { Course, CourseHole, CourseTee } from '../../shared/types'
import { checkCard, flaggedCells, type CardRead, type CardTee } from '../../shared/scorecard'
import { safePath, shrink } from '../lib/photo'

const num = (v: string) => (v === '' ? null : parseInt(v.replace(/\D/g, ''), 10) || null)
const dec = (v: string) => (v === '' ? undefined : Number(v.replace(/[^\d.]/g, '')) || undefined)
const PLACEHOLDER = 'New course'
/** Photos are kept under one key per course now; older ones were per tee. */
const PHOTO_TEE = ''

/** What's saved for a course, as an editable card. Printed totals aren't stored, so checks start from the yards alone. */
function fromCourse(c: Course): CardRead {
  const n = c.holes.length > 9 ? 18 : 9
  const col = <T,>(f: (h: CourseHole) => T | undefined) => Array.from({ length: n }, (_, i) => (c.holes[i] ? f(c.holes[i]) ?? null : null))
  const parW = col((h) => h.parW), hcpW = col((h) => h.hcpW), notes = col((h) => h.note)
  return {
    par: col((h) => (c.unverified ? undefined : h.par)), hcp: col((h) => h.hcp),
    ...(parW.some((x) => x != null) ? { parW } : {}), ...(hcpW.some((x) => x != null) ? { hcpW } : {}),
    ...(notes.some(Boolean) ? { notes } : {}),
    ...(c.localRules ? { localRules: c.localRules } : {}),
    tees: c.tees.map((t) => ({
      label: t.name, yards: Array.from({ length: n }, (_, i) => t.yards?.[i] || null),
      ...(t.rating ? { rating: t.rating } : {}), ...(t.slope ? { slope: t.slope } : {}),
      ...(t.ratingW ? { ratingW: t.ratingW } : {}), ...(t.slopeW ? { slopeW: t.slopeW } : {}),
      // A total with no per-hole yards (from an online source) still makes a useful checksum.
      ...(t.totalYards && !t.yards?.some(Boolean) ? { total: t.totalYards } : {}),
    })),
  }
}

/** Pre-round scorecard import. Photo of the blank card → every tee row, par, handicap, notes, local rules → check against the card's own totals → save. */
export default function Scorecard() {
  const loc = useLocation(), nav = useNavigate()
  const [params, setParams] = useSearchParams()
  useHeader({ title: 'Scorecard', back: backFrom(loc.search, { label: 'Courses', to: '/courses' }) })
  const courses = useData(() => api.courses(''))
  const course = courses.data?.find((c) => c.id === params.get('course')) ?? null
  const ai = useData(api.aiStatus)
  const [card, setCard] = useState<CardRead | null>(null)
  const [sel, setSel] = useState(0)
  const [name, setName] = useState('')
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [read, setRead] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [newName, setNewName] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const readRef = useRef<(() => void) | null>(null)
  // Where to go after Save (e.g. back into Play a round with this course picked).
  const then = safePath(params.get('then'))
  const autoRead = params.get('read') === '1'

  useEffect(() => {
    if (!course || card) return
    const c = fromCourse(course)
    setCard(c.tees.length ? c : { ...c, tees: [{ label: 'My tees', yards: Array(c.par.length).fill(null) }] })
    setName(course.name); setShowNotes(!!c.notes)
    setPhoto(`/api/courses/${course.id}/scorecard?tee=${PHOTO_TEE}`)
  }, [course]) // eslint-disable-line react-hooks/exhaustive-deps

  // Came from the course picker with a fresh photo: read it straight away when the coach is on.
  useEffect(() => {
    if (!autoRead || !card || !ai.data || busy) return
    const next = new URLSearchParams(params); next.delete('read'); setParams(next, { replace: true })
    if (ai.data.enabled) readRef.current?.()
  }, [autoRead, !!card, ai.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const issues = useMemo(() => (card ? checkCard(card) : []), [card])
  const flags = useMemo(() => flaggedCells(issues), [issues])

  if (!course) {
    const create = async () => {
      setBusy(true)
      try {
        const id = await api.saveCourse({ name: newName.trim() || PLACEHOLDER, city: null, state: 'TX', holes: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: 4 })), tees: [] })
        await courses.reload(); setParams({ course: id }, { replace: true })
      } catch (e) { floater.set({ text: `Couldn't start the course. ${(e as Error).message}`, busy: false, error: true }) }
      finally { setBusy(false) }
    }
    return (
      <>
        <div className="card">
          <h2>New course</h2>
          <div className="note" style={{ paddingTop: 0 }}>Photo the blank scorecard before you tee off. Name is optional; it's read from the card.</div>
          <div style={{ display: 'flex', gap: 8, padding: '0 16px 16px' }}>
            <input placeholder="Course name" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ flex: 1 }} />
            <button className="btn primary" disabled={busy} onClick={create}>Start</button>
          </div>
        </div>
        {!!courses.data?.length && <>
          <div className="note">Or add the card to a saved course.</div>
          <div className="card">{courses.data.map((c) => <button key={c.id} className="row chev" style={{ width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line)', textAlign: 'left' }} onClick={() => setParams({ course: c.id }, { replace: true })}>{c.name}</button>)}</div>
        </>}
      </>
    )
  }
  if (!card) return null

  const n = card.par.length
  const tee: CardTee | undefined = card.tees[sel]
  const patch = (p: Partial<CardRead>) => setCard((c) => (c ? { ...c, ...p } : c))
  const setTee = (p: Partial<CardTee>) => patch({ tees: card.tees.map((t, i) => (i === sel ? { ...t, ...p } : t)) })
  const cell = (row: 'par' | 'hcp' | 'parW' | 'hcpW', i: number, v: number | null) => { const a = [...(card[row] ?? Array(n).fill(null))]; a[i] = v; patch({ [row]: a }) }
  const setYds = (i: number, v: number | null) => { if (!tee) return; const y = [...tee.yards]; y[i] = v; setTee({ yards: y }) }
  const setNote = (i: number, v: string) => { const a = [...(card.notes ?? Array(n).fill(null))]; a[i] = v || null; patch({ notes: a }) }
  const resize = (to: 9 | 18) => {
    const fit = <T,>(a: (T | null)[] | undefined) => (a ? [...a.slice(0, to), ...Array(Math.max(0, to - a.length)).fill(null)] : undefined)
    setCard({ ...card, par: fit(card.par)!, hcp: fit(card.hcp)!, parW: fit(card.parW), hcpW: fit(card.hcpW), notes: fit(card.notes), tees: card.tees.map((t) => ({ ...t, yards: fit(t.yards)! })) })
  }
  const women = !!(card.parW || card.hcpW)
  const sum = (a: (number | null)[]) => a.reduce<number>((s, x) => s + (x ?? 0), 0)
  const bad = (k: string, h: number) => flags.get(k)?.has(h)

  const onPhoto = async (f?: File) => {
    if (!f) return
    setBusy(true)
    try { await api.putScorecard(course.id, PHOTO_TEE, await shrink(f)); setPhoto(`/api/courses/${course.id}/scorecard?tee=${PHOTO_TEE}&t=${Date.now()}`); floater.set({ text: 'Photo saved', busy: false }) }
    catch (e) { floater.set({ text: `Couldn't save the photo. ${(e as Error).message}`, busy: false, error: true }) }
    finally { setBusy(false) }
  }
  const readPhoto = async () => {
    setBusy(true); floater.set({ text: 'Reading the card…', busy: true })
    try {
      const got = await api.readScorecard(course.id, PHOTO_TEE)
      setCard(got.tees.length ? got : { ...got, tees: card.tees.map((t) => ({ ...t, yards: Array(got.par.length).fill(null) })) })
      setSel(0); setRead(true); setShowNotes(!!got.notes)
      if (got.courseName && (name === PLACEHOLDER || !name.trim())) setName(got.courseName)
      const left = checkCard(got).length
      floater.set({ text: `Read ${got.tees.length} tee ${got.tees.length === 1 ? 'row' : 'rows'}. ${left ? `${left} to check.` : 'Totals match the card.'} Pick your tees, then Save.`, busy: false })
    } catch (e) { floater.set({ text: (e as Error).message, busy: false, error: true }) }
    finally { setBusy(false) }
  }
  readRef.current = readPhoto
  const save = async () => {
    setBusy(true)
    try {
      const holes: CourseHole[] = card.par.map((p, i) => ({
        // Par is the one value the app needs per hole; an unread one keeps what was saved (4 for a new course).
        hole: i + 1, par: Math.min(6, Math.max(3, p ?? course.holes[i]?.par ?? 4)),
        ...(card.hcp[i] ? { hcp: card.hcp[i]! } : {}),
        ...(card.parW?.[i] ? { parW: card.parW[i]! } : {}), ...(card.hcpW?.[i] ? { hcpW: card.hcpW[i]! } : {}),
        ...(card.notes?.[i]?.trim() ? { note: card.notes[i]!.trim() } : {}),
      }))
      const toTee = (t: CardTee): CourseTee => ({
        name: t.label.trim() || 'Tees', yards: t.yards.map((y) => y ?? 0), totalYards: sum(t.yards) || t.total,
        ...(t.rating ? { rating: t.rating } : {}), ...(t.slope ? { slope: t.slope } : {}),
        ...(t.ratingW ? { ratingW: t.ratingW } : {}), ...(t.slopeW ? { slopeW: t.slopeW } : {}),
      })
      // The tees you play go first: Play and New round default to the first tee.
      const ordered = [card.tees[sel], ...card.tees.filter((_, i) => i !== sel)].filter(Boolean).map(toTee)
      await api.saveCourse({ id: course.id, name: name.trim() || course.name, city: course.city, state: course.state ?? 'TX', holes, tees: ordered, localRules: card.localRules?.trim() ?? '' })
      floater.set({ text: issues.length ? `Saved with ${issues.length} unchecked ${issues.length === 1 ? 'item' : 'items'}` : 'Scorecard saved', busy: false })
      courses.reload()
      if (then) nav(`${then}${then.includes('?') ? '&' : '?'}course=${course.id}`, { replace: true })
      else nav(-1)
    } catch (e) { floater.set({ text: `Couldn't save. ${(e as Error).message}`, busy: false, error: true }); setBusy(false) }
  }

  const inp = (label: string, value: number | null | undefined, onChange: (v: number | null) => void, flagged?: boolean) => (
    <input inputMode="numeric" aria-label={label} value={value ?? ''} onFocus={(e) => setTimeout(() => e.target.select())} onChange={(e) => onChange(num(e.target.value))}
      style={flagged ? { borderColor: 'var(--flag)', borderWidth: 2 } : undefined} />
  )
  const cols = `28px repeat(${women ? 5 : 3}, 1fr)`
  const half = (from: number, to: number, label: 'OUT' | 'IN', printed?: number) => {
    const ys = tee?.yards.slice(from, to) ?? [], ps = card.par.slice(from, to)
    const pPrinted = label === 'OUT' ? card.parOut : card.parIn
    const off = (a: number, b?: number) => b != null && a !== b
    return (
      <div className="holegrid" style={{ gridTemplateColumns: cols, paddingBottom: 10 }}>
        <span className="h" style={{ fontSize: 11 }}>{label}</span>
        <span className="h" style={off(sum(ps), pPrinted) ? { color: 'var(--flag)', fontWeight: 700 } : undefined}>{sum(ps) || '—'}{off(sum(ps), pPrinted) ? ` / ${pPrinted}` : ''}</span>
        <span className="h" />
        <span className="h" style={off(sum(ys), printed) ? { color: 'var(--flag)', fontWeight: 700 } : undefined}>{sum(ys) ? sum(ys).toLocaleString() : '—'}{off(sum(ys), printed) ? ` / ${printed!.toLocaleString()}` : ''}</span>
        {women && <><span className="h" /><span className="h" /></>}
      </div>
    )
  }
  const holeRow = (i: number) => (
    <div key={i}>
      <div className="holegrid" style={{ gridTemplateColumns: cols, paddingBottom: showNotes ? 2 : 4 }}>
        <span className="h">{i + 1}</span>
        {inp(`Hole ${i + 1} par`, card.par[i], (v) => cell('par', i, v), bad('par', i + 1))}
        {inp(`Hole ${i + 1} handicap`, card.hcp[i], (v) => cell('hcp', i, v), bad('hcp', i + 1))}
        {inp(`Hole ${i + 1} yards`, tee?.yards[i], (v) => setYds(i, v), tee && bad(`yards:${tee.label}`, i + 1))}
        {women && <>
          {inp(`Hole ${i + 1} women's par`, card.parW?.[i], (v) => cell('parW', i, v))}
          {inp(`Hole ${i + 1} women's handicap`, card.hcpW?.[i], (v) => cell('hcpW', i, v), bad('hcpW', i + 1))}
        </>}
      </div>
      {showNotes && <div style={{ padding: '0 16px 8px 50px' }}><input placeholder="Note, e.g. OB left" value={card.notes?.[i] ?? ''} onChange={(e) => setNote(i, e.target.value)} style={{ width: '100%', minHeight: 36, fontSize: 14 }} /></div>}
    </div>
  )

  return (
    <>
      <div className="card">
        <div className="field"><span className="label">Course</span><input value={name} onChange={(e) => setName(e.target.value)} /></div>
      </div>

      <div className="card">
        <h2>Scorecard photo</h2>
        {photo && <img src={photo} alt={`${name} scorecard`} style={{ width: '100%', display: 'block' }} onError={() => setPhoto(null)} />}
        <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
        <div style={{ padding: '8px 16px 16px', display: 'grid', gap: 8 }}>
          <button className="btn block" disabled={busy} onClick={() => file.current?.click()}>{photo ? 'Replace photo' : 'Take or choose a photo'}</button>
          <button className="btn primary block" disabled={busy || !photo || !ai.data?.enabled} onClick={readPhoto}>Read the card{ai.data?.enabled ? '' : ' (coach is off)'}</button>
          {!ai.data?.enabled && <div className="cap" style={{ color: 'var(--muted)', fontSize: 13 }}>Enter it by hand below. Reading turns on with the coach.</div>}
        </div>
      </div>

      {(read || issues.length > 0) && (
        <div className="card">
          <h2>{issues.length ? `Check ${issues.length === 1 ? 'this' : `these ${issues.length}`}` : 'Totals match the card'}</h2>
          {issues.length > 0 && <div style={{ padding: '0 16px 12px', display: 'grid', gap: 6 }}>
            {issues.map((x, k) => (
              <button key={k} style={{ textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'var(--flag)', fontSize: 14 }}
                onClick={() => { if (x.tee) { const t = card.tees.findIndex((y) => y.label === x.tee); if (t >= 0) setSel(t) } }}>{x.msg}</button>
            ))}
          </div>}
        </div>
      )}

      <div className="card">
        <div className="field"><span className="label">Tees you play from</span>
          <div className="chips">{card.tees.map((t, i) => (
            <button key={i} className="chip" aria-pressed={sel === i} onClick={() => setSel(i)}>{t.label || 'Tees'}{sum(t.yards) ? ` · ${sum(t.yards).toLocaleString()}` : ''}</button>
          ))}
            <button className="chip" onClick={() => { patch({ tees: [...card.tees, { label: `Tee ${card.tees.length + 1}`, yards: Array(n).fill(null) }] }); setSel(card.tees.length) }}>+ Tee</button>
          </div>
        </div>
        {tee && <div style={{ padding: '0 16px 12px', display: 'grid', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 8 }}>
            <label className="cap" style={{ fontSize: 12, color: 'var(--muted)' }}>Label on card<input value={tee.label} onChange={(e) => setTee({ label: e.target.value })} style={{ width: '100%' }} /></label>
            <label className="cap" style={{ fontSize: 12, color: 'var(--muted)' }}>Rating<input inputMode="decimal" value={tee.rating ?? ''} onChange={(e) => setTee({ rating: dec(e.target.value) })} style={{ width: '100%' }} /></label>
            <label className="cap" style={{ fontSize: 12, color: 'var(--muted)' }}>Slope<input inputMode="numeric" value={tee.slope ?? ''} onChange={(e) => setTee({ slope: num(e.target.value) ?? undefined })} style={{ width: '100%' }} /></label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            {(['out', 'in', 'total'] as const).filter((k) => n === 18 || k !== 'in').map((k) => (
              <label key={k} className="cap" style={{ fontSize: 12, color: 'var(--muted)' }}>Card {k === 'total' ? 'TOT' : k.toUpperCase()}<input inputMode="numeric" value={tee[k] ?? ''} onChange={(e) => setTee({ [k]: num(e.target.value) ?? undefined })} style={{ width: '100%' }} /></label>
            ))}
          </div>
          {card.tees.length > 1 && <button className="btn block danger" onClick={() => { patch({ tees: card.tees.filter((_, i) => i !== sel) }); setSel(0) }}>Remove {tee.label || 'this tee'}</button>}
        </div>}
      </div>

      <div className="card">
        <h2>Holes · par {sum(card.par) || '—'}{tee && sum(tee.yards) ? ` · ${sum(tee.yards).toLocaleString()} yd` : ''}</h2>
        <div style={{ display: 'flex', gap: 8, padding: '0 16px 10px', flexWrap: 'wrap' }}>
          {([9, 18] as const).map((k) => <button key={k} className="chip" aria-pressed={n === k} onClick={() => resize(k)}>{k} holes</button>)}
          <button className="chip" aria-pressed={showNotes} onClick={() => setShowNotes(!showNotes)}>Hole notes</button>
          <button className="chip" aria-pressed={women} onClick={() => patch(women ? { parW: undefined, hcpW: undefined } : { parW: Array(n).fill(null), hcpW: Array(n).fill(null) })}>Women's rows</button>
        </div>
        <div className="holegrid" style={{ gridTemplateColumns: cols }}>
          <span className="h">#</span><span className="h">Par</span><span className="h">Hcp</span><span className="h">{tee?.label || 'Yards'}</span>
          {women && <><span className="h">W par</span><span className="h">W hcp</span></>}
        </div>
        {Array.from({ length: Math.min(9, n) }, (_, i) => holeRow(i))}
        {half(0, 9, 'OUT', tee?.out)}
        {n === 18 && <>{Array.from({ length: 9 }, (_, i) => holeRow(i + 9))}{half(9, 18, 'IN', tee?.in)}</>}
      </div>

      <div className="card">
        <div className="field"><span className="label">Local rules</span>
          <textarea rows={3} placeholder="e.g. White stakes OB. Cart path only on 7." value={card.localRules ?? ''} onChange={(e) => patch({ localRules: e.target.value })} style={{ width: '100%' }} /></div>
      </div>

      <div style={{ padding: '4px 16px 24px' }}><button className="btn primary block" style={{ minHeight: 52 }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save scorecard'}</button></div>
    </>
  )
}

