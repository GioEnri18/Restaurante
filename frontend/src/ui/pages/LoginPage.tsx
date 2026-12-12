import React, { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ChefHat, Lock, User, LogIn, Eye, EyeOff } from 'lucide-react';
import { CREDENCIALES_DEMO } from '../../config/demoCredentials';
import { env } from '../../config/env';
import { useAuthStore } from '../../store/auth.store';
import { Alert } from '../components/common/Alert';
import { Field } from '../components/common/Field';

// Evaluación estática para que Vite elimine por tree-shaking las credenciales demo en producción
const MOSTRAR_LOGIN_DEMO =
  import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO_LOGIN === 'true';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { usuario, login, loading } = useAuthStore();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (usuario) {
    return <Navigate to={usuario.rol.vistaInicial || '/ventas'} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) {
      setError('Ingresa tu usuario y contraseña');
      return;
    }

    try {
      const loggedUser = await login(identifier.trim(), password);
      navigate(loggedUser.rol.vistaInicial || '/ventas', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión');
    }
  };

  const fillDemo = (user: string, pass: string) => {
    setIdentifier(user);
    setPassword(pass);
    setError(null);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-teal-950 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-700 text-white shadow-lg shadow-brand-900/30">
            <ChefHat className="h-9 w-9" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">{env.APP_NAME}</h1>
          <p className="mt-1 text-sm text-slate-500">
            Sistema de Punto de Venta · Guatemala ({env.CURRENCY_CODE})
          </p>
        </div>

        {error && <Alert type="error" message={error} className="mb-5" />}
        {state?.turnoVencidoCerrado && (
          <Alert type="success" message="El turno anterior quedó cerrado. Inicia sesión para continuar." className="mb-5" />
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Field
            label="Usuario o correo electrónico"
            required
            labelClassName="mb-1.5 block text-sm font-semibold text-slate-700"
          >
            {(controlProps) => (
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  {...controlProps}
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Ej. admin o cajero"
                  autoComplete="username"
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 pl-11 pr-4 text-base outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
                />
              </div>
            )}
          </Field>

          <Field
            label="Contraseña"
            required
            labelClassName="mb-1.5 block text-sm font-semibold text-slate-700"
          >
            {(controlProps) => (
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  {...controlProps}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Escribe tu contraseña"
                  autoComplete="current-password"
                  className="min-h-[48px] w-full rounded-xl border border-slate-300 pl-11 pr-12 text-base outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-5 w-5" aria-hidden="true" />
                  )}
                </button>
              </div>
            )}
          </Field>

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 py-3 text-base font-bold text-white shadow-lg shadow-brand-900/25 transition hover:bg-brand-800 disabled:opacity-60"
          >
            <LogIn className="h-5 w-5" aria-hidden="true" />
            {loading ? 'Ingresando...' : 'Entrar al sistema'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-slate-500">
          ¿No tienes usuario o olvidaste tu clave? Solicítala al Administrador de tu sucursal.
        </p>

        {/* Accesos rápidos de prueba únicamente en desarrollo local o con VITE_SHOW_DEMO_LOGIN=true */}
        {MOSTRAR_LOGIN_DEMO && (
          <div className="mt-5 border-t border-slate-200 pt-4">
            <p className="mb-2.5 text-center text-xs font-semibold uppercase tracking-wider text-slate-600">
              Pruebas locales (desarrollo)
            </p>
            <div className="grid grid-cols-3 gap-2">
              {CREDENCIALES_DEMO.map((demo) => (
                <button
                  key={demo.usuario}
                  type="button"
                  onClick={() => fillDemo(demo.usuario, demo.clave)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-xs font-semibold text-slate-700 hover:border-brand-300 hover:bg-brand-50"
                >
                  {demo.etiqueta}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
