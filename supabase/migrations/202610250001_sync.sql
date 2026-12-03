-- Apply once with Supabase SQL Editor / migration owner. Browser clients only receive
-- Publishable Key + Auth JWT. They cannot directly write any financial table.
begin;
create schema if not exists qj_private;
revoke all on schema qj_private from public, anon, authenticated;
create table public.qj_ledgers (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null unique references auth.users(id),
 schema_version integer not null default 1 check(schema_version=1), revision bigint not null default 0 check(revision>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.qj_entities (
 ledger_id uuid not null references public.qj_ledgers(id), entity_key text not null,
 kind text not null check(kind in ('account','transaction','budget','rule','settings','catalog')),
 entity_id text not null check(length(entity_id) between 1 and 1000), body jsonb not null check(jsonb_typeof(body)='object'),
 server_version bigint not null check(server_version>0), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(ledger_id,entity_key), unique(ledger_id,kind,entity_id), check(entity_key=kind||':'||entity_id)
);
create table public.qj_changes (
 ledger_id uuid not null references public.qj_ledgers(id), revision bigint not null check(revision>0), operation_id uuid not null,
 records jsonb not null check(jsonb_typeof(records)='array'), created_at timestamptz not null default now(),
 primary key(ledger_id,revision), unique(ledger_id,operation_id)
);
create table public.qj_receipts (
 ledger_id uuid not null references public.qj_ledgers(id), operation_id uuid not null, request_hash text not null, result jsonb not null,
 created_at timestamptz not null default now(), primary key(ledger_id,operation_id)
);
create table public.qj_categories (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, name text not null, category_type text not null check(category_type in ('expense','income')),
 primary key(ledger_id,id)
);
create table public.qj_accounts (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, currency text not null check(currency in ('MYR','CNY')),
 opening_entry_id text, opening_minor numeric(30,0), opening_date date, known boolean not null, status text not null check(status in ('active','hidden','archived')), data jsonb not null,
 primary key(ledger_id,id), unique(ledger_id,id,currency),
 check((known and opening_entry_id is not null and opening_minor is not null and opening_date is not null) or (not known and opening_entry_id is null and opening_minor is null and opening_date is null))
);
create table public.qj_transactions (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, account_id text not null, currency text not null, amount numeric(30,0) not null check(amount>0 and amount<100000000000000),
 tx_type text not null check(tx_type in ('income','expense','transfer','exchange','refund')), to_account_id text, to_currency text, received numeric(30,0),
 category_id text, refund_of text, refund_minor numeric(30,0), refund_currency text, fee_account_id text, fee_currency text, fee_minor numeric(30,0), fee_mode text,
 business_date date not null, occurred_at timestamptz not null, deleted_at timestamptz, data jsonb not null,
 primary key(ledger_id,id),
 foreign key(ledger_id,account_id,currency) references public.qj_accounts(ledger_id,id,currency) deferrable initially deferred,
 foreign key(ledger_id,to_account_id,to_currency) references public.qj_accounts(ledger_id,id,currency) deferrable initially deferred,
 foreign key(ledger_id,fee_account_id,fee_currency) references public.qj_accounts(ledger_id,id,currency) deferrable initially deferred,
 foreign key(ledger_id,category_id) references public.qj_categories(ledger_id,id) deferrable initially deferred,
 foreign key(ledger_id,refund_of) references public.qj_transactions(ledger_id,id) deferrable initially deferred,
 check((tx_type in ('transfer','exchange') and to_account_id is not null and to_currency is not null and received>0 and received<100000000000000 and to_account_id<>account_id and ((tx_type='transfer' and currency=to_currency) or (tx_type='exchange' and currency<>to_currency))) or (tx_type not in ('transfer','exchange') and to_account_id is null and to_currency is null and received is null)),
 check((tx_type='refund' and refund_of is not null and refund_minor>0 and refund_currency in ('MYR','CNY')) or (tx_type<>'refund' and refund_of is null and refund_minor is null and refund_currency is null)),
 check((fee_mode is null and fee_minor is null and fee_account_id is null and fee_currency is null) or (tx_type in ('transfer','exchange') and fee_mode in ('included','separate') and fee_minor>0 and fee_minor<100000000000000 and fee_account_id is not null and fee_currency in ('MYR','CNY')))
);
create index qj_transactions_date on public.qj_transactions(ledger_id,business_date);
create index qj_transactions_refund on public.qj_transactions(ledger_id,refund_of);
create table public.qj_entries (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, operation_id text not null, account_id text not null, currency text not null,
 transaction_id text, role text, kind text not null check(kind in ('opening_balance','balance_adjustment','income','expense','transfer','exchange','refund')),
 amount numeric(30,0) not null, business_date date not null, occurred_at timestamptz not null, deleted_at timestamptz, data jsonb not null,
 primary key(ledger_id,id), unique(ledger_id,operation_id),
 foreign key(ledger_id,account_id,currency) references public.qj_accounts(ledger_id,id,currency) deferrable initially deferred,
 foreign key(ledger_id,transaction_id) references public.qj_transactions(ledger_id,id) deferrable initially deferred,
 check((kind in ('opening_balance','balance_adjustment') and transaction_id is null) or (kind not in ('opening_balance','balance_adjustment') and transaction_id is not null))
);
alter table public.qj_accounts add constraint qj_opening_fk foreign key(ledger_id,opening_entry_id) references public.qj_entries(ledger_id,id) deferrable initially deferred;
create index qj_entries_account on public.qj_entries(ledger_id,account_id,business_date);
create index qj_entries_transaction on public.qj_entries(ledger_id,transaction_id);
create table public.qj_budgets (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, month text not null check(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'), currency text not null check(currency in ('MYR','CNY')),
 total numeric(30,0) check(total>=0), data jsonb not null, primary key(ledger_id,id), unique(ledger_id,month), check(id='budget:'||month)
);
create table public.qj_budget_categories (
 ledger_id uuid not null, budget_id text not null, category_id text not null, amount numeric(30,0) not null check(amount>=0), primary key(ledger_id,budget_id,category_id),
 foreign key(ledger_id,budget_id) references public.qj_budgets(ledger_id,id) deferrable initially deferred,
 foreign key(ledger_id,category_id) references public.qj_categories(ledger_id,id) deferrable initially deferred
);
create table public.qj_rules (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, account_id text not null, currency text not null, category_id text not null,
 expected numeric(30,0) not null check(expected>0 and expected<100000000000000), frequency text not null check(frequency in ('weekly','monthly','yearly')),
 interval_count integer not null check(interval_count between 1 and 120), start_date date not null, end_date date, next_due date,
 status text not null check(status in ('active','paused','cancelled')), data jsonb not null, primary key(ledger_id,id),
 foreign key(ledger_id,account_id,currency) references public.qj_accounts(ledger_id,id,currency) deferrable initially deferred,
 foreign key(ledger_id,category_id) references public.qj_categories(ledger_id,id) deferrable initially deferred,
 check(end_date is null or end_date>=start_date)
);
create table public.qj_occurrences (
 ledger_id uuid not null references public.qj_ledgers(id), id text not null, rule_id text not null, scheduled_date date not null,
 status text not null check(status in ('pending','confirmed','skipped')), linked_transaction_id text, data jsonb not null,
 primary key(ledger_id,id), unique(ledger_id,rule_id,scheduled_date), unique(ledger_id,linked_transaction_id),
 foreign key(ledger_id,rule_id) references public.qj_rules(ledger_id,id) deferrable initially deferred,
 foreign key(ledger_id,linked_transaction_id) references public.qj_transactions(ledger_id,id) deferrable initially deferred,
 check((status='confirmed' and linked_transaction_id is not null) or (status<>'confirmed' and linked_transaction_id is null)),
 check(id='occ:'||rule_id||':'||to_char(scheduled_date,'YYYY-MM-DD'))
);
create table public.qj_settings (
 ledger_id uuid primary key references public.qj_ledgers(id), currency text not null check(currency in ('MYR','CNY')), rate numeric, confirmed_at timestamptz, data jsonb not null,
 check(rate is null or (rate>0 and rate<1000000 and confirmed_at is not null)),
 check(not (data ? 'hideAmounts') and not (data ? 'themeMode'))
);

-- Owner filtering is also applied to every RPC, independently of the caller payload.
do $$ declare t text; begin
 foreach t in array array['qj_ledgers','qj_entities','qj_changes','qj_receipts','qj_categories','qj_accounts','qj_transactions','qj_entries','qj_budgets','qj_budget_categories','qj_rules','qj_occurrences','qj_settings'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public, anon, authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  if t='qj_ledgers' then execute 'create policy qj_owner on public.qj_ledgers for select to authenticated using (owner_id=(select auth.uid()))';
  else execute format('create policy qj_owner on public.%I for select to authenticated using (exists(select 1 from public.qj_ledgers l where l.id=ledger_id and l.owner_id=(select auth.uid())))',t); end if;
 end loop;
end $$;

create function qj_private.check_record(c jsonb) returns void language plpgsql set search_path='' as $$
declare k text; j jsonb; a text; allowed text[]; field text; value jsonb; begin
 allowed:=case c->>'kind' when 'account' then array['accounts','ledgerEntries'] when 'transaction' then array['transactions','ledgerEntries'] when 'rule' then array['recurringRules','recurringOccurrences'] when 'budget' then array['budgets'] when 'catalog' then array['categories'] when 'settings' then array['appSettings'] else array[]::text[] end;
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
   if k='budgets' then for a,value in select * from jsonb_each(j->'categoryBudgets') loop if jsonb_typeof(value)<>'string' or (value#>>'{}')!~'^(0|[1-9][0-9]{0,29})$' then raise check_violation using message='Invalid category budget'; end if; end loop; end if;
   if k='ledgerEntries' and ((c->>'kind'='account' and (j->>'transactionId' is not null or j->>'accountId' is distinct from c->>'id')) or (c->>'kind'='transaction' and (j->>'transactionId' is distinct from c->>'id' or j->>'groupId' is distinct from c->>'id'))) then raise check_violation using message='Entry belongs to another logical operation'; end if;
   if k='recurringOccurrences' and j->>'ruleId' is distinct from c->>'id' then raise check_violation using message='Occurrence belongs to another rule'; end if;
   if k in ('accounts','transactions','budgets','recurringRules') and j->>'id' is distinct from c->>'id' then raise check_violation using message='Entity root ID mismatch'; end if;
   if k='appSettings' and (j->>'key' is distinct from 'preferences' or c->>'id'<>'preferences') then raise check_violation using message='Invalid ledger settings identity'; end if;
  end loop;
 end loop;
end $$;
revoke all on function qj_private.check_record(jsonb) from public,anon,authenticated;

create function qj_private.project(p_ledger uuid) returns void language plpgsql set search_path='' as $$
begin
 -- Relational projections are rebuilt inside this database transaction, never over
 -- separate HTTP calls. Wire synchronization remains entity-delta based.
 delete from public.qj_occurrences where ledger_id=p_ledger;
 delete from public.qj_rules where ledger_id=p_ledger;
 delete from public.qj_budget_categories where ledger_id=p_ledger;
 delete from public.qj_budgets where ledger_id=p_ledger;
 delete from public.qj_entries where ledger_id=p_ledger;
 delete from public.qj_transactions where ledger_id=p_ledger;
 delete from public.qj_accounts where ledger_id=p_ledger;
 delete from public.qj_categories where ledger_id=p_ledger;
 delete from public.qj_settings where ledger_id=p_ledger;
 insert into public.qj_categories select p_ledger,j->>'id',j->>'name',j->>'type' from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'categories') j where e.ledger_id=p_ledger and e.kind='catalog';
 insert into public.qj_accounts select p_ledger,j->>'id',j->>'currency',j->>'openingEntryId',(j->>'openingBalance')::numeric,(j->>'openingBalanceDate')::date,(j->>'openingBalanceKnown')::boolean,j->>'status',j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'accounts') j where e.ledger_id=p_ledger and e.kind='account';
 insert into public.qj_transactions select p_ledger,j->>'id',j->>'accountId',j->>'currency',(j->>'amountMinor')::numeric,j->>'type',j->>'toAccountId',j->>'toCurrency',(j->>'receivedMinor')::numeric,j->>'categoryId',j->>'refundOfTransactionId',(j->>'refundSourceMinor')::numeric,j->>'refundSourceCurrency',j#>>'{fee,accountId}',j#>>'{fee,currency}',(j#>>'{fee,amountMinor}')::numeric,j#>>'{fee,mode}',(j->>'businessDate')::date,(j->>'occurredAt')::timestamptz,(j->>'deletedAt')::timestamptz,j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'transactions') j where e.ledger_id=p_ledger and e.kind='transaction';
 insert into public.qj_entries select p_ledger,j->>'id',j->>'operationId',j->>'accountId',j->>'currency',j->>'transactionId',j->>'entryRole',j->>'kind',(j->>'amountMinor')::numeric,(j->>'businessDate')::date,(j->>'occurredAt')::timestamptz,(j->>'deletedAt')::timestamptz,j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'ledgerEntries') j where e.ledger_id=p_ledger and e.kind in ('account','transaction');
 insert into public.qj_budgets select p_ledger,j->>'id',j->>'month',j->>'currency',(j->>'totalBudget')::numeric,j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'budgets') j where e.ledger_id=p_ledger and e.kind='budget';
 insert into public.qj_budget_categories select b.ledger_id,b.id,k.key,k.value::numeric from public.qj_budgets b cross join lateral jsonb_each_text(b.data->'categoryBudgets') k where b.ledger_id=p_ledger;
 insert into public.qj_rules select p_ledger,j->>'id',j->>'accountId',j->>'currency',j->>'categoryId',(j->>'expectedAmount')::numeric,j->>'frequency',(j->>'interval')::integer,(j->>'startDate')::date,(j->>'endDate')::date,(j->>'nextDueDate')::date,j->>'status',j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'recurringRules') j where e.ledger_id=p_ledger and e.kind='rule';
 insert into public.qj_occurrences select p_ledger,j->>'id',j->>'ruleId',(j->>'scheduledDate')::date,j->>'status',j->>'linkedTransactionId',j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'recurringOccurrences') j where e.ledger_id=p_ledger and e.kind='rule';
 insert into public.qj_settings select p_ledger,j->>'defaultCurrency',(j->>'assetRate')::numeric,(j->>'rateConfirmedAt')::timestamptz,j from public.qj_entities e cross join lateral jsonb_array_elements(e.body->'appSettings') j where e.ledger_id=p_ledger and e.kind='settings';

 if exists(select 1 from public.qj_accounts a left join public.qj_entries e on e.ledger_id=a.ledger_id and e.id=a.opening_entry_id where a.ledger_id=p_ledger and a.known and (e.kind is distinct from 'opening_balance' or e.account_id<>a.id or e.currency<>a.currency or e.amount<>a.opening_minor or e.business_date<>a.opening_date or e.deleted_at is not null)) then raise check_violation using message='Opening balance reference is inconsistent'; end if;
 if exists(select 1 from public.qj_entries e where e.ledger_id=p_ledger and e.kind='balance_adjustment' and e.amount is distinct from (e.data->>'actualBalanceMinor')::numeric-(e.data->>'previousBalanceMinor')::numeric) then raise check_violation using message='Adjustment amount is inconsistent'; end if;
 if exists(select 1 from public.qj_transactions t where t.ledger_id=p_ledger and ((t.tx_type='transfer' and t.amount<>t.received+case when t.fee_mode='included' then t.fee_minor else 0 end) or (t.fee_mode='included' and t.fee_account_id<>t.to_account_id) or (t.tx_type='exchange' and (t.data#>>'{exchangeRate,myrMinor}')::numeric is distinct from case when t.currency='MYR' then t.amount else t.received end) or (t.tx_type='exchange' and (t.data#>>'{exchangeRate,cnyMinor}')::numeric is distinct from case when t.currency='CNY' then t.amount else t.received end))) then raise check_violation using message='Transfer/exchange amount is inconsistent'; end if;
 if exists(select 1 from public.qj_transactions r left join public.qj_transactions p on p.ledger_id=r.ledger_id and p.id=r.refund_of where r.ledger_id=p_ledger and r.tx_type='refund' and r.deleted_at is null and (p.tx_type is distinct from 'expense' or p.deleted_at is not null or p.currency<>r.refund_currency or p.category_id is distinct from r.category_id or r.occurred_at<p.occurred_at or r.data->'statisticsRate' is distinct from p.data->'statisticsRate' or (r.currency=p.currency and r.amount<>r.refund_minor))) then raise check_violation using message='Refund reference is inconsistent'; end if;
 if exists(select 1 from public.qj_transactions r join public.qj_transactions p on p.ledger_id=r.ledger_id and p.id=r.refund_of where r.ledger_id=p_ledger and r.deleted_at is null group by r.refund_of,p.amount having sum(r.refund_minor)>p.amount) then raise check_violation using message='Refund exceeds purchase'; end if;
 if exists(
 with expected as (
  select t.id transaction_id,t.account_id,t.currency,case when t.tx_type in ('expense','transfer','exchange') then -t.amount else t.amount end amount,case when t.tx_type in ('transfer','exchange') then 'out' else 'main' end role,t.tx_type kind,t.category_id,t.business_date,t.occurred_at from public.qj_transactions t where t.ledger_id=p_ledger and t.deleted_at is null
  union all select t.id,t.to_account_id,t.to_currency,t.received,'in',t.tx_type,t.category_id,t.business_date,t.occurred_at from public.qj_transactions t where t.ledger_id=p_ledger and t.deleted_at is null and t.tx_type in ('transfer','exchange')
  union all select t.id,t.fee_account_id,t.fee_currency,-t.fee_minor,'fee','expense','expense-fee',t.business_date,t.occurred_at from public.qj_transactions t where t.ledger_id=p_ledger and t.deleted_at is null and t.fee_mode='separate'
 ), actual as (select e.transaction_id,e.account_id,e.currency,e.amount,e.role,e.kind,e.data->>'categoryId' category_id,e.business_date,e.occurred_at from public.qj_entries e where e.ledger_id=p_ledger and e.deleted_at is null and e.transaction_id is not null)
 (select * from expected except all select * from actual) union all (select * from actual except all select * from expected)
 ) then raise check_violation using message='Transaction entry group is incomplete'; end if;
 if exists(select 1 from public.qj_occurrences o left join public.qj_transactions t on t.ledger_id=o.ledger_id and t.id=o.linked_transaction_id where o.ledger_id=p_ledger and o.status='confirmed' and (t.tx_type is distinct from 'expense' or t.deleted_at is not null or t.account_id is distinct from o.data->>'actualAccountId' or t.currency is distinct from o.data->>'actualCurrency' or t.amount is distinct from (o.data->>'actualAmount')::numeric or t.business_date is distinct from (o.data->>'actualPaymentDate')::date or o.linked_transaction_id<>'recurring:'||o.id||':payment:'||(o.data->>'paymentAttempt'))) then raise check_violation using message='Recurring payment is inconsistent'; end if;
 if not exists(select 1 from public.qj_settings where ledger_id=p_ledger) then raise check_violation using message='Ledger settings missing'; end if;
 set constraints all immediate;
 set constraints all deferred;
end $$;
revoke all on function qj_private.project(uuid) from public,anon,authenticated;

create function public.qj_ensure_ledger() returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.qj_ledgers; begin
 if auth.uid() is null then raise insufficient_privilege using message='Authentication required'; end if;
 insert into public.qj_ledgers(owner_id) values(auth.uid()) on conflict(owner_id) do nothing;
 select * into l from public.qj_ledgers where owner_id=auth.uid();
 return jsonb_build_object('id',l.id,'ownerId',l.owner_id,'revision',l.revision,'schemaVersion',l.schema_version);
end $$;
create function public.qj_pull(p_ledger uuid,p_cursor bigint,p_limit integer default 50) returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.qj_ledgers; result jsonb; begin
 select * into l from public.qj_ledgers where id=p_ledger and owner_id=auth.uid();
 if l.id is null then raise insufficient_privilege using message='Ledger access denied'; end if;
 if p_cursor<0 or p_cursor>l.revision or p_limit<1 or p_limit>100 then raise check_violation using message='Invalid cursor or page size'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('revision',c.revision,'operationId',c.operation_id,'records',c.records) order by c.revision),'[]') into result from (select * from public.qj_changes where ledger_id=p_ledger and revision>p_cursor order by revision limit p_limit) c;
 return jsonb_build_object('revision',l.revision,'changes',result);
end $$;
create function public.qj_push(p_ledger uuid,p_operation uuid,p_changes jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.qj_ledgers; c jsonb; old public.qj_entities; r public.qj_receipts; records jsonb; result jsonb; h text; begin
 select * into l from public.qj_ledgers where id=p_ledger and owner_id=auth.uid() for update;
 if l.id is null then raise insufficient_privilege using message='Ledger access denied'; end if;
 if jsonb_typeof(p_changes)<>'array' or jsonb_array_length(p_changes)<1 or jsonb_array_length(p_changes)>100000 then raise check_violation using message='Invalid operation'; end if;
 h:=encode(sha256(convert_to(p_changes::text,'UTF8')),'hex');
 select * into r from public.qj_receipts where ledger_id=p_ledger and operation_id=p_operation;
 if found then if r.request_hash<>h then raise check_violation using message='Operation ID reused with different content'; end if; return r.result; end if;
 if (select count(*) from jsonb_array_elements(p_changes))<>(select count(distinct j->>'key') from jsonb_array_elements(p_changes) j) then raise check_violation using message='Duplicate entity in batch'; end if;
 for c in select * from jsonb_array_elements(p_changes) loop
  select * into old from public.qj_entities where ledger_id=p_ledger and entity_key=c->>'key';
  if coalesce(old.server_version,0)<>(c->>'baseVersion')::bigint then return jsonb_build_object('status','conflict','revision',l.revision,'records','[]'::jsonb,'message','Entity version changed'); end if;
  if old.kind='transaction' and old.body#>>'{transactions,0,deletedAt}' is not null and c#>>'{body,transactions,0,deletedAt}' is null then return jsonb_build_object('status','conflict','revision',l.revision,'records','[]'::jsonb,'message','Deleted transactions cannot be resurrected'); end if;
 end loop;
 begin
  for c in select * from jsonb_array_elements(p_changes) loop
   perform qj_private.check_record(c);
   if c->>'key' is distinct from (c->>'kind')||':'||(c->>'id') then raise check_violation using message='Invalid entity identity'; end if;
   if (c->>'kind'='account' and (c#>>'{body,accounts,0,id}' is distinct from c->>'id' or jsonb_array_length(c#>'{body,accounts}')<>1)) or (c->>'kind'='transaction' and (c#>>'{body,transactions,0,id}' is distinct from c->>'id' or jsonb_array_length(c#>'{body,transactions}')<>1)) or (c->>'kind'='budget' and c#>>'{body,budgets,0,id}' is distinct from c->>'id') or (c->>'kind'='rule' and c#>>'{body,recurringRules,0,id}' is distinct from c->>'id') then raise check_violation using message='Entity root mismatch'; end if;
   insert into public.qj_entities(ledger_id,entity_key,kind,entity_id,body,server_version) values(p_ledger,c->>'key',c->>'kind',c->>'id',c->'body',(c->>'baseVersion')::bigint+1) on conflict(ledger_id,entity_key) do update set body=excluded.body,server_version=excluded.server_version,updated_at=now();
  end loop;
  perform qj_private.project(p_ledger);
 exception when integrity_constraint_violation or data_exception then
  return jsonb_build_object('status','conflict','revision',l.revision,'records','[]'::jsonb,'message','Related financial data is inconsistent: '||sqlerrm);
 end;
 select jsonb_agg(jsonb_build_object('key',e.entity_key,'kind',e.kind,'id',e.entity_id,'body',e.body,'serverVersion',e.server_version) order by e.entity_key) into records from public.qj_entities e where e.ledger_id=p_ledger and e.entity_key in(select j->>'key' from jsonb_array_elements(p_changes) j);
 update public.qj_ledgers set revision=revision+1,updated_at=now() where id=p_ledger returning * into l;
 insert into public.qj_changes values(p_ledger,l.revision,p_operation,records,now());
 result:=jsonb_build_object('status','ok','revision',l.revision,'records',records);
 insert into public.qj_receipts values(p_ledger,p_operation,h,result,now());
 return result;
end $$;
revoke all on function public.qj_ensure_ledger(),public.qj_pull(uuid,bigint,integer),public.qj_push(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.qj_ensure_ledger(),public.qj_pull(uuid,bigint,integer),public.qj_push(uuid,uuid,jsonb) to authenticated;
commit;
