import { useEffect, useState } from 'react';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import type { IngredienteModel, PaginationMeta } from '../../../models';
import { isAbortError } from '../../../services/httpClient';
import { inventarioService, type ResumenIngrediente } from '../../../services/inventario.service';
import { formatCurrency } from '../../../utils/formatters';
import { rangoActual } from '../../../utils/periodos';
import { Alert } from '../common/Alert';
import { Field } from '../common/Field';
import { Pagination, usePaginacionLocal } from '../common/Pagination';

const opciones = [
  { id: 'todo', label: 'Todo' },
  { id: 'existencias', label: 'Existencias' },
  { id: 'compras', label: 'Compras' },
  { id: 'consumo', label: 'Consumo y ventas' },
  { id: 'mermas', label: 'Mermas' },
] as const;
const boton = 'min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-50 aria-pressed:border-brand-700 aria-pressed:bg-brand-50 aria-pressed:text-brand-800';
const input = 'min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm';
const formatoCantidad = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 4 });

function monto(valor: number | null) {
  return valor === null ? '—' : formatCurrency(valor);
}

export function ResumenIngredientePanel({ ingredienteInicial = null, rangoInicial }: {
  ingredienteInicial?: Pick<IngredienteModel, 'id' | 'nombre' | 'codigo'> | null;
  rangoInicial?: { desde: string; hasta: string };
}) {
  const [busqueda, setBusqueda] = useState('');
  const filtro = useDebouncedValue(busqueda.trim(), 300);
  const [pagina, setPagina] = useState(1);
  const [lista, setLista] = useState<{ items: IngredienteModel[]; meta: PaginationMeta }>();
  const [seleccion, setSeleccion] = useState(ingredienteInicial);
  const [rango, setRango] = useState(() => rangoInicial ?? rangoActual('semana'));
  const [vista, setVista] = useState<(typeof opciones)[number]['id']>('todo');
  const [datos, setDatos] = useState<ResumenIngrediente>();
  const [cargando, setCargando] = useState(false);
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [errorResumen, setErrorResumen] = useState<string | null>(null);

  useEffect(() => {
    if (!filtro || seleccion) return;
    const controller = new AbortController();
    setLista(undefined);
    setErrorLista(null);
    void inventarioService.listarExistencias(pagina, filtro, false, controller.signal)
      .then(setLista).catch((err: unknown) => {
        if (!isAbortError(err)) setErrorLista('No se pudo buscar el ingrediente.');
      });
    return () => controller.abort();
  }, [filtro, pagina, seleccion]);

  useEffect(() => {
    if (!seleccion || !rango.desde || !rango.hasta || rango.desde > rango.hasta) return;
    const controller = new AbortController();
    setCargando(true);
    setDatos(undefined);
    setErrorResumen(null);
    void inventarioService.resumenIngrediente(seleccion.id, rango.desde, rango.hasta, controller.signal)
      .then(setDatos)
      .catch((err: unknown) => {
        if (!isAbortError(err)) setErrorResumen(err instanceof Error ? err.message : 'No se pudo cargar el resumen.');
      })
      .finally(() => { if (!controller.signal.aborted) setCargando(false); });
    return () => controller.abort();
  }, [seleccion, rango.desde, rango.hasta]);

  const dias = usePaginacionLocal(datos?.dias ?? [], `${seleccion?.id ?? ''}-${rango.desde}-${rango.hasta}`);
  const mostrarExistencias = vista === 'todo' || vista === 'existencias';
  const mostrarCompras = vista === 'todo' || vista === 'compras';
  const mostrarConsumo = vista === 'todo' || vista === 'consumo';
  const mostrarMermas = vista === 'todo' || vista === 'mermas';
  const rangoValido = Boolean(rango.desde && rango.hasta && rango.desde <= rango.hasta);
  const totales = datos?.totales;
  const volumen = datos?.ingrediente.unidadBase === 'ml';
  const cantidad = (valor: number | null) => valor === null ? '—'
    : `${formatoCantidad.format(valor)} ${volumen ? 'ml' : 'oz'} · ${formatoCantidad.format(valor / (volumen ? 1000 : 16))} ${volumen ? 'l' : 'lb'}`;
  const hoy = rangoActual('dia').hasta;

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-extrabold text-slate-900">Resumen por ingrediente</h2>
      {seleccion ? (
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-bold">{seleccion.nombre} <span className="text-xs font-normal text-slate-500">{seleccion.codigo}</span></h3>
          <button type="button" className={boton} onClick={() => {
            setSeleccion(null);
            setDatos(undefined);
          }}>Cambiar ingrediente</button>
        </div>
      ) : (
        <div className="max-w-lg space-y-2">
          <Field label="Buscar por nombre o código">
            <input type="search" className={input} maxLength={80} value={busqueda} placeholder="Ej. Aguacate"
              onChange={(e) => { setBusqueda(e.target.value); setPagina(1); }} />
          </Field>
          {errorLista && <Alert type="error" message={errorLista} />}
          {filtro && filtro === busqueda.trim() && lista && (lista.items.length > 0 ? (
            <>
              <ul className="divide-y rounded-lg border border-slate-200">
                {lista.items.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="flex min-h-10 w-full items-center justify-between gap-2 px-3 text-left text-sm hover:bg-slate-50"
                      onClick={() => { setSeleccion(item); setErrorResumen(null); }}>
                      <strong>{item.nombre}</strong><span className="text-slate-600">{item.codigo}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {lista.meta.totalPages > 1 && <Pagination meta={lista.meta} onPageChange={setPagina} />}
            </>
          ) : <p className="text-sm text-slate-600">No se encontraron ingredientes.</p>)}
        </div>
      )}
      {seleccion && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Desde"><input type="date" className={input} max={hoy} value={rango.desde}
              onChange={(e) => setRango({ ...rango, desde: e.target.value })} /></Field>
            <Field label="Hasta"><input type="date" className={input} max={hoy} value={rango.hasta}
              onChange={(e) => setRango({ ...rango, hasta: e.target.value })} /></Field>
            <button type="button" className={boton} onClick={() => setRango(rangoActual('dia'))}>Hoy</button>
            <button type="button" className={boton} onClick={() => setRango(rangoActual('semana'))}>Esta semana</button>
            <button type="button" className={boton} onClick={() => setRango(rangoActual('quincena'))}>Esta quincena</button>
            <button type="button" className={boton} onClick={() => setRango(rangoActual('mes'))}>Este mes</button>
          </div>
          {!rangoValido ? <Alert type="warning" message="Selecciona una fecha inicial y una final en orden." />
            : cargando ? <p role="status" className="text-sm text-slate-600">Cargando resumen…</p>
            : errorResumen ? <Alert type="error" message={errorResumen} /> : null}
        </>
      )}
      {rangoValido && datos && totales && (
        <>
          <dl className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl bg-slate-100 p-3">
              <dt className="text-xs font-semibold text-slate-600">Existencia actual</dt>
              <dd className="font-bold">{cantidad(datos.ingrediente.stockActualOz)}</dd>
              {datos.ingrediente.piezasActualesEstimadas != null && (
                <dd className="text-xs font-semibold">{formatoCantidad.format(datos.ingrediente.piezasActualesEstimadas)} piezas aprox.</dd>
              )}
              <dd className="text-xs">Inicio {cantidad(totales.stockInicialOz)} · Cierre {cantidad(totales.stockCierreOz)}</dd>
            </div>
            <div className="rounded-xl bg-sky-50 p-3">
              <dt className="text-xs font-semibold text-slate-600">Compras</dt>
              <dd className="font-bold">{cantidad(totales.comprasOz)} · {monto(totales.costoCompras)}</dd>
              <dd className="text-xs">Costo promedio actual {monto(datos.ingrediente.costoPromedioOz * (volumen ? 1000 : 16))} por {volumen ? 'litro' : 'libra'}</dd>
            </div>
            <div className="rounded-xl bg-orange-50 p-3">
              <dt className="text-xs font-semibold text-slate-600">Consumo en pedidos y ventas</dt>
              <dd className="font-bold">{cantidad(totales.consumoOz)} · {monto(totales.costoConsumo)}</dd>
              <dd className="text-xs">Reintegrado por anulación {cantidad(totales.reintegrosOz)} · {monto(totales.costoReintegros)}</dd>
            </div>
            <div className="rounded-xl bg-rose-50 p-3">
              <dt className="text-xs font-semibold text-slate-600">Merma</dt>
              <dd className="font-bold">{cantidad(totales.mermaOz)} · {monto(totales.costoMerma)}</dd>
            </div>
          </dl>
          <dl className="grid gap-3 md:grid-cols-3">
            <div><dt className="text-xs text-slate-600">Ventas vinculadas sin IVA ni envío</dt><dd className="font-bold">{monto(totales.ventasVinculadas)} · {totales.ventasCantidad} ventas</dd></div>
            <div>
              <dt className="text-xs text-slate-600">Ingreso estimado del ingrediente</dt>
              <dd className="font-bold">{totales.ventasSinEstimacion ? '—' : monto(totales.ingresoEstimado)}</dd>
              <dd className="text-xs text-slate-600">Costo del ingrediente en esas ventas {monto(totales.costoVendido)}</dd>
            </div>
            <div><dt className="text-xs text-slate-600">Resultado estimado después de merma</dt><dd className="font-bold">{monto(totales.resultadoEstimado)}</dd></div>
          </dl>
          <p className="text-xs text-slate-600">Las ventas vinculadas incluyen el total de los pedidos donde se usó el ingrediente, por fecha de consumo. El ingreso estimado reparte ese total según la participación del ingrediente en el costo de las recetas.</p>
          {(totales.ventasPendientes > 0 || totales.ventasSinEstimacion > 0) && (
            <p className="text-xs font-semibold text-amber-800">Resultado pendiente · {totales.ventasPendientes} pedidos sin cobrar y {totales.ventasSinEstimacion} ventas con costo incompleto.</p>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar detalle diario">
            {opciones.map(({ id, label }) => <button key={id} type="button" className={boton} aria-pressed={vista === id} onClick={() => setVista(id)}>{label}</button>)}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full whitespace-nowrap text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:p-3">
              <thead className="bg-slate-100">
                <tr>
                  <th scope="col">Fecha</th>
                  {mostrarExistencias && <><th scope="col">Existencia al cierre</th><th scope="col">Ajustes netos</th><th scope="col">Reintegrado</th></>}
                  {mostrarCompras && <th scope="col">Compras y costo</th>}
                  {mostrarConsumo && <><th scope="col">Consumo y costo</th><th scope="col">Ventas vinculadas</th><th scope="col">Resultado estimado</th></>}
                  {mostrarMermas && <th scope="col">Merma y costo</th>}
                </tr>
              </thead>
              <tbody>
                {dias.items.map((dia) => (
                  <tr key={dia.fecha} className="border-t border-slate-100">
                    <td>{dia.fecha}</td>
                    {mostrarExistencias && <><td>{cantidad(dia.stockCierreOz)}</td><td>{cantidad(dia.ajustesOz)}</td><td>{cantidad(dia.reintegrosOz)}</td></>}
                    {mostrarCompras && <td>{cantidad(dia.comprasOz)} · {monto(dia.costoCompras)}</td>}
                    {mostrarConsumo && <><td>{cantidad(dia.consumoOz)} · {monto(dia.costoConsumo)}</td><td>{monto(dia.ventasVinculadas)} · {dia.ventasCantidad}</td><td>{monto(dia.resultadoEstimado)}</td></>}
                    {mostrarMermas && <td>{cantidad(dia.mermaOz)} · {monto(dia.costoMerma)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {dias.meta.totalPages > 1 && <Pagination meta={dias.meta} onPageChange={dias.onPageChange} />}
        </>
      )}
    </section>
  );
}
