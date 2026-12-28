"use client";
import { useState, type FormEvent } from "react";
import { SettingRow, TextInput } from "@/components/settings-list";
import { SavedSwitch } from "@/components/switch";
import { Result, SaveBar, type CardProps } from "@/features/store/route-cards";
import { useSave } from "@/features/store/route-settings";
import { getSupabase } from "@/lib/supabase/client";
import { nextCloseText } from "./schedule";

/** On Dados da loja: the day closes by itself at the time the store picks. Off by default. */
export function DayCloseSetting({ restaurantId, settings, onSaved, close }: CardProps & { close: { on: boolean; time: string; nextAt: string | null } }) {
  const [time, setTime] = useState(close.time);
  const [now] = useState(() => Date.now());
  const { pending, outcome, clear, save } = useSave(onSaved);
  const changed = time !== close.time;
  const send = (on: boolean, at: string) => save(
    () => getSupabase().rpc("set_day_close_schedule", { p_restaurant_id: restaurantId, p_on: on, p_time: at }),
    saved => !saved.dayClose?.on ? "Fechamento automático desligado. O dia volta a fechar só pelo menu."
      : on !== close.on ? "Fechamento automático ligado." : "Horário salvo.");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (time && settings.canEdit) void send(close.on, time);
  }
  return <form onSubmit={submit} aria-label="Fechar o dia sozinho" aria-busy={pending}>
    <SettingRow name="Fechar o dia sozinho" id="day-close"
      help="No horário, encerra o turno dos motoboys, guarda o relatório e mostra o resumo no painel, mesmo com o computador desligado. O painel avisa 10 minutos antes, e a loja pode adiar. Se houver motoboy na rua, espera a volta; se houver pedido sem rota, avisa e pergunta. Sem resposta em 3 horas, fecha e mostra o que ficou pendente. Em dia sem movimento, não faz nada. As conversas com os motoboys são apagadas, como no “Fechar o dia” do menu.">
      <SavedSwitch id="day-close" checked={close.on} disabled={!settings.canEdit} save={on => send(on, close.time)} />
    </SettingRow>
    {close.on && <SettingRow sub name="Horário" id="day-close-time" error={!time && "Informe a hora, como 23:30."}>
      <TextInput id="day-close-time" name="closeTime" type="time" required disabled={pending || !settings.canEdit} invalid={!time} value={time}
        onChange={event => { clear(); setTime(event.target.value); }} />
    </SettingRow>}
    {close.on && changed && <SaveBar><button className="button primary" type="submit" disabled={!time || pending}>{pending ? "Salvando…" : "Salvar horário"}</button></SaveBar>}
    <Result outcome={outcome} />
    {close.on && !changed && close.nextAt && <p className="setting-message">Próximo fechamento: {nextCloseText(close.nextAt, now)}.</p>}
  </form>;
}
