-- Incremental extension of the existing owner-scoped CAS/idempotent sync protocol.
-- Keeps all existing business rows and the original Stage 7 migration unchanged.
-- Rate entities inherit the existing qj_entities RLS and RPC permissions.
begin;
alter table public.qj_entities drop constraint qj_entities_kind_check;
alter table public.qj_entities add constraint qj_entities_kind_check
 check(kind in ('account','transaction','budget','rule','settings','catalog','rate'));
create or replace function qj_private.check_record(c jsonb) returns void language plpgsql set search_path='' as $$
declare k text; j jsonb; a text; allowed text[]; field text; value jsonb; begin
 allowed:=case c->>'kind' when 'account' then array['accounts','ledgerEntries'] when 'transaction' then array['transactions','ledgerEntries'] when 'rule' then array['recurringRules','recurringOccurrences'] when 'budget' then array['budgets'] when 'catalog' then array['categories'] when 'settings' then array['appSettings'] when 'rate' then array['monthlyRates'] else array[]::text[] end;
 if cardinality(allowed)=0 or jsonb_typeof(c->'body') is distinct from 'object' then raise check_violation using message='Invalid entity kind/body'; end if;
 for k in select jsonb_object_keys(c->'body') loop if not(k=any(allowed)) then raise check_violation using message='Unexpected entity collection'; end if; end loop;
 foreach k in array allowed loop
  if jsonb_typeof(c->'body'->k) is distinct from 'array' then raise check_violation using message='Entity collection must be an array'; end if;
  if k not in ('ledgerEntries','recurringOccurrences','categories') and jsonb_array_length(c->'body'->k)<>1 then raise check_violation using message='One root per entity is required'; end if;
  for j in select * from jsonb_array_elements(c->'body'->k) loop
   if jsonb_typeof(j) is distinct from 'object' then raise check_violation using message='Invalid record'; end if;
   if k not in ('appSettings','categories') then
    if jsonb_typeof(j->'version') is distinct from 'number' or coalesce(j->>'version','')!~'^[1-9][0-9]*$' or j->>'id' is null or length(j->>'id') not between 1 and 1000 or j->>'createdAt' is null or j->>'updatedAt' is null then raise check_violation using message='Record ID/version/time missing'; end if;
    perform (j->>'createdAt')::timestamptz; perform (j->>'updatedAt')::timestamptz;
   end if;
   foreach field in array array['amountMinor','openingBalance','expectedAmount','receivedMinor','refundSourceMinor','actualAmount','actualBalanceMinor','previousBalanceMinor','totalBudget'] loop
    value:=j->field;
    if value is not null and value<>'null'::jsonb and (jsonb_typeof(value)<>'string' or (value#>>'{}')!~'^-?(0|[1-9][0-9]{0,29})$' or value='"-0"'::jsonb) then raise check_violation using message='Money must be an exact integer string'; end if;
   end loop;
   if j->'fee' is not null and j->'fee'<>'null'::jsonb and (jsonb_typeof(j#>'{fee,amountMinor}') is distinct from 'string' or coalesce(j#>>'{fee,amountMinor}','')!~'^[1-9][0-9]{0,13}$') then raise check_violation using message='Invalid fee minor amount'; end if;
   if k='monthlyRates' and (
    j->>'id' is distinct from c->>'id' or j->>'month' is distinct from j->>'id' or
    coalesce(j->>'month','')!~'^(19[0-9]{2}|[2-9][0-9]{3})-(0[1-9]|1[0-2])$' or
    jsonb_typeof(j->'rate') is distinct from 'string' or
    coalesce(j->>'rate','')!~'^(0|[1-9][0-9]{0,5})(\.[0-9]{0,5}[1-9])?$' or
    (j->>'rate')::numeric<=0 or j->>'deletedAt' is not null or
    coalesce(j->>'source','') not in ('initial','manual','carried','exchange')
   ) then raise check_violation using message='Invalid monthly rate'; end if;
   if k='budgets' then for a,value in select * from jsonb_each(j->'categoryBudgets') loop if jsonb_typeof(value)<>'string' or (value#>>'{}')!~'^(0|[1-9][0-9]{0,29})$' then raise check_violation using message='Invalid category budget'; end if; end loop; end if;
   if k='ledgerEntries' and ((c->>'kind'='account' and (j->>'transactionId' is not null or j->>'accountId' is distinct from c->>'id')) or (c->>'kind'='transaction' and (j->>'transactionId' is distinct from c->>'id' or j->>'groupId' is distinct from c->>'id'))) then raise check_violation using message='Entry belongs to another logical operation'; end if;
   if k='recurringOccurrences' and j->>'ruleId' is distinct from c->>'id' then raise check_violation using message='Occurrence belongs to another rule'; end if;
   if k in ('accounts','transactions','budgets','recurringRules') and j->>'id' is distinct from c->>'id' then raise check_violation using message='Entity root ID mismatch'; end if;
   if k='appSettings' and (j->>'key' is distinct from 'preferences' or c->>'id'<>'preferences') then raise check_violation using message='Invalid ledger settings identity'; end if;
  end loop;
 end loop;
end $$;

revoke all on function qj_private.check_record(jsonb) from public, anon, authenticated;
commit;
