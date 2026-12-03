import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Sheet } from './Sheet'
import { CourseEditor } from './CourseEditor'
import { api } from '../lib/api'
import { floater } from '../lib/floater'
import { useData } from '../lib/useData'
import { shrink } from '../lib/photo'
import type { Course, CourseCandidate } from '../../shared/types'

const TAG: Record<string, string> = { golfcourseapi: 'GolfCourseAPI', opengolf: 'OpenGolf', osm: 'OSM' }
const tagLabel = (c: { tags?: string[]; source: string }) => (c.tags?.length ? c.tags : [c.source]).map((t) => TAG[t] ?? t).join(' + ')

export const parOf = (c: Course) => c.holes.reduce((s, h) => s + h.par, 0)

type Area = { label: string; lat: number; lon: number }
const DFW: Area = { label: 'DFW', lat: 32.78, lon: -96.8 }
const loadArea = (): Area => { try { return JSON.parse(localStorage.getItem('clubhouse.area') ?? '') as Area } catch { return DFW } }
const saveArea = (a: Area) => { try { localStorage.setItem('clubhouse.area', JSON.stringify(a)) } catch { /* private mode */ } }
const mi = (km?: number) => (km == null ? null : `${(km * 0.621).toFixed(km < 16 ? 1 : 0)} mi`)
const rowStyle = { width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line)', textAlign: 'left', cursor: 'pointer' } as const

/** Pick a saved course, find one near you or by name, add one by hand, or start from a scorecard photo.
 *  `backLabel` names the screen the photo flow returns to after Save (it comes back with ?course=<id>). */
export function CoursePicker({ onPick, onClose, backLabel = 'Back' }: { onPick: (c: Course) => void; onClose: () => void; backLabel?: string }) {
  const loc = useLocation(), nav = useNavigate()
  const photoIn = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [adding, setAdding] = useState(false)
  const [area, setArea] = useState<Area>(loadArea)
  const [changing, setChanging] = useState(false)
  const [where, setWhere] = useState('')
  const [online, setOnline] = useState<{ candidates: CourseCandidate[]; errors: string[]; info?: string[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const searchOn = dq.trim().length >= 3
  useEffect(() => { const t = setTimeout(() => setDq(q), 500); return () => clearTimeout(t) }, [q])
  const local = useData(() => api.courses(dq), [dq])

  // Online results for the current search text, or the courses near the chosen area. Stale answers are dropped.
  useEffect(() => {
    let live = true
    setSearching(true)
    const at = { lat: area.lat, lon: area.lon }
    ;(searchOn ? api.findCourses(dq, at) : api.nearCourses(at))
      .then((r) => live && setOnline(r))
      .catch((e) => live && setOnline({ candidates: [], errors: [(e as Error).message] }))
      .finally(() => live && setSearching(false))
    return () => { live = false }
  }, [dq, searchOn, area])

  const choose = (a: Area) => { setArea(a); saveArea(a); setChanging(false); setNote(null) }
  const useMyLocation = () => {
    setNote('Finding you…')
    if (!navigator.geolocation) return setNote('Location isn’t available here. Enter a ZIP or city.')
    navigator.geolocation.getCurrentPosition(
      (p) => choose({ label: 'you', lat: p.coords.latitude, lon: p.coords.longitude }),
      () => { setNote('Location is off for this app. Enter a ZIP or city instead.'); setChanging(true) },
      { timeout: 10_000, maximumAge: 600_000 },
    )
  }
  const findPlace = async () => {
    setNote('Looking up…')
    try { choose(await api.geocode(where)); setWhere('') } catch (e) { setNote((e as Error).message) }
  }
  const take = async (c: CourseCandidate) => {
    if (c.savedId) { const hit = local.data?.find((x) => x.id === c.savedId) ?? (await api.courses('')).find((x) => x.id === c.savedId); if (hit && !hit.unverified) { onPick(hit); onClose(); return } }
    setBusy(true)
    try { onPick(await api.importCourse(c)); onClose() }
    catch (e) { floater.set({ text: `Couldn't load that course. ${(e as Error).message}`, busy: false, error: true }) }
    finally { setBusy(false) }
  }
  // Photo first: make a placeholder course, store the photo, then open the scorecard screen to read and confirm it.
  const fromPhoto = async (f?: File) => {
    if (!f) return
    setBusy(true); floater.set({ text: 'Saving photo…', busy: true })
    try {
      const id = await api.saveCourse({ name: q.trim() || 'New course', city: null, state: 'TX', holes: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: 4 })), tees: [] })
      await api.putScorecard(id, '', await shrink(f))
      floater.set({ text: 'Photo saved', busy: false })
      const here = loc.pathname
      nav(`/scorecard?${new URLSearchParams({ course: id, read: '1', then: here, from: `${backLabel}|${here}` })}`)
    } catch (e) { floater.set({ text: `Couldn't save the photo. ${(e as Error).message}`, busy: false, error: true }); setBusy(false) }
  }
  const savedIds = new Set(local.data?.map((c) => c.id))
  const list = online?.candidates.filter((c) => !c.savedId || !savedIds.has(c.savedId)) ?? []

  return (
    <>
      <Sheet title="Course" tall onClose={onClose}>
        <input ref={photoIn} type="file" accept="image/*" hidden onChange={(e) => fromPhoto(e.target.files?.[0])} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, padding: '12px 16px 0' }}>
          <button className="btn" disabled={busy} onClick={() => setAdding(true)}>Add by hand</button>
          <button className="btn" disabled={busy} onClick={() => photoIn.current?.click()}>Scorecard photo</button>
        </div>
        <div className="field"><input placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" /></div>
        {local.data?.map((c) => (
          <button key={c.id} className="row" style={rowStyle} onClick={async () => { if (c.unverified) { setBusy(true); try { c = await api.refreshCourse(c.id) } catch { /* keep the saved card */ } setBusy(false) } onPick(c); onClose() }}>
            <div className="grow">{c.name}<div className="cap">{[c.city, `${c.holes.length} holes · par ${parOf(c)}`, c.unverified ? 'check pars' : null].filter(Boolean).join(' · ')}</div></div>
          </button>
        ))}
        {local.data && !local.data.length && searchOn && <div className="note">No saved course matches “{dq}”.</div>}

        <div className="row" style={{ borderTop: '1px solid var(--line)' }}>
          <div className="grow" style={{ minWidth: 0 }}><span className="label">{searchOn ? 'Online matches' : `Near ${area.label.replace(/^Near /, '')}`}</span></div>
          <button className="txt quiet" style={{ background: 'none', border: 0, color: 'var(--accent)', minHeight: 44, padding: '0 8px' }} onClick={useMyLocation}>Use my location</button>
          <button className="txt quiet" style={{ background: 'none', border: 0, color: 'var(--accent)', minHeight: 44, padding: '0 8px' }} onClick={() => setChanging((v) => !v)}>Change</button>
        </div>
        {changing && (
          <div className="field" style={{ display: 'flex', gap: 8 }}>
            <input placeholder="ZIP or city" inputMode="text" enterKeyHint="go" value={where} onChange={(e) => setWhere(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && where.trim() && findPlace()} />
            <button className="btn" disabled={!where.trim()} onClick={findPlace}>Go</button>
          </div>
        )}
        {note && <div className="note">{note}</div>}
        {searching && <div className="note">{searchOn ? 'Searching…' : 'Finding courses nearby…'}</div>}
        {list.map((c) => (
          <button key={`${c.source}${c.externalId}`} className="row" disabled={busy} style={rowStyle} onClick={() => take(c)}>
            <div className="grow">{c.name}<div className="cap">{[mi(c.distanceKm), c.city, c.savedId ? 'saved' : null, tagLabel(c)].filter(Boolean).join(' · ')}</div></div>
          </button>
        ))}
        {!searching && online && !list.length && !online.errors.length && <div className="note">{searchOn ? 'Nothing found. Try fewer words, or add it by hand.' : 'No courses found here yet. Try a nearby ZIP.'}</div>}
        {!searching && online && !list.length && online.info?.length ? <div className="cap" style={{ padding: '0 16px 8px' }}>{online.info.join(' · ')}</div> : null}
        {online?.errors.map((e) => <div key={e} className="note" style={{ color: 'var(--flag)' }}>{e}</div>)}
      </Sheet>
      {adding && <CourseEditor initialName={q.trim()} onClose={() => setAdding(false)} onSaved={(c) => { onPick(c); onClose() }} />}
    </>
  )
}
