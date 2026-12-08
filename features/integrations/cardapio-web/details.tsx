"use client";
import { useState } from "react";
import { optionsFor, type CourierDriver, type CwDriverOption } from "@/lib/integrations/cardapio-web";
import { loadCourierDrivers, loadCwDrivers, setCourierDriver } from "@/services/cardapio-web";
import type { ProviderCardProps } from "../providers/types";
import { ReturnMessage, useCardapioWebReturn } from "./return-notice";

/**
 * Connected: how the orders flow, and which Cardápio Web driver each courier is. Cardápio Web shows
 * the order's driver only when that driver is registered there; a courier with exactly the same name
 * is linked on the first delivery, the rest the owner or manager picks here.
 */
export function CardapioWebDetails({ restaurantId, canManage, reload }: ProviderCardProps) {
  const notice = useCardapioWebReturn(reload);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<CourierDriver[] | null>(null);
  const [drivers, setDrivers] = useState<CwDriverOption[] | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  async function load() {
    setOpen(true); setError("");
    try {
      const [couriers, options] = await Promise.all([loadCourierDrivers(restaurantId), loadCwDrivers(restaurantId)]);
      setRows(couriers); setDrivers(options);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível carregar os entregadores."); }
  }

  async function pick(row: CourierDriver, value: string) {
    const driver = value ? optionsFor(row, drivers ?? []).find(d => String(d.id) === value) ?? null : null;
    setSaving(row.courierId); setError("");
    try {
      await setCourierDriver(restaurantId, row.courierId, driver && { id: driver.id, name: driver.id === row.driverId && row.driverName ? row.driverName : driver.name });
      setRows(current => current?.map(r => r.courierId === row.courierId
        ? { ...r, driverId: driver?.id ?? null, driverName: driver?.name ?? null, matched: driver ? "MANUAL" : null } : r) ?? null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível salvar o entregador."); }
    finally { setSaving(null); }
  }

  return <div className="integration-details">
    <ReturnMessage notice={notice} />
    <p className="integration-detail">Os pedidos de entrega entram aqui quando a loja aceita no Cardápio Web. Despache pelo RpmDelivery: quando o motoboy sai e quando entrega, o Cardápio Web é avisado. Não lance à mão os cupons do Cardápio Web que a impressora capturar.</p>
    {canManage && !open && <div className="invite-actions">
      <button type="button" className="button invite-secondary" onClick={load}>Entregadores no Cardápio Web</button>
    </div>}
    {open && <div className="integration-drivers" aria-busy={!rows && !error}>
      <h3>Entregadores no Cardápio Web</h3>
      <p className="integration-detail">O Cardápio Web mostra quem leva o pedido. Escolha, para cada motoboy, o entregador cadastrado lá. Motoboy com o mesmo nome é ligado sozinho na primeira entrega.</p>
      {!rows && !error && <p role="status">Carregando…</p>}
      {rows && rows.length === 0 && <p className="integration-detail">Nenhum motoboy ativo na loja ainda.</p>}
      {rows && drivers && rows.length > 0 && <ul className="integration-driver-list">
        {rows.map(row => <li key={row.courierId}>
          <label>
            <span>{row.name}</span>
            <select value={row.driverId === null ? "" : String(row.driverId)} disabled={saving === row.courierId}
              onChange={event => pick(row, event.target.value)}>
              <option value="">Não enviar o entregador</option>
              {optionsFor(row, drivers).map(driver => <option key={driver.id} value={String(driver.id)}>{driver.name}</option>)}
            </select>
          </label>
          {row.matched === "NAME" && <small>Ligado pelo nome</small>}
        </li>)}
      </ul>}
      {rows && drivers && drivers.length === 0 && <p className="integration-detail">Nenhum entregador ativo no Cardápio Web. Cadastre os entregadores lá para o nome aparecer no pedido.</p>}
      {error && <p className="notice error" role="alert">{error} <button type="button" className="text-button" onClick={load}>Tentar de novo</button></p>}
    </div>}
  </div>;
}
