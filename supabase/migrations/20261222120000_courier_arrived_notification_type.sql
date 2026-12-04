-- "O entregador chegou" notification kind (browser push).
-- Forward-only; hosted application requires separate approval.
-- Its own file: a new enum value cannot be used in the transaction that adds it.
alter type public.notification_type add value if not exists 'COURIER_ARRIVED';
