import React from 'react';
import { Link, matchPath, useLocation } from 'react-router-dom';
import {
  UtensilsCrossed,
  FileText,
  Package,
  Trash2,
  Wallet,
  Calculator,
  BarChart3,
  ShieldCheck,
  Users,
  CalendarClock,
  LogOut,
  PanelLeftClose,
  X,
  ChefHat,
  Bike,
  CircleCheck,
} from 'lucide-react';
import { env, ROLES_ECONOMIA } from '../../../config/env';
import { useAuthStore } from '../../../store/auth.store';

interface NavItem {
  to: string;
  label: string;
  hint: string;
  permiso?: string | readonly string[];
  permisoAlguno?: readonly string[];
  habilitado?: boolean;
  rolesPermitidos?: readonly string[];
  soloPersonal?: boolean;
  vistaRepartidor?: 'pendientes' | 'entregados';
  adminOnly?: boolean;
  Icon: React.ElementType;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Atención y Ventas',
    items: [
      { to: '/ventas', label: 'Menú / Ventas', hint: 'Tomar pedidos y cobrar', permiso: 'ventas:ver', Icon: UtensilsCrossed },
      {
        to: '/domicilios',
        label: 'Pedidos en línea',
        hint: 'Entregas, rutas y liquidación',
        permisoAlguno: ['domicilios:ver', 'domicilios:ver_propios'],
        habilitado: env.ENABLE_DELIVERY,
        soloPersonal: true,
        Icon: Bike,
      },
      {
        to: '/domicilios',
        label: 'Pedidos pendientes',
        hint: 'Disponibles y en curso',
        permiso: 'domicilios:ver_propios',
        habilitado: env.ENABLE_DELIVERY,
        vistaRepartidor: 'pendientes',
        Icon: Bike,
      },
      {
        to: '/domicilios?vista=entregados',
        label: 'Pedidos entregados',
        hint: 'Confirmar cobros y ver historial',
        permiso: 'domicilios:ver_propios',
        habilitado: env.ENABLE_DELIVERY,
        vistaRepartidor: 'entregados',
        Icon: CircleCheck,
      },
      { to: '/caja', label: 'Caja', hint: 'Abrir turno y cuadrar', permiso: 'caja:ver', Icon: Wallet },
      { to: '/facturas', label: 'Facturas', hint: 'Buscar, reimprimir y anular', permiso: 'facturas:ver', Icon: FileText },
    ],
  },
  {
    title: 'Cocina e Inventario',
    items: [
      { to: '/inventario', label: 'Inventario', hint: 'Compras, existencias y recetas', permiso: 'inventario:ver', Icon: Package },
      { to: '/inventario/ingresar', label: 'Ingresar inventario', hint: 'Registrar y ver tus entradas de hoy', permiso: 'inventario:comprar', rolesPermitidos: ['CAJERO'], Icon: Package },
      { to: '/mermas', label: 'Mermas y pérdidas', hint: 'Registrar desperdicios', permiso: 'mermas:ver', Icon: Trash2 },
    ],
  },
  {
    title: 'Administración',
    items: [
      {
        to: '/menus-especiales',
        label: 'Menús Especiales',
        hint: 'Promociones por fecha',
        permiso: 'ventas:gestionar_menu',
        adminOnly: true,
        Icon: CalendarClock,
      },
      { to: '/reportes', label: 'Reportes', hint: 'Ventas, ganancias y PDF', permiso: 'reportes:ver', Icon: BarChart3 },
      { to: '/economia', label: 'Economía', hint: 'Gastos, nómina y resultado mensual', permiso: 'reportes:balance', rolesPermitidos: ROLES_ECONOMIA, Icon: Calculator },
      { to: '/auditoria', label: 'Auditoría de sistema', hint: 'Historial de cambios', permiso: ['auditoria:ver', 'auditoria:sistema'], Icon: ShieldCheck },
      { to: '/accesos', label: 'Personal y accesos', hint: 'Dar de alta y asignar permisos', permiso: 'accesos:ver', adminOnly: true, Icon: Users },
    ],
  },
];

interface SidebarProps {
  openMobile: boolean;
  onCloseMobile: () => void;
  collapsedDesktop: boolean;
  onToggleCollapseDesktop: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  openMobile,
  onCloseMobile,
  collapsedDesktop,
  onToggleCollapseDesktop,
}) => {
  const { usuario, can, isAdmin, logout } = useAuthStore();
  const { pathname, search } = useLocation();
  const esRepartidor = usuario?.rol.codigo === 'REPARTIDOR';
  const vistaActual = new URLSearchParams(search).get('vista') === 'entregados' ? 'entregados' : 'pendientes';

  // Filtra estrictamente cada grupo y vista según el rol y permisos efectivos
  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.habilitado === false) return false;
      if ((item.soloPersonal && esRepartidor) || (item.vistaRepartidor && !esRepartidor)) return false;
      if (item.adminOnly && !isAdmin()) return false;
      if (item.rolesPermitidos && (!usuario || !item.rolesPermitidos.includes(usuario.rol.codigo))) return false;
      if (item.permisoAlguno) return item.permisoAlguno.some(can);
      if (!item.permiso) return true;
      return typeof item.permiso === 'string' ? can(item.permiso) : item.permiso.every(can);
    }),
  })).filter((group) => group.items.length > 0);

  const handleLogout = async () => {
    await logout();
  };

  const sidebarContent = (
    <div className="flex h-full w-64 flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Encabezado marca (siempre fijo arriba) */}
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-900/40">
            <ChefHat className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-extrabold leading-tight text-white">
              {env.APP_NAME}
            </h1>
            <p className="mt-0.5 truncate text-xs font-medium text-slate-300">
              {usuario?.sucursal.codigo ?? 'POS GT'} · Sistema POS
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleCollapseDesktop}
          className="hidden rounded-xl p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white lg:inline-flex"
          aria-label="Colapsar menú lateral"
          title="Ocultar menú lateral"
        >
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-xl p-1.5 text-slate-300 hover:bg-slate-800 lg:hidden"
          aria-label="Cerrar menú"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Navegación agrupada por contexto operativo */}
      <nav aria-label="Navegación principal" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            <p className="mb-1.5 px-3 text-xs font-bold uppercase tracking-wider text-slate-400">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {group.items.map(({ to, label, hint, Icon, vistaRepartidor }) => {
                const isActive = Boolean(matchPath({ path: to.split('?')[0], end: false }, pathname))
                  && (!vistaRepartidor || vistaRepartidor === vistaActual);
                return (
                  <Link
                    key={to}
                    to={to}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={onCloseMobile}
                    className={`group flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-1.5 text-sm font-semibold transition ${
                      isActive
                        ? 'bg-gradient-to-r from-brand-700 to-brand-800 text-white shadow-md shadow-brand-950/50'
                        : 'text-slate-200 hover:bg-slate-900 hover:text-white'
                    }`}
                  >
                      <Icon className="h-5 w-5 shrink-0 opacity-90" aria-hidden="true" />
                      <div className="min-w-0">
                        <span className="block truncate leading-tight">{label}</span>
                        <span
                          className={`block truncate text-xs font-normal ${
                            isActive ? 'text-white/90' : 'text-slate-400 group-hover:text-slate-200'
                          }`}
                        >
                          {hint}
                        </span>
                      </div>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Pie de sesión (siempre fijo abajo en pantalla) */}
      <div className="shrink-0 border-t border-slate-800/80 bg-slate-950 p-3.5">
        <div className="mb-3 flex items-center gap-3 rounded-xl bg-slate-900 px-3 py-2.5 ring-1 ring-slate-800">
          <div
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600/20 text-sm font-extrabold text-brand-400"
          >
            {(usuario?.nombreCompleto ?? 'U').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">{usuario?.nombreCompleto}</p>
            <p className="text-xs font-medium text-brand-300">{usuario?.rol.nombre}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-300 transition hover:border-red-600 hover:bg-red-600 hover:text-white"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
          Cerrar sesión
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Sidebar escritorio colapsable con transición suave para expandir la vista principal */}
      <aside
        aria-hidden={collapsedDesktop}
        className={`sticky top-0 hidden h-screen shrink-0 overflow-hidden transition-[width] duration-200 ease-in-out supports-[height:100dvh]:h-dvh lg:block ${
          collapsedDesktop ? 'w-0' : 'w-64'
        }`}
      >
        {!collapsedDesktop && sidebarContent}
      </aside>

      {/* Drawer móvil */}
      {openMobile && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={onCloseMobile} />
          <aside className="relative z-50 h-screen w-64 max-w-[85vw] supports-[height:100dvh]:h-dvh">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};
