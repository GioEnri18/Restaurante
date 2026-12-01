import { useEffect, useState } from 'react';
import type { EstadoPedidoDomicilio, PaginationMeta, PedidoDomicilioModel } from '../../../models';
import { domiciliosService } from '../../../services/domicilios.service';
import { isAbortError } from '../../../services/httpClient';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import { Alert } from '../common/Alert';
import { Badge } from '../common/Badge';
import { Field } from '../common/Field';
import { Pagination } from '../common/Pagination';

type PedidoFila = Pick<PedidoDomicilioModel, 'id' | 'numeroPedido' | 'zonaNombre' | 'estado' | 'total' | 'createdAt'> &
  Partial<Pick<PedidoDomicilioModel, 'repartidor' | 'pendienteLiquidar' | 'confirmadoRepartidorEn' | 'liquidadoEn'>>;

const etiquetas: Record<EstadoPedidoDomicilio, string> = {
  NUEVO: 'Recibido',
  EN_PREPARACION: 'En cocina',
  LISTO: 'Listo',
  EN_RUTA: 'En ruta',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  FALLIDO: 'Fallido',
};

const paginaInicial: PaginationMeta = { page: 1, limit: 15, total: 0, totalPages: 1 };
const boton = 'min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold aria-pressed:border-brand-700 aria-pressed:bg-brand-50 aria-pressed:text-brand-800';

export function MotoristasPanel() {
  const [vista, setVista] = useState<'sin-tomar' | 'tomados'>('sin-tomar');
  const [repartidorId, setRepartidorId] = useState<number | ''>('');
  const [paginaRepartidores, setPaginaRepartidores] = useState(1);
  const [repartidores, setRepartidores] = useState<Awaited<ReturnType<typeof domiciliosService.listarRepartidores>>>();
  const [errorRepartidores, setErrorRepartidores] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const [actualizacion, setActualizacion] = useState(0);
  const [pedidos, setPedidos] = useState<{ items: PedidoFila[]; meta: PaginationMeta }>({ items: [], meta: paginaInicial });
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (vista !== 'tomados') return;
    const controller = new AbortController();
    setErrorRepartidores(null);
    void domiciliosService.listarRepartidores(paginaRepartidores, controller.signal)
      .then(setRepartidores)
      .catch((e: unknown) => {
        if (!isAbortError(e)) setErrorRepartidores('No se pudo cargar la lista de repartidores.');
      });
    return () => controller.abort();
  }, [vista, paginaRepartidores, actualizacion]);

  useEffect(() => {
    const controller = new AbortController();
    setCargando(true);
    setError(null);
    const consulta = vista === 'sin-tomar'
      ? domiciliosService.listarDisponibles(pagina, controller.signal, 15)
      : domiciliosService.listarPedidos({ page: pagina, limit: 15, tipoEntrega: 'DELIVERY', tomados: true, repartidorId }, controller.signal);
    void consulta.then(setPedidos).catch((e: unknown) => {
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : 'No se pudieron cargar los pedidos.');
    }).finally(() => {
      if (!controller.signal.aborted) setCargando(false);
    });
    return () => controller.abort();
  }, [vista, pagina, repartidorId, actualizacion]);

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-slate-900">Motoristas</h2>
        <button type="button" className={boton} onClick={() => {
          setPagina(1);
          setActualizacion((valor) => valor + 1);
        }}>Actualizar</button>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar pedidos por toma">
        {(['sin-tomar', 'tomados'] as const).map((opcion) => (
          <button
            key={opcion}
            type="button"
            className={boton}
            aria-pressed={vista === opcion}
            onClick={() => { setVista(opcion); setPagina(1); }}
          >
            {opcion === 'sin-tomar' ? 'Sin tomar' : 'Tomados'}
          </button>
        ))}
      </div>
      {vista === 'tomados' && (
        <div className="max-w-lg">
          {errorRepartidores && <Alert type="error" message={errorRepartidores} />}
          <Field label="Repartidor">
            <select
              value={repartidorId}
              onChange={(event) => {
                setRepartidorId(event.target.value ? Number(event.target.value) : '');
                setPagina(1);
              }}
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="">Todos los repartidores</option>
              {repartidores?.items.map((repartidor) => (
                <option key={repartidor.id} value={repartidor.id}>
                  {repartidor.nombreCompleto} ({repartidor.username}){repartidor.activo ? '' : ' · Inactivo'}
                </option>
              ))}
            </select>
          </Field>
          {repartidores && repartidores.meta.totalPages > 1 && (
            <Pagination meta={repartidores.meta} onPageChange={(nuevaPagina) => {
              setPaginaRepartidores(nuevaPagina);
              setRepartidorId('');
              setPagina(1);
            }} />
          )}
        </div>
      )}
      {cargando ? <p role="status" className="text-sm text-slate-600">Cargando pedidos…</p> : error ? (
        <Alert type="error" message={error} />
      ) : pedidos.items.length === 0 ? (
        <p className="text-sm text-slate-600">{vista === 'sin-tomar' ? 'No hay pedidos sin tomar.' : 'No hay pedidos tomados para este filtro.'}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th scope="col" className="p-3">Pedido</th>
                  {vista === 'tomados' && <th scope="col" className="p-3">Repartidor</th>}
                  <th scope="col" className="p-3">Estado</th>
                  <th scope="col" className="p-3">Zona</th>
                  <th scope="col" className="p-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {pedidos.items.map((pedido) => (
                  <tr key={pedido.id} className="border-b border-slate-100">
                    <td className="whitespace-nowrap p-3 font-semibold">
                      {pedido.numeroPedido}<span className="block text-xs font-normal text-slate-600">{formatDateTime(pedido.createdAt)}</span>
                    </td>
                    {vista === 'tomados' && <td className="p-3">{pedido.repartidor?.nombreCompleto ?? '—'}</td>}
                    <td className="whitespace-nowrap p-3">
                      <Badge variant={pedido.estado === 'ENTREGADO' ? 'success' : pedido.estado === 'LISTO' ? 'warning' : 'info'}>
                        {pedido.estado === 'LISTO' && vista === 'sin-tomar' ? 'Listo para tomar' : etiquetas[pedido.estado]}
                      </Badge>
                      {pedido.pendienteLiquidar && <span className="mt-1 block text-xs text-slate-600">
                        {pedido.confirmadoRepartidorEn ? 'Pendiente de Caja' : 'Pendiente del repartidor'}
                      </span>}
                      {pedido.liquidadoEn && <span className="mt-1 block text-xs text-slate-600">Liquidado</span>}
                    </td>
                    <td className="p-3">{pedido.zonaNombre}</td>
                    <td className="whitespace-nowrap p-3 text-right font-semibold">{formatCurrency(pedido.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination meta={pedidos.meta} onPageChange={setPagina} />
        </>
      )}
    </section>
  );
}
