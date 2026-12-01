import { useEffect, useState } from 'react';
import { Bike, CheckCircle2, Clock, MapPin, RefreshCw, Truck, User } from 'lucide-react';
import type { EstadoPedidoDomicilio, PaginationMeta, PedidoDomicilioModel } from '../../../models';
import { domiciliosService } from '../../../services/domicilios.service';
import { isAbortError } from '../../../services/httpClient';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import { Alert } from '../common/Alert';
import { Badge } from '../common/Badge';
import { EmptyState } from '../common/EmptyState';
import { Field } from '../common/Field';
import { Pagination } from '../common/Pagination';
import { TableSkeleton } from '../common/TableSkeleton';

type PedidoFila = Pick<PedidoDomicilioModel, 'id' | 'numeroPedido' | 'zonaNombre' | 'estado' | 'total' | 'createdAt'> &
  Partial<Pick<PedidoDomicilioModel, 'repartidor' | 'pendienteLiquidar' | 'confirmadoRepartidorEn' | 'liquidadoEn'>>;

const ETIQUETAS_ESTADO: Record<EstadoPedidoDomicilio, string> = {
  NUEVO: 'Recibido',
  EN_PREPARACION: 'En cocina',
  LISTO: 'Listo',
  EN_RUTA: 'En ruta',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  FALLIDO: 'Fallido',
};

const PAGINA_INICIAL: PaginationMeta = { page: 1, limit: 15, total: 0, totalPages: 1 };

function obtenerIniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return '?';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[1][0]}`.toUpperCase();
}

function EstadoCobroChip({ pedido }: { pedido: PedidoFila }) {
  if (pedido.liquidadoEn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Liquidado
      </span>
    );
  }
  if (pedido.pendienteLiquidar) {
    if (pedido.confirmadoRepartidorEn) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-bold text-violet-900">
          Listo para cobrar en caja
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
        Falta confirmar cobro
      </span>
    );
  }
  return null;
}

/**
 * Panel de supervisión de Motoristas para administradores y cajeros.
 * Separa de forma intuitiva los pedidos esperando motorista de los pedidos ya asignados.
 */
export function MotoristasPanel() {
  const [vista, setVista] = useState<'sin-tomar' | 'tomados'>('sin-tomar');
  const [repartidorId, setRepartidorId] = useState<number | ''>('');
  const [paginaRepartidores, setPaginaRepartidores] = useState(1);
  const [repartidores, setRepartidores] = useState<Awaited<ReturnType<typeof domiciliosService.listarRepartidores>>>();
  const [errorRepartidores, setErrorRepartidores] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const [actualizacion, setActualizacion] = useState(0);
  const [pedidos, setPedidos] = useState<{ items: PedidoFila[]; meta: PaginationMeta }>({
    items: [],
    meta: PAGINA_INICIAL,
  });
  const [totalSinTomar, setTotalSinTomar] = useState<number | null>(null);
  const [totalTomados, setTotalTomados] = useState<number | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (vista !== 'tomados') return;
    const controller = new AbortController();
    setErrorRepartidores(null);
    void domiciliosService
      .listarRepartidores(paginaRepartidores, controller.signal)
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
    const consulta =
      vista === 'sin-tomar'
        ? domiciliosService.listarDisponibles(pagina, controller.signal, 15)
        : domiciliosService.listarPedidos(
          { page: pagina, limit: 15, tipoEntrega: 'DELIVERY', tomados: true, repartidorId },
          controller.signal,
        );
    void consulta
      .then((res) => {
        setPedidos(res);
        if (vista === 'sin-tomar') {
          setTotalSinTomar(res.meta.total);
        } else if (!repartidorId) {
          setTotalTomados(res.meta.total);
        }
      })
      .catch((e: unknown) => {
        if (!isAbortError(e)) {
          setError(e instanceof Error ? e.message : 'No se pudieron cargar los pedidos.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCargando(false);
      });
    return () => controller.abort();
  }, [vista, pagina, repartidorId, actualizacion]);

  const listaRepartidores = repartidores?.items ?? [];
  const mostrarChipsRepartidor =
    vista === 'tomados' &&
    listaRepartidores.length > 0 &&
    listaRepartidores.length <= 6 &&
    (repartidores?.meta.totalPages ?? 1) === 1;

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      {/* Cabecera simple */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <Truck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Control de motoristas</h2>
            <p className="text-xs text-slate-500">
              {vista === 'sin-tomar'
                ? 'Pedidos listos esperando que un motorista los tome'
                : 'Entregas asignadas a motoristas y estado de liquidación'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setPagina(1);
            setActualizacion((valor) => valor + 1);
          }}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Actualizar
        </button>
      </div>

      {/* Selector claro de vista: Esperando motorista vs Con motorista */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div
          className="inline-flex rounded-xl bg-slate-100 p-1"
          role="group"
          aria-label="Filtrar pedidos por toma"
        >
          <button
            type="button"
            aria-pressed={vista === 'sin-tomar'}
            onClick={() => {
              setVista('sin-tomar');
              setPagina(1);
            }}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-extrabold text-slate-600 transition aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm"
          >
            <span>Sin tomar</span>
            {totalSinTomar !== null && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${totalSinTomar > 0 ? 'bg-amber-100 text-amber-900' : 'bg-slate-200 text-slate-600'
                  }`}
              >
                {totalSinTomar}
              </span>
            )}
          </button>
          <button
            type="button"
            aria-pressed={vista === 'tomados'}
            onClick={() => {
              setVista('tomados');
              setPagina(1);
            }}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg px-3.5 text-xs font-extrabold text-slate-600 transition aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm"
          >
            <span>Tomados</span>
            {totalTomados !== null && (
              <span className="rounded-full bg-blue-100 px-1.5 py-0.5 text-[10px] font-black text-blue-900">
                {totalTomados}
              </span>
            )}
          </button>
        </div>

        {/* Filtro rápido de motorista cuando está en "Tomados" */}
        {vista === 'tomados' && (
          <div className="w-full sm:w-auto">
            {errorRepartidores && <Alert type="error" message={errorRepartidores} />}
            {mostrarChipsRepartidor ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setRepartidorId('');
                    setPagina(1);
                  }}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-bold transition ${repartidorId === ''
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                >
                  Todos
                </button>
                {listaRepartidores.map((rep) => (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => {
                      setRepartidorId(rep.id);
                      setPagina(1);
                    }}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-xs font-bold transition ${repartidorId === rep.id
                        ? 'bg-brand-700 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                  >
                    <User className="h-3 w-3" aria-hidden="true" />
                    <span>{rep.nombreCompleto}</span>
                    {!rep.activo && <span className="opacity-70">(Inactivo)</span>}
                  </button>
                ))}
              </div>
            ) : (
              <div className="min-w-[230px]">
                <Field label="Filtrar por repartidor" srOnlyLabel>
                  <select
                    value={repartidorId}
                    onChange={(event) => {
                      setRepartidorId(event.target.value ? Number(event.target.value) : '');
                      setPagina(1);
                    }}
                    className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
                  >
                    <option value="">Todos los repartidores</option>
                    {listaRepartidores.map((repartidor) => (
                      <option key={repartidor.id} value={repartidor.id}>
                        {repartidor.nombreCompleto} ({repartidor.username})
                        {repartidor.activo ? '' : ' · Inactivo'}
                      </option>
                    ))}
                  </select>
                </Field>
                {repartidores && repartidores.meta.totalPages > 1 && (
                  <div className="mt-2">
                    <Pagination
                      meta={repartidores.meta}
                      onPageChange={(nuevaPagina) => {
                        setPaginaRepartidores(nuevaPagina);
                        setRepartidorId('');
                        setPagina(1);
                      }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Contenido */}
      {cargando ? (
        <TableSkeleton rows={4} cols={vista === 'tomados' ? 5 : 4} />
      ) : error ? (
        <Alert type="error" message={error} />
      ) : pedidos.items.length === 0 ? (
        <EmptyState
          icon={Bike}
          title={vista === 'sin-tomar' ? 'Sin pedidos esperando motorista' : 'Sin entregas para mostrar'}
          description={
            vista === 'sin-tomar'
              ? 'Cuando cocina marque un pedido a domicilio como Listo, aparecerá aquí hasta que un motorista lo tome.'
              : 'No hay entregas asignadas que coincidan con el filtro seleccionado.'
          }
        />
      ) : (
        <>
          {/* Vista tarjetas en móvil */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {pedidos.items.map((pedido) => (
              <article
                key={pedido.id}
                className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/50 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-black text-slate-900">{pedido.numeroPedido}</p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatDateTime(pedido.createdAt)}
                    </p>
                  </div>
                  <p className="text-base font-black text-brand-700">
                    {formatCurrency(pedido.total)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={
                      pedido.estado === 'ENTREGADO'
                        ? 'success'
                        : pedido.estado === 'LISTO'
                          ? 'warning'
                          : 'info'
                    }
                  >
                    {pedido.estado === 'LISTO' && vista === 'sin-tomar'
                      ? 'Listo para recoger'
                      : ETIQUETAS_ESTADO[pedido.estado]}
                  </Badge>
                  <EstadoCobroChip pedido={pedido} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {pedido.zonaNombre}
                  </span>
                  {vista === 'tomados' && pedido.repartidor && (
                    <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-100 text-[10px] font-black text-blue-800">
                        {obtenerIniciales(pedido.repartidor.nombreCompleto)}
                      </span>
                      {pedido.repartidor.nombreCompleto}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>

          {/* Vista tabla limpia en escritorio */}
          <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Pedido</th>
                  {vista === 'tomados' && <th scope="col" className="px-4 py-3">Motorista</th>}
                  <th scope="col" className="px-4 py-3">Zona</th>
                  <th scope="col" className="px-4 py-3">Estado</th>
                  <th scope="col" className="px-4 py-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pedidos.items.map((pedido) => (
                  <tr key={pedido.id} className="transition hover:bg-slate-50/80">
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="font-extrabold text-slate-900">{pedido.numeroPedido}</span>
                      <span className="block text-xs text-slate-500">
                        {formatDateTime(pedido.createdAt)}
                      </span>
                    </td>
                    {vista === 'tomados' && (
                      <td className="px-4 py-3">
                        {pedido.repartidor ? (
                          <div className="flex items-center gap-2">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-black text-blue-800">
                              {obtenerIniciales(pedido.repartidor.nombreCompleto)}
                            </span>
                            <span className="font-semibold text-slate-800">
                              {pedido.repartidor.nombreCompleto}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-slate-700">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {pedido.zonaNombre}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={
                            pedido.estado === 'ENTREGADO'
                              ? 'success'
                              : pedido.estado === 'LISTO'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {pedido.estado === 'LISTO' && vista === 'sin-tomar'
                            ? 'Listo para recoger'
                            : ETIQUETAS_ESTADO[pedido.estado]}
                        </Badge>
                        <EstadoCobroChip pedido={pedido} />
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-extrabold text-slate-900">
                      {formatCurrency(pedido.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pedidos.meta.totalPages > 1 && (
            <Pagination meta={pedidos.meta} onPageChange={setPagina} />
          )}
        </>
      )}
    </section>
  );
}
