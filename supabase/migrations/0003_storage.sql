-- =====================================================================
-- Portal Dulces & Cariñosas — 0003: almacenamiento (Supabase Storage)
-- Convención de rutas:  <user_id>/<archivo>   (la primera carpeta es el dueño)
--   media-original : fotos originales SIN sello  -> PRIVADO
--   media-public   : copias con sello de agua    -> público (lo que ve la vitrina)
--   verification   : cédula y selfie             -> PRIVADO, solo personal autorizado
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('media-original', 'media-original', false, 10485760, array['image/jpeg','image/png','image/webp']),
  ('media-public',   'media-public',   true,  5242880,  array['image/jpeg','image/webp']),
  ('verification',   'verification',   false, 8388608,  array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public,
    file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- media-original: solo el dueño (y el personal para moderar)
create policy mo_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'media-original' and (storage.foldername(name))[1] = auth.uid()::text and not private.is_suspended());
create policy mo_select on storage.objects for select to authenticated
    using (bucket_id = 'media-original' and ((storage.foldername(name))[1] = auth.uid()::text or private.is_staff()));
create policy mo_delete on storage.objects for delete to authenticated
    using (bucket_id = 'media-original' and (storage.foldername(name))[1] = auth.uid()::text);

-- media-public: lectura abierta (bucket público); escritura solo en la carpeta propia
create policy mp_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'media-public' and (storage.foldername(name))[1] = auth.uid()::text and not private.is_suspended());
create policy mp_delete on storage.objects for delete to authenticated
    using (bucket_id = 'media-public' and ((storage.foldername(name))[1] = auth.uid()::text or private.is_staff()));

-- verification: subir y ver lo propio; el personal revisa; NADIE borra desde el cliente (purga con service_role)
create policy ver_obj_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'verification' and (storage.foldername(name))[1] = auth.uid()::text and not private.is_suspended());
create policy ver_obj_select on storage.objects for select to authenticated
    using (bucket_id = 'verification' and ((storage.foldername(name))[1] = auth.uid()::text or private.is_staff()));
