import { useEffect, useState } from 'react';
import { ChevronLeft, Search } from 'lucide-react';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { isAbortError } from '../../../services/httpClient';
import { inventarioService, type BalanceIngrediente } from '../../../services/inventario.service';
import { formatCurrency } from '../../../utils/formatters';
import { rangoActual } from '../../../utils/periodos';
import { Alert } from '../common/Alert';
import { Pagination } from '../common/Pagination';
import { ResumenIngredientePanel } from './ResumenIngredientePanel';

const cantidades = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 4 });
const peso = (oz: number | null) => oz === null ? '—' : `${cantidades.format(oz)} oz`;
const dinero = (q: number | null) => q === null ? '—' : formatCurrency(q);
const boton = 'min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-50 aria-pressed:bg-brand-50 aria-pressed:text-brand-800';
const periodos = [
  { id: 'semana', texto: 'Semana' },
  { id: 'quincena', texto: 'Quincena' },
  { id: 'mes', texto: 'Mes' },
] as const;

export function BalanceProductosPanel() {
  const [periodo, setPeriodo] = useState<(typeof periodos)[number]['id'] | 'personalizado'>('semana');
  const [rango, setRango] = useState(() => rangoActual('semana'));
  const [busqueda, setBusqueda] = useState('');
  const filtro = useDebouncedValue(busqueda.trim(), 300);
  const [pagina, setPagina] = useState(1);
  const [detalle, setDetalle] = useState<BalanceIngrediente | null>(null);
  const [resultado, setResultado] = useState<Awaited<ReturnType<typeof inventarioService.balanceIngredientes>>>();
  const [error, setError] = useState<string | null>(null);
  const valido = Boolean(rango.desde && rango.hasta && rango.desde <= rango.hasta);

  useEffect(() => {
    if (!valido || detalle) return;
    const ctl = new AbortController();
    setResultado(undefined);
    setError(null);
    void inventarioService.balanceIngredientes(pagina, filtro, rango.desde, rango.hasta, ctl.signal)
      .then(setResultado)
      .catch((err: unknown) => {
        if (!isAbortError(err)) setError(err instanceof Error ? err.message : 'No se pudo cargar el balance.');
      });
    return () => ctl.abort();
  }, [pagina, filtro, rango, valido, detalle]);

  if (detalle) return (
    <div className="space-y-3">
      <button type="button" className={`inline-flex items-center gap-1 ${boton}`} onClick={() => setDetalle(null)}>
        <ChevronLeft size={16} aria-hidden="true" /> Volver al balance
      </button>
      <ResumenIngredientePanel ingredienteInicial={detalle} rangoInicial={rango} />
    </div>
  );

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-extrabold text-slate-900">Balance por producto</h2>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Período del balance">
          {periodos.map(({ id, texto }) => (
            <button key={id} type="button" className={boton} aria-pressed={periodo === id} onClick={() => {
              setPeriodo(id); setRango(rangoActual(id)); setPagina(1);
            }}>{texto}</button>
          ))}
        </div>
        {(['desde', 'hasta'] as const).map((campo) => (
          <label key={campo} className="flex flex-col gap-1 text-xs font-bold capitalize">
            {campo}
            <input type="date" className="min-h-10 rounded-lg border border-slate-300 px-2 text-sm" value={rango[campo]}
              onChange={(event) => { setPeriodo('personalizado'); setRango({ ...rango, [campo]: event.target.value }); setPagina(1); }} />
          </label>
        ))}
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">Buscar producto por nombre o código</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-slate-500" />
          <input type="search" maxLength={80} value={busqueda} placeholder="Buscar producto, ej. aguacate"
            className="min-h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm"
            onChange={(event) => { setBusqueda(event.target.value); setPagina(1); }} />
        </label>
      </div>
      {!valido ? <Alert type="warning" message="Selecciona una fecha inicial y una final en orden." /> : error ? (
        <Alert type="error" message={error} />
      ) : !resultado ? <p role="status" className="text-sm text-slate-600">Cargando balance…</p> : resultado.items.length === 0 ? (
        <p className="text-sm text-slate-600">No se encontraron productos.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full whitespace-nowrap text-left text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:p-3">
              <thead className="bg-slate-100"><tr>
                {['Producto', 'Existencia', 'Costo actual / lb', 'Compras del período', 'Promedio de compra / lb', 'Consumo y costo', 'Merma y costo'].map((texto) =>
                  <th key={texto} scope="col">{texto}</th>)}
              </tr></thead>
              <tbody>
                {resultado.items.map((i) => (
                  <tr key={i.id} className="border-t border-slate-100">
                    <td><button type="button" onClick={() => setDetalle(i)} className="font-bold text-brand-800 hover:underline">{i.nombre}</button>
                      <div className="text-xs text-slate-500">{i.codigo}{i.activo ? '' : ' · Inactivo'}</div></td>
                    <td><strong>{peso(i.stockActualOz)}</strong> · {dinero(i.valorActual)}
                      {i.piezasActualesEstimadas != null && (
                        <div className="text-xs font-semibold text-slate-700">{cantidades.format(i.piezasActualesEstimadas)} piezas aprox.</div>
                      )}
                      <div className="text-xs text-slate-500">Al cierre {peso(i.stockCierreOz)}</div></td>
                    <td>{dinero(i.costoActualLb)}</td>
                    <td>{peso(i.comprasOz)} · {dinero(i.costoCompras)}</td>
                    <td><strong>{dinero(i.costoMedioCompraLb)}</strong>
                      {i.primerPrecioLb !== null && i.primerPrecioLb !== i.ultimoPrecioLb && (
                        <div className="text-xs text-slate-500">{dinero(i.primerPrecioLb)} → {dinero(i.ultimoPrecioLb)}</div>
                      )}</td>
                    <td>{peso(i.consumoOz)} · {dinero(i.costoConsumo)}
                      {i.reintegroOz > 0 && <div className="text-xs text-slate-500">Reintegrado {peso(i.reintegroOz)}</div>}</td>
                    <td className={i.mermaOz ? 'font-semibold text-rose-700' : ''}>{peso(i.mermaOz)} · {dinero(i.costoMerma)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination meta={resultado.meta} onPageChange={setPagina} />
        </>
      )}
    </section>
  );
}
