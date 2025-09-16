import React, { useState } from 'react'

const API = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001'

function Field({ label, value }) {
  return (
    <div className="border rounded-xl p-3">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="text-sm mt-1">{value}</div>
    </div>
  )
}
const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v||'')
const phoneOk = v => /^[0-9\s+()\-]{7,}$/.test(v||'')

function prettyCat(c) {
  const map = { carpinteria: 'Carpintería', fontaneria: 'Fontanería', clima: 'Climatización', electricidad: 'Electricidad', pintura: 'Pintura', albanileria: 'Albañilería', ventilacion: 'Ventilación', otros: 'Otros' };
  return map[c] || c;
}
function fmtDate(d) { return new Date(d).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' }); }
function fmtTime(d) { return new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }

export default function App() {
  const [messages, setMessages] = useState([
    { role: 'assistant', content: 'Hola 👋 Soy tu asistente de garantía ENUE. Cuéntame qué te ocurre en lenguaje natural y, si quieres, adjunta fotos.' }
  ]);
  const [input, setInput] = useState('');
  const [files, setFiles] = useState([]);
  const [triage, setTriage] = useState(null);
  const [stage, setStage] = useState('chat'); // chat | review | schedule | confirmed
  const [serviceType, setServiceType] = useState('cita'); // cita | llamada_responsable | visita_responsable
  const [contact, setContact] = useState({ name: '', email: '', phone: '' });
  const [chosenSlot, setChosenSlot] = useState(null);
  const [availability, setAvailability] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [consent, setConsent] = useState(false);
  const [emailNotice, setEmailNotice] = useState('');

  const onFiles = e => setFiles(Array.from(e.target.files||[]).slice(0,6));

  async function filesToB64(list){ const toB64=f=>new Promise(res=>{const r=new FileReader();r.onload=()=>res(r.result);r.readAsDataURL(f)}); return Promise.all((list||[]).map(toB64)); }

  async function send() {
    const text = input.trim();
    if (!text && files.length===0) return;
    setMessages(prev => [...prev, ...(text?[{ role: 'user', content: text }]:[])]);
    setInput('');
    setLoading(true); setError(null); setEmailNotice('');
    try {
      const images = await filesToB64(files);
      const r = await fetch(`${API}/api/ia/triage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, images })
      });
      if (!r.ok) throw new Error('Error en triage');
      const data = await r.json();
      setTriage({ ...data, rawText: text, images });
      setStage('review');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function goSchedule() {
    if (serviceType !== 'cita') { setStage('confirmed'); return; }
    setLoading(true); setError(null);
    try {
      const r = await fetch(`${API}/api/availability?trade=${triage.category}&durationMin=${triage.durationMin}`);
      if (!r.ok) throw new Error('Error al cargar disponibilidad');
      const data = await r.json();
      setAvailability(data);
      setStage('schedule');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function confirm() {
    setLoading(true); setError(null); setEmailNotice('');
    try {
      // 1) Crear incidencia (envía email de acuse al cliente e interno)
      const incRes = await fetch(`${API}/api/incidents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client: contact,
          rawText: triage.rawText,
          category: triage.category,
          subcategory: triage.subcategory,
          chapter_code: triage.chapter_code,
          priority: triage.priority,
          locationText: triage.locationText,
          warrantyEligibility: triage.warrantyEligibility,
          images: triage.images || []
        })
      });
      if (!incRes.ok) throw new Error('No se pudo crear la incidencia');
      const incData = await incRes.json();
      if (incData.emailSent) setEmailNotice('Te hemos enviado un email con el resumen.');

      if (serviceType === 'cita') {
        if (!chosenSlot) throw new Error('Elige un hueco');
        // 2) Crear cita (envía email con ICS al cliente)
        const appRes = await fetch(`${API}/api/appointments`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            incidentId: incData.incidentId, technicianId: chosenSlot.technicianId || 'tbd',
            start: chosenSlot.start, end: chosenSlot.end
          })
        });
        if (!appRes.ok) throw new Error('No se pudo reservar la cita');
        const appData = await appRes.json();
        if (appData.emailSent) setEmailNotice('Te hemos enviado la confirmación con un archivo .ics para tu calendario.');
      } else {
        // 2) Solicitud al responsable (email al cliente e interno)
        const reqRes = await fetch(`${API}/api/manager-requests`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ incidentId: incData.incidentId, kind: serviceType })
        });
        if (!reqRes.ok) throw new Error('No se pudo registrar la solicitud al responsable');
        const reqData = await reqRes.json();
        if (reqData.emailSent) setEmailNotice('Te hemos enviado un email de confirmación. El responsable te contactará.');
      }
      setStage('confirmed');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="max-w-4xl mx-auto p-4 sm:p-6">
        <header className="mb-6">
          <h1 className="text-2xl sm:text-3xl font-semibold">ENUE · Portal de Garantía (v0.5)</h1>
          <p className="text-sm text-slate-600">Valencia centro · Email de confirmación al cliente</p>
        </header>

        <div className="bg-white rounded-2xl shadow-sm p-4 sm:p-6 mb-6">
          <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`rounded-2xl px-4 py-2 max-w-[85%] ${m.role === 'user' ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}>
                  {m.content}
                </div>
              </div>
            ))}
            {loading && <div className="text-sm text-slate-500">Procesando…</div>}
            {error && <div className="text-sm text-red-600">{error}</div>}
            {emailNotice && <div className="text-sm text-green-700">{emailNotice}</div>}
          </div>
          {stage === 'chat' && (
            <div className="mt-4 flex flex-col gap-3">
              <div className="flex gap-2">
                <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key==='Enter' && send()}
                  placeholder="Ej: Me gotea la cisterna del baño desde hace unos días"
                  className="flex-1 border rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-blue-500" />
                <button onClick={send} className="px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700">Enviar</button>
              </div>
              <div className="flex items-center gap-3 text-sm">
                <input type="file" accept="image/*" multiple onChange={e=>setFiles(Array.from(e.target.files||[]).slice(0,6))} />
                <span className="text-slate-500">{files.length} foto(s) seleccionadas (máx. 6)</span>
              </div>
            </div>
          )}
        </div>

        {stage === 'review' && triage && (
          <div className="bg-white rounded-2xl shadow-sm p-4 sm:p-6 mb-6">
            <h2 className="text-xl font-semibold mb-3">Revisa y completa tu solicitud</h2>
            <div className="grid sm:grid-cols-2 gap-4 text-sm">
              <Field label="Categoría" value={prettyCat(triage.category)} />
              <Field label="Subcategoría" value={triage.subcategory} />
              <Field label="Prioridad" value={triage.priority === 'urgente' ? 'Urgente (<48h)' : 'Estándar'} />
              <Field label="Duración estimada" value={`${triage.durationMin} min`} />
              <Field label="Ubicación" value={triage.locationText ?? '—'} />
              <Field label="Garantía" value={triage.warrantyEligibility === 'in' ? 'Probablemente entra en garantía' : triage.warrantyEligibility === 'doubt' ? 'Dudosa' : 'Fuera'} />
            </div>

            <div className="grid sm:grid-cols-3 gap-3 mt-4">
              <div className="border rounded-xl p-3">
                <div className="text-xs uppercase tracking-wide text-slate-500">Nombre</div>
                <input className="mt-1 w-full border rounded-lg px-3 py-2" value={contact.name} onChange={e=>setContact({...contact, name:e.target.value})} />
              </div>
              <div className="border rounded-xl p-3">
                <div className="text-xs uppercase tracking-wide text-slate-500">Email</div>
                <input className="mt-1 w-full border rounded-lg px-3 py-2" value={contact.email} onChange={e=>setContact({...contact, email:e.target.value})} />
              </div>
              <div className="border rounded-xl p-3">
                <div className="text-xs uppercase tracking-wide text-slate-500">Teléfono</div>
                <input className="mt-1 w-full border rounded-lg px-3 py-2" value={contact.phone} onChange={e=>setContact({...contact, phone:e.target.value})} />
              </div>
            </div>

            <div className="mt-4 grid sm:grid-cols-2 gap-3">
              <div className="border rounded-xl p-3">
                <div className="text-xs uppercase tracking-wide text-slate-500">Cómo quieres que actuemos</div>
                <select value={serviceType} onChange={e=>setServiceType(e.target.value)} className="mt-1 w-full border rounded-lg px-3 py-2">
                  <option value="cita">Reservar una cita con técnico</option>
                  <option value="llamada_responsable">Que me llame el responsable</option>
                  <option value="visita_responsable">Solicitar visita del responsable</option>
                </select>
              </div>
              <label className="border rounded-xl p-3 flex items-start gap-2">
                <input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} className="mt-1" />
                <span className="text-sm text-slate-700">Acepto el tratamiento de mis datos para gestionar la incidencia conforme a la política de privacidad de ENUE.</span>
              </label>
            </div>

            <div className="mt-4 flex gap-2">
              <button onClick={()=>setStage('chat')} className="px-4 py-2 rounded-xl border hover:bg-slate-50">Añadir más detalles</button>
              <button onClick={goSchedule} disabled={!contact.name || !emailOk(contact.email) || !phoneOk(contact.phone) || !consent}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40">
                {serviceType === 'cita' ? 'Continuar a elegir cita' : 'Enviar solicitud'}
              </button>
            </div>
          </div>
        )}

        {stage === 'schedule' && (
          <div className="bg-white rounded-2xl shadow-sm p-4 sm:p-6 mb-6">
            <h2 className="text-xl font-semibold mb-3">Elige fecha y hora</h2>
            <p className="text-sm text-slate-600 mb-4">Si no ves huecos, el oficio está ocupado esos días.</p>
            {availability.length === 0 ? (
              <div className="p-3 rounded-xl bg-amber-50 text-amber-900 text-sm">No hay disponibilidad en los próximos días.</div>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {availability.map((s, idx) => (
                  <button key={idx} onClick={()=>setChosenSlot(s)}
                    className={`text-left rounded-xl border p-3 hover:shadow-sm ${chosenSlot===s ? 'ring-2 ring-blue-600':''}`}>
                    <div className="text-sm font-medium">{fmtDate(s.start)}</div>
                    <div className="text-sm text-slate-600">{fmtTime(s.start)}–{fmtTime(s.end)}</div>
                    <div className="text-xs text-slate-500 mt-1">{s.technicianName}</div>
                  </button>
                ))}
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={()=>setStage('review')} className="px-4 py-2 rounded-xl border">Volver</button>
              <button disabled={!chosenSlot} onClick={confirm} className="px-4 py-2 rounded-xl bg-blue-600 text-white disabled:opacity-40">
                Confirmar cita
              </button>
            </div>
          </div>
        )}

        {stage === 'confirmed' && triage && (
          <div className="bg-white rounded-2xl shadow-sm p-6">
            <h2 className="text-xl font-semibold mb-2">¡Solicitud registrada! ✅</h2>
            <p className="text-slate-700 mb-4">
              {serviceType === 'cita' ? 'Hemos reservado tu visita. Revisa tu email.' :
               serviceType === 'llamada_responsable' ? 'El responsable te llamará. Revisa tu email.' :
               'Se programará una visita de obra. Revisa tu email.'}
            </p>
            <div className="grid sm:grid-cols-2 gap-4 text-sm">
              <Field label="Categoría" value={prettyCat(triage.category)} />
              <Field label="Subcategoría" value={triage.subcategory} />
            </div>
          </div>
        )}
        <footer className="py-8 text-center text-xs text-slate-500">ENUE · v0.5 · Email al cliente + ICS</footer>
      </div>
    </div>
  )
}
