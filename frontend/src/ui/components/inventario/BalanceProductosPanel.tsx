import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { env } from '../../../config/env';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { isAbortError } from '../../../services/httpClient';
import { inventarioService } from '../../../services/inventario.service';
import { Alert } from '../common/Alert';
import { Pagination } from '../common/Pagination';

const peso = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 4 });
const piezas = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 2 });

function CantidadInventario({ oz, ozPorUnidad, unidad = 'oz', minimo }: { oz: number; ozPorUnidad: number | null; unidad?: string; minimo?: number }) {
  const estado = minimo === undefined ? null : oz < 0 ? 'Saldo negativo' : oz === 0 ? 'Sin existencia' : oz <= minimo ? 'Stock bajo' : null;
  return (
    <td className={`whitespace-nowrap ${estado ? oz <= 0 ? 'text-rose-700' : 'text-amber-700' : ''}`}>
      <strong>{peso.format(oz)} {unidad}</strong>
      <div className="text-xs text-slate-600">
        {unidad === 'ml' ? `${peso.format(oz / 1000)} l` : `${peso.format(oz / env.OZ_PER_LB)} lb`}
        {ozPorUnidad && ozPorUnidad > 0 ? ` · ${piezas.format(oz / ozPorUnidad)} piezas aprox.` : ''}
      </div>
      {estado && <div className="text-xs font-semibold">{estado}</div>}
    </td>
  );
}

export function BalanceProductosPanel() {
  const [busqueda, setBusqueda] = useState('');
  const filtro = useDebouncedValue(busqueda.trim(), 300);
  const [pagina, setPagina] = useState(1);
  const [resultado, setResultado] = useState<Awaited<ReturnType<typeof inventarioService.balanceExistencias>>>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setResultado(undefined);
    setError(null);
    void inventarioService.balanceExistencias(pagina, filtro, ctl.signal)
      .then((datos) => {
        if (!ctl.signal.aborted) setResultado(datos);
      })
      .catch((err: unknown) => {
        if (!ctl.signal.aborted && !isAbortError(err)) {
          setError(err instanceof Error ? err.message : 'No se pudo cargar el balance.');
        }
      });
    return () => ctl.abort();
  }, [pagina, filtro]);

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-extrabold text-slate-900">Balance por producto</h2>
      <p className="text-sm text-slate-600">Producto físico muestra la cantidad antes de salidas. Diferencia suma las salidas menos los reintegros. Registra el conteo real en Existencias.</p>
      <label className="relative block max-w-lg">
        <span className="sr-only">Buscar producto</span>
        <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-slate-500" />
        <input type="search" maxLength={80} value={busqueda} placeholder="Buscar producto"
          className="min-h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm"
          onChange={(event) => { setBusqueda(event.target.value); setPagina(1); }} />
      </label>
      {error ? <Alert type="error" message={error} /> : !resultado ? (
        <p role="status" className="text-sm text-slate-600">Cargando balance…</p>
      ) : resultado.items.length === 0 ? (
        <p className="text-sm text-slate-600">No se encontraron productos.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm [&_td]:px-3 [&_td]:py-3 [&_th]:p-3">
              <thead className="bg-slate-100"><tr>
                {['Producto', 'Existencia', 'Producto físico', 'Diferencia'].map((texto) =>
                  <th key={texto} scope="col">{texto}</th>)}
              </tr></thead>
              <tbody>
                {resultado.items.map((producto) => (
                    <tr key={producto.id} className="border-t border-slate-100">
                      <th scope="row" className="font-bold text-slate-900">{producto.nombre}
                        <span className="block text-xs font-normal text-slate-500">{producto.codigo}</span>
                      </th>
                      <CantidadInventario oz={producto.stockActualOz} ozPorUnidad={producto.ozPorUnidad} unidad={producto.unidadBase} minimo={producto.stockMinimoOz ?? 0} />
                      <CantidadInventario oz={producto.cantidadRegistradaOz} ozPorUnidad={producto.ozPorUnidad} unidad={producto.unidadBase} />
                      <CantidadInventario oz={producto.descontadoOz} ozPorUnidad={producto.ozPorUnidad} unidad={producto.unidadBase} />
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
