import { Check } from 'lucide-react';
import { PedidoDomicilioModel } from '../../../models';

const ETAPAS = [
  { estado: 'NUEVO', nombre: 'Nuevo', punto: 'bg-sky-600 ring-sky-100', texto: 'text-sky-800' },
  { estado: 'EN_PREPARACION', nombre: 'Cocina', punto: 'bg-amber-600 ring-amber-100', texto: 'text-amber-800' },
  { estado: 'LISTO', nombre: 'Listo', punto: 'bg-teal-600 ring-teal-100', texto: 'text-teal-800' },
  { estado: 'EN_RUTA', nombre: 'En ruta', punto: 'bg-blue-600 ring-blue-100', texto: 'text-blue-800' },
  { estado: 'ENTREGADO', nombre: 'Entregado', punto: 'bg-emerald-600 ring-emerald-100', texto: 'text-emerald-800' },
  { estado: 'LIQUIDADO', nombre: 'Liquidado', punto: 'bg-violet-600 ring-violet-100', texto: 'text-violet-800' },
] as const;

/**
 * Línea de progreso limpia y compacta que muestra la etapa actual del pedido
 * sin saturar visualmente la tarjeta.
 */
export function ProgresoPedido({
  pedido,
  soloEntrega,
}: {
  pedido: PedidoDomicilioModel;
  soloEntrega: boolean;
}) {
  if (pedido.estado === 'CANCELADO' || pedido.estado === 'FALLIDO') {
    return null;
  }

  const estadoActual = pedido.liquidadoEn ? 'LIQUIDADO' : pedido.estado;
  const etapasVisibles = ETAPAS.filter((etapa) => {
    if (soloEntrega && (etapa.estado === 'NUEVO' || etapa.estado === 'EN_PREPARACION')) return false;
    if (etapa.estado === 'EN_RUTA' && pedido.tipoEntrega === 'LLEVAR') return false;
    if (etapa.estado === 'LIQUIDADO' && pedido.modalidadPago !== 'CONTRA_ENTREGA' && !pedido.liquidadoEn) {
      return false;
    }
    return true;
  });

  const indiceActual = etapasVisibles.findIndex((e) => e.estado === estadoActual);

  return (
    <ol aria-label="Progreso del pedido" className="flex items-start gap-1">
      {etapasVisibles.map((etapa, indice) => {
        const completado = indiceActual >= 0 && indice < indiceActual;
        const actual = indice === indiceActual;
        const esUltimo = indice === etapasVisibles.length - 1;

        return (
          <li
            key={etapa.estado}
            aria-current={actual ? 'step' : undefined}
            className="flex min-w-0 flex-1 flex-col items-center"
          >
            <div className="flex w-full items-center">
              <div
                className={`h-0.5 flex-1 rounded-full ${
                  indice === 0
                    ? 'bg-transparent'
                    : completado || actual
                      ? 'bg-emerald-500'
                      : 'bg-slate-200'
                }`}
              />
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black transition ${
                  completado
                    ? 'bg-emerald-500 text-white'
                    : actual
                      ? `${etapa.punto} text-white ring-4`
                      : 'border border-slate-300 bg-white text-slate-400'
                }`}
              >
                {completado ? (
                  <Check className="h-3 w-3" aria-label="Completado" />
                ) : (
                  indice + 1
                )}
              </span>
              <div
                className={`h-0.5 flex-1 rounded-full ${
                  esUltimo
                    ? 'bg-transparent'
                    : completado
                      ? 'bg-emerald-500'
                      : 'bg-slate-200'
                }`}
              />
            </div>
            <span
              className={`mt-1 truncate text-[10px] leading-tight ${
                actual
                  ? `font-extrabold ${etapa.texto}`
                  : completado
                    ? 'font-semibold text-slate-600'
                    : 'font-medium text-slate-400'
              }`}
            >
              {etapa.nombre}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
