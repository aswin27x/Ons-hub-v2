create table if not exists public.flipkart_pnl_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  import_job_id uuid not null unique references public.import_jobs(id) on delete cascade,
  file_sha256 text not null,
  period_start date,
  period_end date,
  summary jsonb not null default '{}'::jsonb,
  sku_rows jsonb not null default '[]'::jsonb,
  order_rows jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, file_sha256)
);

alter table public.flipkart_pnl_reports enable row level security;
create policy "workspace members manage Flipkart P&L reports"
  on public.flipkart_pnl_reports for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
grant select, insert, update, delete on public.flipkart_pnl_reports to authenticated;

