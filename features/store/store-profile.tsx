"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Brand } from "@/components/brand";
import { HelpTitle } from "@/components/help";
import { SettingRow, TextInput } from "@/components/settings-list";
import { CardsSkeleton, WorkspaceStatus } from "@/components/workspace-status";
import { AddressAutocomplete } from "@/components/address-autocomplete";
import { useWorkspace } from "@/hooks/use-workspace";
import { formatBrazilianMobilePhone, isValidBrazilianMobilePhone } from "@/lib/brazilian-mobile-phone";
import { loadRestaurantProfile, updateRestaurantProfile, type RestaurantProfile } from "@/services/restaurant";
import type { ResolvedAddress } from "@/services/geocoding/types";
import { RouteCards } from "./route-cards";
import "@/features/invitations/invitations.css";
import "./store.css";

const ADDRESS_HELP = "É de onde as rotas saem e onde o motoboy confirma que voltou.";

/**
 * "Dados da loja": name, phone and address. The address is where routes start and where the courier's
 * "cheguei na loja" is checked, so it only changes to an address picked from the list (with its pin).
 */
export function StoreProfile() {
  const { state, retry } = useWorkspace("dashboard");
  const restaurantId = state.status === "ready" ? state.restaurant?.id : undefined;
  const userId = state.status === "ready" ? state.user.id : undefined;
  const [profile, setProfile] = useState<RestaurantProfile | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [changingAddress, setChangingAddress] = useState(false);
  const [address, setAddress] = useState<ResolvedAddress | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    if (!restaurantId || !userId) return;
    let active = true;
    loadRestaurantProfile(restaurantId, userId).then(loaded => {
      if (!active) return;
      setProfile(loaded); setName(loaded.name); setPhone(loaded.phone ? formatBrazilianMobilePhone(loaded.phone) : ""); setLoadError("");
    }, cause => { if (active) setLoadError(cause instanceof Error ? cause.message : "Não foi possível carregar os dados da loja."); });
    return () => { active = false; };
  }, [restaurantId, userId, attempt]);

  if (state.status !== "ready" || !state.restaurant)
    return <WorkspaceStatus message={state.status === "error" ? state.message : undefined} retry={retry} />;

  const phoneValid = !phone.trim() || isValidBrazilianMobilePhone(phone);
  const canSave = !!profile?.canEdit && !!name.trim() && phoneValid && (!changingAddress || !!address) && !pending;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || !canSave || saving.current) return;
    saving.current = true; setPending(true); setMessage(null);
    try {
      await updateRestaurantProfile(profile.id, name, phone, changingAddress && address ? address : undefined);
      const fresh = await loadRestaurantProfile(profile.id, userId!);
      setProfile(fresh); setName(fresh.name); setPhone(fresh.phone ? formatBrazilianMobilePhone(fresh.phone) : "");
      setChangingAddress(false); setAddress(null);
      setMessage({ text: "Dados da loja salvos.", error: false });
    } catch (cause) {
      setMessage({ text: cause instanceof Error ? cause.message : "Não foi possível salvar.", error: true });
    } finally { saving.current = false; setPending(false); }
  }

  const readOnly = pending || !profile?.canEdit;
  const changed = !!profile && (name !== profile.name || changingAddress
    || phone !== (profile.phone ? formatBrazilianMobilePhone(profile.phone) : ""));

  return <main className="invite-page store-screen">
    <header className="invite-header"><Brand href="/dashboard" /><nav><Link href="/dashboard">Voltar à operação</Link><span>{state.restaurant.name}</span></nav></header>
    <HelpTitle level="h1" title="Dados da loja" />
    {loadError && <div className="notice error invite-section" role="alert">
      {loadError}{" "}
      <button type="button" className="text-button" onClick={() => { setLoadError(""); setAttempt(n => n + 1); }}>Tentar de novo</button>
    </div>}
    {!profile && !loadError && <CardsSkeleton label="Carregando os dados da loja…" />}
    {profile && !profile.canEdit && <p className="notice store-read-only" role="note">Somente o dono ou um gerente da loja altera estes dados.</p>}
    {profile && <form className="setting-list" onSubmit={save} aria-label="Dados da loja" aria-busy={pending}>
      <SettingRow stack name="Nome da loja" id="store-name">
        <TextInput id="store-name" name="name" required maxLength={160} autoComplete="organization" disabled={readOnly}
          value={name} onChange={event => { setMessage(null); setName(event.target.value); }} />
      </SettingRow>
      <SettingRow stack name="Celular da loja" id="store-phone" help="Opcional. O motoboy liga para este número pela lista de entregas."
        error={!phoneValid && "Informe um celular com DDD e 9 dígitos, começando com 9."}>
        <TextInput id="store-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={19} placeholder="(11) 99999-9999"
          disabled={readOnly} invalid={!phoneValid} value={phone}
          onChange={event => { setMessage(null); setPhone(formatBrazilianMobilePhone(event.target.value)); }} />
      </SettingRow>
      {!changingAddress
        ? <SettingRow stack name="Endereço da loja" help={ADDRESS_HELP + (profile.canEdit ? " Se estiver errado, toque em Trocar." : "")}
          error={profile.latitude === null
          && "Sem ponto no mapa: escolha o endereço na lista para o motoboy conseguir confirmar a chegada."}>
          <span className="store-address">{profile.address}</span>
          {profile.canEdit && <button type="button" className="text-button" aria-label="Trocar endereço" disabled={pending}
            onClick={() => { setMessage(null); setChangingAddress(true); }}>Trocar</button>}
        </SettingRow>
        : <div className="store-new-address">
          <AddressAutocomplete autoFocus onChange={setAddress} placeholder="Nome da rua e número" mapAlt="Mapa do novo endereço da loja, com marcador" />
          <button type="button" className="text-button" onClick={() => { setChangingAddress(false); setAddress(null); }}>Manter o endereço atual</button>
        </div>}
      {changed && <div className="setting-save">
        {changingAddress && !address && <p>Escolha um endereço da lista ou mantenha o atual.</p>}
        <button className="button primary" type="submit" disabled={!canSave}>{pending ? "Salvando…" : "Salvar dados da loja"}</button>
      </div>}
      {message && <p className="setting-message" data-error={message.error || undefined} role={message.error ? "alert" : "status"}>{message.text}</p>}
    </form>}
    {profile && <RouteCards restaurantId={profile.id} />}
  </main>;
}
