-- Skema riwayat cetak Sortir Resi (proyek Supabase: otri-resi-sorter, region ap-southeast-1).
-- Sudah diterapkan sebagai dua migrasi: riwayat_cetak, lalu simpan_riwayat_waktu_asli.
-- File ini adalah keadaan akhirnya, untuk membuat ulang database bila perlu.
--
-- Tanpa login (keputusan pemilik proyek). Tabel tertutup dari akses langsung; browser hanya
-- memanggil fungsi di bawah. Hanya menyimpan nomor resi, nomor pick, ekspedisi, jumlah, dan nama file.

create table public.riwayat_cetak (
  id text primary key check (char_length(id) between 6 and 64),
  dibuat_pada timestamptz not null default now(),
  diperbarui_pada timestamptz not null default now(),
  nomor_pick text[] not null default '{}',
  ekspedisi jsonb not null default '{}'::jsonb,
  total_resi integer not null default 0,
  total_halaman integer not null default 0,
  file jsonb not null default '[]'::jsonb,
  aksi jsonb not null default '[]'::jsonb
);

create table public.riwayat_resi (
  riwayat_id text not null references public.riwayat_cetak(id) on delete cascade,
  resi text not null check (char_length(resi) between 4 and 40),
  nomor_pick text not null default '' check (char_length(nomor_pick) <= 40),
  ekspedisi text not null default '' check (char_length(ekspedisi) <= 20),
  primary key (riwayat_id, resi)
);

create index riwayat_resi_resi_idx on public.riwayat_resi (resi);
create index riwayat_cetak_dibuat_idx on public.riwayat_cetak (dibuat_pada desc);
create index riwayat_cetak_pick_idx on public.riwayat_cetak using gin (nomor_pick);

alter table public.riwayat_cetak enable row level security;
alter table public.riwayat_resi enable row level security;
revoke all on public.riwayat_cetak, public.riwayat_resi from anon, authenticated;

-- Simpan/perbarui satu batch cetak. Resi digabung dengan yang sudah tersimpan untuk batch yang sama.
-- p_waktu: waktu klik unduh yang sebenarnya (untuk kiriman tertunda), dibatasi maksimal sekarang dan minimal 1 tahun lalu.
create function public.simpan_riwayat(p_id text, p_aksi text, p_file jsonb, p_halaman integer, p_resi jsonb, p_waktu timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t timestamptz := least(greatest(coalesce(p_waktu, now()), now() - interval '1 year'), now());
begin
  if p_id is null or char_length(p_id) not between 6 and 64 then raise exception 'id tidak valid'; end if;
  if jsonb_typeof(p_resi) <> 'array' or jsonb_array_length(p_resi) > 5000 then raise exception 'daftar resi tidak valid'; end if;
  if jsonb_typeof(p_file) <> 'array' or jsonb_array_length(p_file) > 100 then raise exception 'daftar file tidak valid'; end if;
  if char_length(coalesce(p_aksi, '')) > 60 then raise exception 'aksi terlalu panjang'; end if;

  insert into public.riwayat_cetak (id, dibuat_pada, file, total_halaman, aksi)
  values (p_id, t, p_file, greatest(coalesce(p_halaman, 0), 0),
          jsonb_build_array(jsonb_build_object('at', t, 'what', coalesce(p_aksi, 'PDF'))))
  on conflict (id) do update
    set file = excluded.file,
        total_halaman = excluded.total_halaman,
        aksi = public.riwayat_cetak.aksi || excluded.aksi,
        diperbarui_pada = now();

  insert into public.riwayat_resi (riwayat_id, resi, nomor_pick, ekspedisi)
  select p_id, left(r->>0, 40), left(coalesce(r->>1, ''), 40), left(coalesce(r->>2, ''), 20)
  from jsonb_array_elements(p_resi) r
  where char_length(coalesce(r->>0, '')) between 4 and 40
  on conflict (riwayat_id, resi) do nothing;

  update public.riwayat_cetak c set
    total_resi = s.n,
    nomor_pick = s.picks,
    ekspedisi = s.eks
  from (
    select count(*)::int n,
           coalesce(array_agg(distinct nomor_pick order by nomor_pick) filter (where nomor_pick <> ''), '{}') picks,
           coalesce((select jsonb_object_agg(ekspedisi, k) from (select ekspedisi, count(*) k from public.riwayat_resi where riwayat_id = p_id group by ekspedisi) e), '{}'::jsonb) eks
    from public.riwayat_resi where riwayat_id = p_id
  ) s
  where c.id = p_id;
end;
$$;

-- Untuk daftar resi yang sedang dimuat: kapan terakhir dicetak (di luar batch saat ini).
create function public.cek_resi(p_resi text[], p_kecuali text default null)
returns table (resi text, riwayat_id text, dibuat_pada timestamptz, nomor_pick text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (r.resi) r.resi, r.riwayat_id, c.dibuat_pada, r.nomor_pick
  from public.riwayat_resi r
  join public.riwayat_cetak c on c.id = r.riwayat_id
  where r.resi = any (p_resi[1:5000])
    and (p_kecuali is null or r.riwayat_id <> p_kecuali)
  order by r.resi, c.dibuat_pada desc;
$$;

-- Daftar riwayat terbaru, bisa dicari berdasarkan nomor resi, nomor pick, atau nama file.
create function public.daftar_riwayat(p_cari text default null, p_batas integer default 100)
returns table (id text, dibuat_pada timestamptz, nomor_pick text[], ekspedisi jsonb, total_resi integer,
               total_halaman integer, file jsonb, aksi jsonb, resi_cocok text)
language sql
stable
security definer
set search_path = ''
as $$
  with q as (select nullif(upper(trim(coalesce(p_cari, ''))), '') as cari)
  select c.id, c.dibuat_pada, c.nomor_pick, c.ekspedisi, c.total_resi, c.total_halaman, c.file, c.aksi,
         (select r.resi from public.riwayat_resi r, q
           where q.cari is not null and r.riwayat_id = c.id and upper(r.resi) like '%' || q.cari || '%' limit 1) as resi_cocok
  from public.riwayat_cetak c, q
  where q.cari is null
     or exists (select 1 from public.riwayat_resi r where r.riwayat_id = c.id and upper(r.resi) like '%' || q.cari || '%')
     or exists (select 1 from unnest(c.nomor_pick) p where upper(p) like '%' || q.cari || '%')
     or upper(c.file::text) like '%' || q.cari || '%'
  order by c.dibuat_pada desc
  limit least(greatest(coalesce(p_batas, 100), 1), 200);
$$;

-- Isi resi satu catatan (dibuka saat catatan diklik).
create function public.resi_riwayat(p_id text)
returns table (resi text, nomor_pick text, ekspedisi text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.resi, r.nomor_pick, r.ekspedisi from public.riwayat_resi r where r.riwayat_id = p_id order by r.ekspedisi, r.nomor_pick, r.resi;
$$;

-- Hapus satu catatan, atau semua jika p_id null.
create function public.hapus_riwayat(p_id text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  if p_id is null then
    delete from public.riwayat_cetak where true;
  else
    delete from public.riwayat_cetak where id = p_id;
  end if;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.simpan_riwayat(text, text, jsonb, integer, jsonb, timestamptz) from public;
revoke all on function public.cek_resi(text[], text) from public;
revoke all on function public.daftar_riwayat(text, integer) from public;
revoke all on function public.resi_riwayat(text) from public;
revoke all on function public.hapus_riwayat(text) from public;
grant execute on function public.simpan_riwayat(text, text, jsonb, integer, jsonb, timestamptz) to anon, authenticated;
grant execute on function public.cek_resi(text[], text) to anon, authenticated;
grant execute on function public.daftar_riwayat(text, integer) to anon, authenticated;
grant execute on function public.resi_riwayat(text) to anon, authenticated;
grant execute on function public.hapus_riwayat(text) to anon, authenticated;
