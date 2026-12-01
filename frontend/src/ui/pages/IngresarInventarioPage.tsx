import { useEffect, useState } from 'react';
import type { IngredienteModel, ProveedorModel } from '../../models';
import { isAbortError } from '../../services/httpClient';
import { inventarioService } from '../../services/inventario.service';
import { Alert } from '../components/common/Alert';
import { ComprasPanel, type EntradaCompraForm } from '../components/inventario/ComprasPanel';

export function IngresarInventarioPage() {
  const [ingredientes, setIngredientes] = useState<IngredienteModel[]>([]);
  const [proveedores, setProveedores] = useState<ProveedorModel[]>([]);
  const [compras, setCompras] = useState<Awaited<ReturnType<typeof inventarioService.listarCompras>>>();
  const [pagina, setPagina] = useState(1);
  const [version, setVersion] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    void Promise.all([inventarioService.listarProveedores(ctl.signal), inventarioService.listarIngredientes(undefined, ctl.signal)])
      .then(([ps, ins]) => { setProveedores(ps); setIngredientes(ins); })
      .catch((err: unknown) => { if (!isAbortError(err)) setError('No se pudieron cargar proveedores e ingredientes.'); });
    return () => ctl.abort();
  }, [version]);

  useEffect(() => {
    const ctl = new AbortController();
    setCargando(true);
    void inventarioService.listarCompras(pagina, ctl.signal)
      .then(setCompras)
      .catch((err: unknown) => { if (!isAbortError(err)) setError('No se pudieron consultar tus entradas de hoy.'); })
      .finally(() => { if (!ctl.signal.aborted) setCargando(false); });
    return () => ctl.abort();
  }, [pagina, version]);

  async function registrar({ proveedorId, numeroDocumento, observaciones, ...item }: EntradaCompraForm) {
    setError(null);
    setMensaje(null);
    try {
      await inventarioService.registrarCompra({ proveedorId, numeroDocumento, observaciones, items: [item] });
      setPagina(1);
      setVersion((v) => v + 1);
      setMensaje('Entrada de inventario registrada.');
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar la entrada.');
      return false;
    }
  }

  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-extrabold text-slate-900">Ingresar inventario</h1>
      {error && <Alert type="error" message={error} />}
      {mensaje && <Alert type="success" message={mensaje} />}
      <ComprasPanel canBuy soloCaja cargando={cargando} proveedores={proveedores} ingredientes={ingredientes}
        compras={compras?.items ?? []} comprasMeta={compras?.meta ?? { page: 1, limit: 15, total: 0, totalPages: 1 }}
        onPaginaCompras={setPagina} ingredienteInicial={null} proveedorCompraNuevo={null} onRegistrarCompra={registrar} />
    </main>
  );
}
