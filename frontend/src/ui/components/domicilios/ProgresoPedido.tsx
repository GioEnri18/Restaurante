import { Check } from 'lucide-react';
import { PedidoDomicilioModel } from '../../../models';

const ETAPAS = [
  { estado: 'NUEVO', nombre: 'Nuevo', color: 'border-sky-300 bg-sky-50 text-sky-950', activo: 'bg-sky-700 text-white' },
  { estado: 'EN_PREPARACION', nombre: 'En cocina', color: 'border-amber-300 bg-amber-50 text-amber-950', activo: 'bg-amber-700 text-white' },
  { estado: 'LISTO', nombre: 'Listo', color: 'border-teal-300 bg-teal-50 text-teal-950', activo: 'bg-teal-700 text-white' },
  { estado: 'EN_RUTA', nombre: 'En ruta', color: 'border-blue-300 bg-blue-50 text-blue-950', activo: 'bg-blue-700 text-white' },
  { estado: 'ENTREGADO', nombre: 'Entregado', color: 'border-emerald-300 bg-emerald-50 text-emerald-950', activo: 'bg-emerald-700 text-white' },
  { estado: 'LIQUIDADO', nombre: 'Liquidado', color: 'border-violet-300 bg-violet-50 text-violet-950', activo: 'bg-violet-700 text-white' },
] as const;

export function ProgresoPedido({ pedido, soloEntrega, esMotorista }: {
  pedido: PedidoDomicilioModel; soloEntrega: boolean; esMotorista: boolean;
}) {
  const estado = pedido.liquidadoEn ? 'LIQUIDADO'
    : esMotorista && (pedido.estado === 'NUEVO' || pedido.estado === 'EN_PREPARACION') ? 'LISTO' : pedido.estado;
  const actual = ETAPAS.findIndex((etapa) => etapa.estado === estado);
  return (
    <ol aria-label="Progreso del pedido" className="flex flex-wrap gap-1.5">
      {ETAPAS.map((etapa, indice) => {
        if (esMotorista && (etapa.estado === 'NUEVO' || etapa.estado === 'EN_PREPARACION')) return null;
        if (soloEntrega && !esMotorista && etapa.estado !== 'EN_RUTA' && etapa.estado !== 'ENTREGADO') return null;
        if (etapa.estado === 'EN_RUTA' && pedido.tipoEntrega === 'LLEVAR') return null;
        if (etapa.estado === 'LIQUIDADO' && pedido.modalidadPago !== 'CONTRA_ENTREGA' && !pedido.liquidadoEn) return null;
        return (
          <li key={etapa.estado} aria-current={indice === actual ? 'step' : undefined}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-bold ${indice === actual ? `border-transparent ring-2 ring-slate-800 ring-offset-1 ${etapa.activo}` : etapa.color}`}>
            {indice < actual && <Check className="h-3 w-3" aria-label="Completado" />}
            {esMotorista && etapa.estado === 'LISTO' ? 'Recibido'
              : esMotorista && etapa.estado === 'EN_RUTA' ? 'En camino' : etapa.nombre}
          </li>
        );
      })}
    </ol>
  );
}
