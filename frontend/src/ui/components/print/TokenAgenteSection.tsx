import React, { useId, useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldX,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { EstadoConexionAgente } from '../../../services/printAgent.service';
import { Alert } from '../common/Alert';

interface TokenAgenteSectionProps {
  estadoConexion: EstadoConexionAgente;
  cargandoAgente: boolean;
  token: string;
  onChangeToken: (nextToken: string) => void;
  onProbarConexion: () => void;
}

const BADGE_POR_ESTADO: Record<
  EstadoConexionAgente,
  { clase: string; texto: string; icono: 'ok' | 'off' | 'token' | 'origin' }
> = {
  conectado: {
    clase: 'bg-emerald-100 text-emerald-800',
    texto: 'Conectado (agente autenticado)',
    icono: 'ok',
  },
  token_invalido: {
    clase: 'bg-amber-100 text-amber-900',
    texto: 'Token inválido o faltante',
    icono: 'token',
  },
  origen_no_permitido: {
    clase: 'bg-rose-100 text-rose-900',
    texto: 'Origen no permitido por el agente',
    icono: 'origin',
  },
  apagado: {
    clase: 'bg-slate-200 text-slate-800',
    texto: 'Agente apagado (no responde)',
    icono: 'off',
  },
};

function renderIconoEstado(tipo: 'ok' | 'off' | 'token' | 'origin') {
  if (tipo === 'ok') return <Wifi className="h-3.5 w-3.5" aria-hidden="true" />;
  if (tipo === 'token') return <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />;
  if (tipo === 'origin') return <ShieldX className="h-3.5 w-3.5" aria-hidden="true" />;
  return <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />;
}

export const TokenAgenteSection: React.FC<TokenAgenteSectionProps> = ({
  estadoConexion,
  cargandoAgente,
  token,
  onChangeToken,
  onProbarConexion,
}) => {
  const tokenInputId = useId();
  const [mostrarToken, setMostrarToken] = useState(false);
  const badge = BADGE_POR_ESTADO[estadoConexion];
  const sinToken = token.trim().length === 0;

  return (
    <div className="mb-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          role="status"
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${badge.clase}`}
        >
          {renderIconoEstado(badge.icono)}
          {badge.texto}
        </span>

        <button
          type="button"
          disabled={cargandoAgente}
          onClick={onProbarConexion}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${cargandoAgente ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {cargandoAgente ? 'Probando...' : 'Probar conexión'}
        </button>
      </div>

      {/* Campo de emparejamiento de token (almacenado localmente en este navegador) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <label
          htmlFor={tokenInputId}
          className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-slate-900"
        >
          <KeyRound className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          Token del agente
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id={tokenInputId}
            type={mostrarToken ? 'text' : 'password'}
            value={token}
            onChange={(e) => onChangeToken(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Pega aquí el token generado por print-agent"
            className="min-h-[38px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900"
          />
          <button
            type="button"
            onClick={() => setMostrarToken((prev) => !prev)}
            aria-label={mostrarToken ? 'Ocultar token del agente' : 'Mostrar token del agente'}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            {mostrarToken ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {mostrarToken ? 'Ocultar' : 'Mostrar'}
          </button>
          <button
            type="button"
            disabled={sinToken}
            onClick={() => {
              onChangeToken('');
              setMostrarToken(false);
            }}
            aria-label="Borrar token del agente"
            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Borrar
          </button>
        </div>
        {sinToken && (
          <p className="mt-1.5 text-[11px] text-slate-600">
            Para obtenerlo, abre una terminal en <code className="font-mono">print-agent</code>,
            ejecuta <code className="font-mono font-bold">npm run token</code> y pégalo aquí una
            sola vez. Luego pulsa <strong>Probar conexión</strong>.
          </p>
        )}
      </div>

      {estadoConexion === 'apagado' && (
        <Alert
          type="warning"
          message="El agente no responde. Puedes seguir imprimiendo desde la ventana del navegador o iniciar print-agent/iniciar-impresoras.bat en esta PC y pulsar «Probar conexión»."
        />
      )}
      {estadoConexion === 'origen_no_permitido' && (
        <Alert
          type="error"
          message="Origen no permitido por el agente. Agrega la URL de este POS en PRINT_AGENT_ALLOWED_ORIGINS (o PRINT_AGENT_ALLOW_DEV_ORIGINS=true solo en desarrollo) y reinicia print-agent."
        />
      )}
      {estadoConexion === 'token_invalido' && (
        <Alert
          type="warning"
          message="Token del agente incorrecto o no configurado. Ejecuta «npm run token» en print-agent, pégalo arriba y pulsa «Probar conexión»."
        />
      )}
    </div>
  );
};
