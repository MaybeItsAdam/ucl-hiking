-- Scan to hold.
--
-- Two kinds of kit now:
--
-- * Grab-and-go (equipment.self_serve): radios and first-aid kits. Any walk
--   leader (or committee) scans one to take it: straight off the shelf, or
--   from whoever has it. No request, no booking. They are the only kit that is
--   passed from member to member.
-- * Everything else needs a booking. A walk leader or explorer asks for it and
--   marks when they're free over the next two weeks (equipment_requests
--   .availability, a list of 15-minute slot starts between 9am and 9pm London
--   time); every committee member is told, and one of them picks a slot
--   (pickup_at, as before). At the meet the borrower scans each item to take
--   it. It goes back to storage, checked in by the committee; it is never
--   passed on to another member.
--
-- The committee can scan any kit to themselves, or check it into storage.
-- The rules live in src/lib/kitCustody.ts (planTake) and planAction.

alter table public.equipment
  add column if not exists self_serve boolean not null default false;

-- New kinds of radio or first-aid kit start as grab-and-go; the inventory
-- form can turn it off (or on for anything else) afterwards.
create or replace function public.equipment_default_self_serve() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.self_serve and new.name ~* '(\mradios?\M|first[ -]?aid)' then
    new.self_serve := true;
  end if;
  return new;
end;
$$;

drop trigger if exists equipment_default_self_serve on public.equipment;
create trigger equipment_default_self_serve
  before insert on public.equipment
  for each row execute function public.equipment_default_self_serve();

revoke all on function public.equipment_default_self_serve() from public, anon, authenticated;

update public.equipment
   set self_serve = true
 where not self_serve
   and name ~* '(\mradios?\M|first[ -]?aid)';

alter table public.equipment_requests
  add column if not exists availability jsonb;

alter table public.equipment_requests drop constraint if exists equipment_requests_availability_is_array;
alter table public.equipment_requests
  add constraint equipment_requests_availability_is_array
  check (availability is null or jsonb_typeof(availability) = 'array');

-- A loan made by scanning (origin 'direct': grab-and-go kit taken off the
-- shelf, or kit the committee took themselves) closes by itself once its
-- item is back in storage, giving the stock back (move_kit_stock). Booked
-- loans are still marked returned by the committee, since they may include
-- untagged kit.
create or replace function public.close_direct_loan() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.loan_request_id is not null and new.loan_request_id is distinct from old.loan_request_id then
    update public.equipment_requests r
       set status = 'returned',
           updated_at = now()
     where r.id = old.loan_request_id
       and r.origin = 'direct'
       and r.status = 'approved'
       and not exists (select 1 from public.equipment_items i where i.loan_request_id = r.id);
  end if;
  return new;
end;
$$;

drop trigger if exists equipment_items_close_direct_loan on public.equipment_items;
create trigger equipment_items_close_direct_loan
  after update of loan_request_id on public.equipment_items
  for each row execute function public.close_direct_loan();

revoke all on function public.close_direct_loan() from public, anon, authenticated;
