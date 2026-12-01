import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { env } from '../config/env';
import { CartItemModel, PlatilloModel, TipoPapas, TipoServicio } from '../models';
import { calcularIvaIncluido } from '../utils/formatters';
import {
  calcularPrecioUnitarioPersonalizado,
  construirLineKey,
  obtenerPrecioUnitarioItem,
} from '../utils/personalizacionPlatillo';

/**
 * Representación mínima que se persiste en sessionStorage.
 * No guarda nombre ni precio para evitar mostrar tarifas obsoletas si cambia un menú especial.
 */
export interface PersistedCartItem {
  platilloId: number;
  cantidad: number;
  notas: string;
  tipoPapas?: TipoPapas | null;
  esBebidaCombo?: boolean;
}

export interface AddPersonalizadoOptions {
  cantidad?: number;
  tipoPapas?: TipoPapas | null;
  esBebidaCombo?: boolean;
  notas?: string;
}

export interface CartItemEliminado {
  platilloId: number;
  nombre: string | null;
  motivo: 'ELIMINADO' | 'NO_DISPONIBLE';
}

interface CartState {
  /** Ítems crudos persistidos (solo id, cantidad, notas y personalización mínima) */
  rawItems: PersistedCartItem[];
  /** Índice en memoria del menú cargado (no persistido) */
  catalogoMap: Record<number, PlatilloModel>;
  /** Ítems hidratados con nombre, precio vigente y receta del menú cargado (no persistido) */
  items: CartItemModel[];
  tipoServicio: TipoServicio;
  mesaId: number | null;
  nombreTurno: string;
  addItem: (platillo: PlatilloModel) => void;
  addItemPersonalizado: (platillo: PlatilloModel, opciones?: AddPersonalizadoOptions) => void;
  /**
   * Sincroniza el carrito persistido con el menú recién cargado:
   * - Hidrata nombre, precio vigente y receta desde el servidor.
   * - Elimina platillos que ya no existan o ya no estén disponibles y devuelve el detalle para avisar al usuario.
   */
  sincronizarConMenu: (platillos: PlatilloModel[]) => CartItemEliminado[];
  /** Alias retrocompatible para actualizar precios y disponibilidad desde el menú */
  actualizarPrecios: (platillos: PlatilloModel[]) => void;
  updateQty: (keyOrPlatilloId: string | number, delta: number) => void;
  updateNotes: (keyOrPlatilloId: string | number, notas: string) => void;
  removeItem: (keyOrPlatilloId: string | number) => void;
  setTipoServicio: (tipo: TipoServicio) => void;
  setMesaId: (mesaId: number | null) => void;
  setNombreTurno: (nombreTurno: string) => void;
  clearCart: () => void;
  getTotals: () => { subtotalSinIva: number; ivaMonto: number; total: number; totalUnidades: number };
}

function keyDeRaw(entry: PersistedCartItem): string {
  return construirLineKey(entry.platilloId, entry.tipoPapas, entry.esBebidaCombo);
}

function coincideObjetivo(entry: PersistedCartItem, keyOrPlatilloId: string | number): boolean {
  if (typeof keyOrPlatilloId === 'string') {
    return keyDeRaw(entry) === keyOrPlatilloId;
  }
  return entry.platilloId === keyOrPlatilloId;
}

function derivarItems(
  rawItems: PersistedCartItem[],
  catalogoMap: Record<number, PlatilloModel>,
  tipoServicio: TipoServicio = 'MOSTRADOR',
): CartItemModel[] {
  const usarPrecioDomicilio = tipoServicio === 'DELIVERY';
  const resultado: CartItemModel[] = [];
  for (const entry of rawItems) {
    const platillo = catalogoMap[entry.platilloId];
    if (!platillo) continue;
    resultado.push({
      lineKey: keyDeRaw(entry),
      platillo,
      cantidad: entry.cantidad,
      notas: entry.notas,
      ...(entry.tipoPapas ? { tipoPapas: entry.tipoPapas } : {}),
      ...(entry.esBebidaCombo ? { esBebidaCombo: true } : {}),
      precioUnitarioEfectivo: calcularPrecioUnitarioPersonalizado(platillo, {
        tipoPapas: entry.tipoPapas,
        esBebidaCombo: entry.esBebidaCombo,
        usarPrecioDomicilio,
      }),
    });
  }
  return resultado;
}

function sanitizarRawItems(valor: unknown): PersistedCartItem[] {
  if (!Array.isArray(valor)) return [];
  const limpios: PersistedCartItem[] = [];
  for (const item of valor) {
    if (!item || typeof item !== 'object') continue;
    const { platilloId, cantidad, notas, tipoPapas, esBebidaCombo } =
      item as Partial<PersistedCartItem>;
    if (
      typeof platilloId === 'number' &&
      Number.isInteger(platilloId) &&
      platilloId > 0 &&
      typeof cantidad === 'number' &&
      Number.isInteger(cantidad) &&
      cantidad > 0
    ) {
      const entry: PersistedCartItem = {
        platilloId,
        cantidad,
        notas: typeof notas === 'string' ? notas : '',
      };
      if (tipoPapas === 'FRANCESA' || tipoPapas === 'PAPOTAS') {
        entry.tipoPapas = tipoPapas;
      }
      if (esBebidaCombo === true) {
        entry.esBebidaCombo = true;
      }
      limpios.push(entry);
    }
  }
  return limpios;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      rawItems: [],
      catalogoMap: {},
      items: [],
      tipoServicio: env.DEFAULT_SERVICE_TYPE,
      mesaId: null,
      nombreTurno: '',

      addItem: (platillo) => {
        get().addItemPersonalizado(platillo);
      },

      addItemPersonalizado: (platillo, opciones) => {
        const cantidad = Math.max(1, Math.floor(opciones?.cantidad ?? 1));
        const tipoPapas = opciones?.tipoPapas ?? null;
        const esBebidaCombo = Boolean(opciones?.esBebidaCombo);
        const notaNueva = (opciones?.notas ?? '').trim();
        const targetKey = construirLineKey(platillo.id, tipoPapas, esBebidaCombo);

        set((state) => {
          const nextCatalogo = {
            ...state.catalogoMap,
            [platillo.id]: platillo,
          };
          const existing = state.rawItems.find((i) => keyDeRaw(i) === targetKey);
          const nextRawItems = existing
            ? state.rawItems.map((i) => {
                if (keyDeRaw(i) !== targetKey) return i;
                const notasCombinadas = notaNueva
                  ? i.notas.trim()
                    ? i.notas.toLowerCase().includes(notaNueva.toLowerCase())
                      ? i.notas
                      : `${i.notas.trim()}, ${notaNueva}`
                    : notaNueva
                  : i.notas;
                return { ...i, cantidad: i.cantidad + cantidad, notas: notasCombinadas };
              })
            : [
                ...state.rawItems,
                {
                  platilloId: platillo.id,
                  cantidad,
                  notas: notaNueva,
                  ...(tipoPapas ? { tipoPapas } : {}),
                  ...(esBebidaCombo ? { esBebidaCombo: true } : {}),
                },
              ];

          return {
            catalogoMap: nextCatalogo,
            rawItems: nextRawItems,
            items: derivarItems(nextRawItems, nextCatalogo, state.tipoServicio),
          };
        });
      },

      sincronizarConMenu: (platillos) => {
        const eliminados: CartItemEliminado[] = [];
        const nextCatalogo: Record<number, PlatilloModel> = {};
        for (const p of platillos) {
          nextCatalogo[p.id] = p;
        }

        set((state) => {
          const nextRawItems: PersistedCartItem[] = [];
          for (const entry of state.rawItems) {
            const vigente = nextCatalogo[entry.platilloId];
            if (!vigente) {
              eliminados.push({
                platilloId: entry.platilloId,
                nombre: state.catalogoMap[entry.platilloId]?.nombre ?? null,
                motivo: 'ELIMINADO',
              });
              continue;
            }
            const sinDisponibilidad = !vigente.disponible || vigente.precioVenta <= 0;
            if (sinDisponibilidad) {
              eliminados.push({
                platilloId: entry.platilloId,
                nombre: vigente.nombre,
                motivo: 'NO_DISPONIBLE',
              });
              continue;
            }
            nextRawItems.push(entry);
          }

          return {
            catalogoMap: nextCatalogo,
            rawItems: nextRawItems,
            items: derivarItems(nextRawItems, nextCatalogo, state.tipoServicio),
          };
        });

        return eliminados;
      },

      actualizarPrecios: (platillos) => {
        get().sincronizarConMenu(platillos);
      },

      updateQty: (keyOrPlatilloId, delta) => {
        set((state) => {
          // Si viene platilloId numérico y hay varias líneas del mismo platillo, ajustamos la última
          let targetIndex = -1;
          if (typeof keyOrPlatilloId === 'number') {
            for (let idx = state.rawItems.length - 1; idx >= 0; idx -= 1) {
              if (state.rawItems[idx].platilloId === keyOrPlatilloId) {
                targetIndex = idx;
                break;
              }
            }
          }

          const nextRawItems = state.rawItems
            .map((i, idx) => {
              const match =
                typeof keyOrPlatilloId === 'number'
                  ? idx === targetIndex
                  : coincideObjetivo(i, keyOrPlatilloId);
              return match ? { ...i, cantidad: i.cantidad + delta } : i;
            })
            .filter((i) => i.cantidad > 0);

          return {
            rawItems: nextRawItems,
            items: derivarItems(nextRawItems, state.catalogoMap, state.tipoServicio),
          };
        });
      },

      updateNotes: (keyOrPlatilloId, notas) => {
        set((state) => {
          const nextRawItems = state.rawItems.map((i) =>
            coincideObjetivo(i, keyOrPlatilloId) ? { ...i, notas } : i,
          );
          return {
            rawItems: nextRawItems,
            items: derivarItems(nextRawItems, state.catalogoMap, state.tipoServicio),
          };
        });
      },

      removeItem: (keyOrPlatilloId) => {
        set((state) => {
          const nextRawItems = state.rawItems.filter((i) => !coincideObjetivo(i, keyOrPlatilloId));
          return {
            rawItems: nextRawItems,
            items: derivarItems(nextRawItems, state.catalogoMap, state.tipoServicio),
          };
        });
      },

      setTipoServicio: (tipoServicio) =>
        set((state) => ({
          tipoServicio,
          mesaId: tipoServicio === 'MESA' ? state.mesaId : null,
          items: derivarItems(state.rawItems, state.catalogoMap, tipoServicio),
        })),

      setMesaId: (mesaId) => set({ mesaId }),

      setNombreTurno: (nombreTurno) => set({ nombreTurno }),

      clearCart: () =>
        set({
          rawItems: [],
          items: [],
          mesaId: null,
          nombreTurno: '',
          tipoServicio: env.DEFAULT_SERVICE_TYPE,
        }),

      getTotals: () => {
        const items = get().items;
        const totalBruto = items.reduce(
          (acc, i) => acc + obtenerPrecioUnitarioItem(i) * i.cantidad,
          0,
        );
        const totalUnidades = items.reduce((acc, i) => acc + i.cantidad, 0);
        return {
          ...calcularIvaIncluido(totalBruto),
          totalUnidades,
        };
      },
    }),
    {
      name: env.CART_STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => sessionStorage),
      // Persistimos solo lo indispensable (platilloId, cantidad, notas, personalización y metadatos de entrega)
      partialize: (state) => ({
        rawItems: state.rawItems,
        tipoServicio: state.tipoServicio,
        mesaId: state.mesaId,
        nombreTurno: state.nombreTurno,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<CartState>;
        const rawItems = sanitizarRawItems(persisted.rawItems);
        const tipoServicio =
          persisted.tipoServicio === 'MOSTRADOR' ||
          persisted.tipoServicio === 'LLEVAR' ||
          persisted.tipoServicio === 'MESA' ||
          persisted.tipoServicio === 'DELIVERY'
            ? persisted.tipoServicio
            : currentState.tipoServicio;
        const mesaId =
          typeof persisted.mesaId === 'number' && Number.isInteger(persisted.mesaId)
            ? persisted.mesaId
            : null;
        const nombreTurno = typeof persisted.nombreTurno === 'string' ? persisted.nombreTurno : '';

        return {
          ...currentState,
          rawItems,
          tipoServicio,
          mesaId,
          nombreTurno,
          items: derivarItems(rawItems, currentState.catalogoMap, tipoServicio),
        };
      },
    },
  ),
);
