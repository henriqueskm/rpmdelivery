import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Management, Invite, InviteResult, Membership } from "@/services/invitations";

type Table<Row> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};
type Database = {
  public: {
    Tables: {
      restaurant_members: Table<{
        id: string;
        restaurant_id: string;
        user_id: string;
        role: "OWNER" | "MANAGER" | "OPERATOR";
        active: boolean;
        created_at: string;
      }>;
      restaurants: Table<{
        id: string;
        name: string;
        address: string;
        phone: string | null;
        latitude: number | null;
        longitude: number | null;
      }>;
    };
    Views: Record<string, never>;
    Functions: {
      get_my_access: { Args: Record<string, never>; Returns: unknown };
      submit_feedback: { Args: { p_request_id: string; p_kind: string; p_message: string; p_restaurant_id?: string; p_context?: string }; Returns: string };
      admin_overview: { Args: Record<string, never>; Returns: unknown };
      admin_review_store: { Args: { p_restaurant_id: string; p_action: string; p_trial_days?: number; p_reason?: string }; Returns: string };
      admin_set_store_billing: { Args: { p_restaurant_id: string; p_trial_ends_on?: string; p_fee_cents?: number; p_due_on?: string }; Returns: undefined };
      admin_mark_store_paid: { Args: { p_restaurant_id: string; p_due_on: string }; Returns: string };
      admin_save_store_note: { Args: { p_restaurant_id: string; p_note: string }; Returns: undefined };
      admin_resolve_feedback: { Args: { p_feedback_id: string; p_resolved: boolean }; Returns: undefined };
      admin_save_push: { Args: { p_endpoint: string; p_p256dh: string; p_auth: string; p_signups: boolean; p_reports: boolean }; Returns: undefined };
      admin_get_push: { Args: { p_endpoint: string }; Returns: unknown };
      create_courier_profile: { Args: { p_motorcycle_model?: string; p_motorcycle_plate?: string; p_motorcycle_color?: string }; Returns: string };
      complete_courier_registration: { Args: { p_name: string; p_phone: string; p_model: string; p_plate: string; p_color: string }; Returns: string };
      list_courier_management: { Args: { p_restaurant_id: string }; Returns: Management };
      list_my_establishments: { Args: Record<string, never>; Returns: Membership[] };
      create_courier_invite: { Args: { p_restaurant_id: string; p_hours: number; p_max_uses: number }; Returns: Invite };
      revoke_courier_invite: { Args: { p_restaurant_id: string; p_invite_id: string }; Returns: undefined };
      inspect_courier_invite: { Args: { p_code: string }; Returns: InviteResult };
      get_tracking: { Args: { p_token: string }; Returns: unknown };
      subscribe_tracking_push: { Args: { p_token: string; p_endpoint: string; p_p256dh: string; p_auth: string }; Returns: unknown };
      unsubscribe_tracking_push: { Args: { p_token: string; p_endpoint: string }; Returns: unknown };
      request_courier_membership: { Args: { p_code: string }; Returns: InviteResult };
      review_courier_membership: { Args: { p_restaurant_id: string; p_relationship_id: string; p_approve: boolean }; Returns: string };
      get_operations_board: { Args: { p_restaurant_id: string }; Returns: unknown };
      create_order: { Args: Record<string, unknown>; Returns: unknown };
      import_order: { Args: Record<string, unknown>; Returns: unknown };
      set_default_promise: { Args: Record<string, unknown>; Returns: unknown };
      create_route: { Args: Record<string, unknown>; Returns: unknown };
      update_route_composition: { Args: Record<string, unknown>; Returns: unknown };
      release_route_pickup: { Args: Record<string, unknown>; Returns: unknown };
      revoke_route_pickup: { Args: Record<string, unknown>; Returns: unknown };
      cancel_route: { Args: Record<string, unknown>; Returns: unknown };
      return_to_auto_dispatch: { Args: Record<string, unknown>; Returns: unknown };
      decide_delivery_failure: { Args: Record<string, unknown>; Returns: unknown };
      cancel_delivery_on_route: { Args: Record<string, unknown>; Returns: unknown };
      review_shift: { Args: Record<string, unknown>; Returns: unknown };
      get_courier_pay: { Args: { p_restaurant_id: string; p_day?: string }; Returns: unknown };
      get_day_close: { Args: { p_restaurant_id: string }; Returns: unknown };
      get_shift_chat: { Args: { p_shift_id: string }; Returns: unknown };
      mark_shift_chat_read: { Args: { p_shift_id: string }; Returns: unknown };
      send_shift_message: { Args: { p_shift_id: string; p_body: string; p_client_id: string }; Returns: unknown };
      get_tracking_chat: { Args: { p_token: string }; Returns: unknown };
      mark_tracking_chat_read: { Args: { p_token: string }; Returns: unknown };
      send_tracking_message: { Args: { p_token: string; p_body: string; p_client_id: string }; Returns: unknown };
      get_delivery_chat: { Args: { p_delivery_id: string }; Returns: unknown };
      get_delivery_report: { Args: { p_restaurant_id: string; p_days: number }; Returns: unknown };
      get_day_close_report: { Args: { p_restaurant_id: string; p_close_id: string }; Returns: unknown };
      close_store_day: { Args: { p_restaurant_id: string; p_request_id: string }; Returns: unknown };
      get_closed_days: { Args: { p_restaurant_id: string }; Returns: unknown };
      set_day_close_schedule: { Args: { p_restaurant_id: string; p_on: boolean; p_time: string }; Returns: unknown };
      postpone_day_close: { Args: { p_restaurant_id: string; p_due_at: string }; Returns: unknown };
      restore_day_close: { Args: { p_restaurant_id: string }; Returns: unknown };
      mark_day_close_seen: { Args: { p_restaurant_id: string; p_close_id: string }; Returns: undefined };
      correct_day_payment: { Args: { p_restaurant_id: string; p_close_id: string; p_delivery_id: string; p_method: string;
        p_amount_cents: number | null }; Returns: unknown };
      get_courier_card: { Args: { p_shift_id: string }; Returns: unknown };
      get_route_settings: { Args: { p_restaurant_id: string }; Returns: unknown };
      get_store_integrations: { Args: { p_restaurant_id: string }; Returns: unknown };
      set_store_integration_paused: { Args: { p_restaurant_id: string; p_provider: string; p_paused: boolean }; Returns: unknown };
      disconnect_store_integration: { Args: { p_restaurant_id: string; p_provider: string }; Returns: unknown };
      get_store_whatsapp: { Args: { p_restaurant_id: string }; Returns: unknown };
      set_store_whatsapp_paused: { Args: { p_restaurant_id: string; p_paused: boolean }; Returns: unknown };
      get_cardapio_web_couriers: { Args: { p_restaurant_id: string }; Returns: unknown };
      set_cardapio_web_driver: { Args: { p_restaurant_id: string; p_courier_id: string; p_driver_id: number | null; p_driver_name: string | null }; Returns: unknown };
      find_customer: { Args: { p_restaurant_id: string; p_phone: string }; Returns: unknown };
      get_neighborhood_centers: { Args: { p_restaurant_id: string }; Returns: unknown };
      set_route_settings: { Args: { p_restaurant_id: string; p_max_stops: number; p_max_detour_minutes: number; p_neighbor_meters: number }; Returns: unknown };
      set_auto_dispatch: { Args: { p_restaurant_id: string; p_on: boolean; p_hold_minutes: number }; Returns: unknown };
      set_delivery_code_required: { Args: { p_restaurant_id: string; p_on: boolean }; Returns: unknown };
      set_courier_pay: { Args: { p_restaurant_id: string; p_shift_fee_cents: number; p_delivery_fee_cents: number }; Returns: unknown };
      update_restaurant_profile: {
        Args: {
          p_restaurant_id: string;
          p_name: string;
          p_phone: string;
          p_address?: string;
          p_latitude?: number;
          p_longitude?: number;
          p_address_provider?: string;
          p_address_provider_id?: string;
        };
        Returns: unknown;
      };
      create_restaurant: {
        Args: {
          p_name: string;
          p_address: string;
          p_phone: string | null;
          p_latitude: number;
          p_longitude: number;
          p_address_provider: string;
          p_address_provider_id: string;
        };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let client: SupabaseClient<Database> | undefined;

export function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "O acesso ainda não foi configurado. Configure a URL e a chave pública do Supabase neste ambiente.",
    );
  }
  client ??= createClient<Database>(url, key);
  return client;
}
