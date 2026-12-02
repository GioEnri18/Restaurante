import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { isAbortError } from '../../../services/httpClient';
import { inventarioService } from '../../../services/inventario.service';
import { Alert } from '../common/Alert';
import { Pagination } from '../common/Pagination';

const peso = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 4 });
const piezas = new Intl.NumberFormat('es-GT', { maximumFractionDigits: 2 });

export function BalanceProductosPanel() {
  const [busqueda, setBusqueda] = useState('');
  const filtro = useDebouncedValue(busqueda.trim(), 300);
  const [pagina, setPagina] = useState(1);
  const [conteos, setConteos] = useState<Record<number, string>>({});
  const [resultado, setResultado] = useState<Awaited<ReturnType<typeof inventarioService.listarExistencias>>>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setResultado(undefined);
    setError(null);
    void inventarioService.listarExistencias(pagina, filtro, false, ctl.signal)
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
      <p className="text-sm text-slate-600">
        La existencia ya incluye compras, ventas, mermas y ajustes. La diferencia es el conteo físico menos ese saldo.
        Los conteos se conservan mientras estés en esta vista.
      </p>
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
                {resultado.items.map((producto) => {
                  const ozPorPieza = producto.ozPorUnidad ?? 0;
                  const porPiezas = ozPorPieza > 0;
                  const unidad = porPiezas ? 'piezas' : 'oz';
                  const formato = porPiezas ? piezas : peso;
                  const decimales = porPiezas ? 2 : 4;
                  const saldo = Number((porPiezas ? producto.stockActualOz / ozPorPieza : producto.stockActualOz).toFixed(decimales));
                  const conteo = conteos[producto.id] ?? '';
                  const numero = conteo.replace(',', '.');
                  const valido = /^\d+(?:\.\d{0,4})?$/.test(numero) && Number.isFinite(Number(numero));
                  const diferencia = valido ? Number((Number(numero) - saldo).toFixed(decimales)) : null;

                  return (
                    <tr key={producto.id} className="border-t border-slate-100">
                      <th scope="row" className="font-bold text-slate-900">{producto.nombre}
                        <span className="block text-xs font-normal text-slate-500">{producto.codigo}</span>
                      </th>
                      <td className="whitespace-nowrap font-semibold">{formato.format(saldo)} {unidad}{porPiezas ? ' aprox.' : ''}</td>
                      <td>
                        <input type="text" inputMode="decimal" maxLength={14} value={conteo}
                          aria-label={`Conteo físico de ${producto.nombre} en ${unidad}`}
                          aria-invalid={Boolean(conteo && !valido)}
                          placeholder={unidad}
                          className="min-h-10 w-24 rounded-lg border border-slate-300 px-2 text-sm aria-invalid:border-rose-600"
                          onChange={(event) => {
                            const valor = event.target.value;
                            setConteos((prev) => ({ ...prev, [producto.id]: valor }));
                          }} />
                      </td>
                      <td className="whitespace-nowrap font-semibold">
                        {diferencia === null ? '—' : `${diferencia > 0 ? '+' : ''}${formato.format(diferencia || 0)} ${unidad}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination meta={resultado.meta} onPageChange={setPagina} />
        </>
      )}
    </section>
  );
}
