-- =====================================================================
-- Portal Dulces & Cariñosas — 0002: permisos, RLS y políticas
-- Regla de oro: anon y authenticated parten SIN permisos; se concede lo mínimo.
-- =====================================================================

-- ---------- 1. Partir de cero ----------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public, private from public, anon, authenticated;
alter default privileges in schema public  revoke all on tables    from anon, authenticated;
alter default privileges in schema public  revoke all on sequences from anon, authenticated;
alter default privileges in schema public  revoke all on functions from public, anon, authenticated;
alter default privileges in schema private revoke all on functions from public, anon, authenticated;

grant usage on schema public, private to anon, authenticated, service_role;
grant execute on all functions in schema private to anon, authenticated, service_role;

-- Límite de tiempo por consulta: frena consultas pesadas usadas para extraer datos.
alter role anon          set statement_timeout = '8s';
alter role authenticated set statement_timeout = '15s';

-- ---------- 2. RLS activado en TODAS las tablas ----------
do $$
declare t record;
begin
    for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table public.%I enable row level security', t.tablename);
    end loop;
end $$;

-- ---------- 3. Helpers adicionales ----------
create function private.listing_readable(p_profile uuid, p_est uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select case
        when p_profile is not null then private.profile_is_public(p_profile) or private.owns_profile(p_profile) or private.is_staff()
        when p_est is not null then private.establishment_is_public(p_est) or private.owns_establishment(p_est) or private.is_staff()
        else false end;
$$;

create function private.listing_owned(p_profile uuid, p_est uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select case
        when p_profile is not null then private.owns_profile(p_profile)
        when p_est is not null then private.owns_establishment(p_est)
        else false end;
$$;

create function private.listing_public(p_profile uuid, p_est uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select case
        when p_profile is not null then private.profile_is_public(p_profile)
        when p_est is not null then private.establishment_is_public(p_est)
        else false end;
$$;

create function private.service_readable(p_service uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.services s where s.id = p_service
                   and private.listing_readable(s.profile_id, s.establishment_id));
$$;

create function private.service_owned(p_service uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.services s where s.id = p_service
                   and private.listing_owned(s.profile_id, s.establishment_id));
$$;

grant execute on all functions in schema private to anon, authenticated, service_role;

-- Un solo trámite de verificación pendiente por persona (evita saturar la cola).
create unique index verification_one_pending_idx on public.verification_requests (user_id) where status = 'pending';

-- Una reseña editada vuelve a moderación.
create function private.remoderate_review() returns trigger
language plpgsql set search_path = '' as $$
begin
    if new.rating is distinct from old.rating or new.comment is distinct from old.comment then
        new.status := 'pending';
    end if;
    return new;
end $$;
create trigger reviews_remoderate before update on public.reviews
    for each row execute function private.remoderate_review();

-- ---------- 4. Catálogos públicos ----------
grant select on public.regions, public.communes to anon, authenticated;
create policy regions_read  on public.regions  for select to anon, authenticated using (true);
create policy communes_read on public.communes for select to anon, authenticated using (true);

grant select on public.categories to anon, authenticated;
grant insert, update, delete on public.categories to authenticated;
create policy categories_read  on public.categories for select to anon, authenticated using (is_active or private.is_staff());
create policy categories_admin on public.categories for all to authenticated using (private.is_admin()) with check (private.is_admin());

grant select on public.plans to anon, authenticated;
grant insert, update, delete on public.plans to authenticated;
create policy plans_read  on public.plans for select to anon, authenticated using (is_active or private.is_admin());
create policy plans_admin on public.plans for all to authenticated using (private.is_admin()) with check (private.is_admin());

grant select on public.site_settings to anon, authenticated;
grant update (watermark_active, watermark_text, watermark_position, watermark_size, watermark_opacity, updated_by)
    on public.site_settings to authenticated;
create policy settings_read  on public.site_settings for select to anon, authenticated using (true);
create policy settings_admin on public.site_settings for update to authenticated
    using (private.is_admin()) with check (private.is_admin());

-- ---------- 5. Cuentas ----------
grant select (id, username, display_name, is_suspended, age_confirmed_at, created_at) on public.users to authenticated;
grant update (display_name, age_confirmed_at) on public.users to authenticated;
create policy users_read   on public.users for select to authenticated using (id = auth.uid() or private.is_staff());
create policy users_update on public.users for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

grant select on public.user_roles to authenticated;                     -- escribir solo con admin_grant_role()
create policy roles_read on public.user_roles for select to authenticated using (user_id = auth.uid() or private.is_staff());

-- ---------- 6. Ubicaciones ----------
grant select (id, region_id, commune_id, commercial_address) on public.locations to anon, authenticated;
create policy locations_read on public.locations for select to anon, authenticated
    using (private.location_is_public(id) or private.location_is_mine(id) or private.is_staff());

-- ---------- 7. Fichas ----------
-- anon: solo columnas públicas; authenticated: todas (los datos privados viven en listing_contacts).
grant select (id, alias, category_id, description, age, measures, products, schedule, attention, location_id,
              social, verified, featured_until, updated_at, created_at)
    on public.individual_profiles to anon;
grant select on public.individual_profiles to authenticated;
grant insert (user_id, alias, category_id, description, age, measures, products, schedule, attention,
              location_id, social, is_active, ownership_declared_at) on public.individual_profiles to authenticated;
grant update (alias, category_id, description, age, measures, products, schedule, attention,
              location_id, social, is_active, ownership_declared_at) on public.individual_profiles to authenticated;
grant delete on public.individual_profiles to authenticated;

create policy profiles_public on public.individual_profiles for select to anon, authenticated
    using (status = 'approved' and is_active and private.owner_visible(user_id));
create policy profiles_owner  on public.individual_profiles for select to authenticated using (user_id = auth.uid());
create policy profiles_staff  on public.individual_profiles for select to authenticated using (private.is_staff());
create policy profiles_insert on public.individual_profiles for insert to authenticated
    with check (user_id = auth.uid() and not private.is_suspended()
                and (private.has_role('model') or private.has_role('professional')));
create policy profiles_update on public.individual_profiles for update to authenticated
    using (user_id = auth.uid() and status <> 'suspended' and not private.is_suspended())
    with check (user_id = auth.uid());
create policy profiles_delete on public.individual_profiles for delete to authenticated
    using (user_id = auth.uid() or private.is_admin());

grant select (id, name, category_id, description, products, schedule, attention, promo, social, location_id,
              verified, featured_until, updated_at, created_at)
    on public.establishments to anon;
grant select on public.establishments to authenticated;
grant insert (owner_id, name, category_id, description, products, schedule, attention, promo, social,
              location_id, is_active, ownership_declared_at) on public.establishments to authenticated;
grant update (name, category_id, description, products, schedule, attention, promo, social,
              location_id, is_active, ownership_declared_at) on public.establishments to authenticated;
grant delete on public.establishments to authenticated;

create policy est_public on public.establishments for select to anon, authenticated
    using (status = 'approved' and is_active and private.owner_visible(owner_id));
create policy est_owner  on public.establishments for select to authenticated using (owner_id = auth.uid());
create policy est_staff  on public.establishments for select to authenticated using (private.is_staff());
create policy est_insert on public.establishments for insert to authenticated
    with check (owner_id = auth.uid() and not private.is_suspended() and private.has_role('establishment'));
create policy est_update on public.establishments for update to authenticated
    using (owner_id = auth.uid() and status <> 'suspended' and not private.is_suspended())
    with check (owner_id = auth.uid());
create policy est_delete on public.establishments for delete to authenticated
    using (owner_id = auth.uid() or private.is_admin());

-- Contacto privado (solo dueño y administrador; el público usa reveal_contact)
grant select, insert, update, delete on public.listing_contacts to authenticated;
create policy contacts_owner on public.listing_contacts for all to authenticated
    using (private.listing_owned(profile_id, establishment_id))
    with check (private.listing_owned(profile_id, establishment_id) and not private.is_suspended());
create policy contacts_admin on public.listing_contacts for select to authenticated using (private.is_admin());

-- Equipo del local (la profesional debe confirmar)
grant select (establishment_id, profile_id, role_label) on public.establishment_members to anon;
grant select on public.establishment_members to authenticated;
grant insert (establishment_id, profile_id, role_label) on public.establishment_members to authenticated;
grant update (role_label) on public.establishment_members to authenticated;
grant delete on public.establishment_members to authenticated;
create policy members_public on public.establishment_members for select to anon, authenticated
    using (confirmed_at is not null and private.establishment_is_public(establishment_id) and private.profile_is_public(profile_id));
create policy members_involved on public.establishment_members for select to authenticated
    using (private.owns_establishment(establishment_id) or private.owns_profile(profile_id));
create policy members_insert on public.establishment_members for insert to authenticated
    with check (private.owns_establishment(establishment_id) and not private.is_suspended());
create policy members_update on public.establishment_members for update to authenticated
    using (private.owns_establishment(establishment_id)) with check (private.owns_establishment(establishment_id));
create policy members_delete on public.establishment_members for delete to authenticated
    using (private.owns_establishment(establishment_id) or private.owns_profile(profile_id));

-- ---------- 8. Servicios, tarifas, disponibilidad ----------
grant select on public.services, public.service_prices, public.availability to anon, authenticated;

grant insert (profile_id, establishment_id, name, duration_minutes, sort) on public.services to authenticated;
grant update (name, duration_minutes, sort) on public.services to authenticated;
grant delete on public.services to authenticated;
create policy services_read  on public.services for select to anon, authenticated using (private.listing_readable(profile_id, establishment_id));
create policy services_write on public.services for all to authenticated
    using (private.listing_owned(profile_id, establishment_id))
    with check (private.listing_owned(profile_id, establishment_id) and not private.is_suspended());

grant insert (service_id, amount_clp, label) on public.service_prices to authenticated;
grant update (amount_clp, label) on public.service_prices to authenticated;
grant delete on public.service_prices to authenticated;
create policy prices_read  on public.service_prices for select to anon, authenticated using (private.service_readable(service_id));
create policy prices_write on public.service_prices for all to authenticated
    using (private.service_owned(service_id))
    with check (private.service_owned(service_id) and not private.is_suspended());

grant insert (profile_id, establishment_id, weekday, opens, closes, is_closed) on public.availability to authenticated;
grant update (weekday, opens, closes, is_closed) on public.availability to authenticated;
grant delete on public.availability to authenticated;
create policy avail_read  on public.availability for select to anon, authenticated using (private.listing_readable(profile_id, establishment_id));
create policy avail_write on public.availability for all to authenticated
    using (private.listing_owned(profile_id, establishment_id))
    with check (private.listing_owned(profile_id, establishment_id) and not private.is_suspended());

-- ---------- 9. Galería (original_path NUNCA se expone a lectura) ----------
grant select (id, profile_id, establishment_id, kind, public_path, mime, byte_size, position, created_at)
    on public.galleries to anon, authenticated;
grant insert (profile_id, establishment_id, kind, original_path, public_path, mime, byte_size, position)
    on public.galleries to authenticated;
grant update (public_path, position) on public.galleries to authenticated;
grant delete on public.galleries to authenticated;
create policy gal_read  on public.galleries for select to anon, authenticated using (private.listing_readable(profile_id, establishment_id));
create policy gal_write on public.galleries for all to authenticated
    using (private.listing_owned(profile_id, establishment_id))
    with check (private.listing_owned(profile_id, establishment_id) and not private.is_suspended());

-- ---------- 10. Planes y pagos: solo lectura propia (las escrituras las hace el servidor) ----------
grant select on public.subscriptions, public.payments to authenticated;
create policy subs_read on public.subscriptions for select to authenticated using (user_id = auth.uid() or private.is_admin());
create policy pay_read  on public.payments      for select to authenticated using (user_id = auth.uid() or private.is_admin());

-- ---------- 11. Verificación de identidad (documentos en bucket privado) ----------
grant select on public.verification_requests to authenticated;
grant insert (user_id, id_document_path, selfie_path) on public.verification_requests to authenticated;
create policy ver_read on public.verification_requests for select to authenticated using (user_id = auth.uid() or private.is_staff());
create policy ver_insert on public.verification_requests for insert to authenticated
    with check (user_id = auth.uid() and not private.is_suspended());

-- ---------- 12. Denuncias ----------
grant select on public.reports to authenticated;
grant insert (reporter_id, profile_id, establishment_id, reason, details) on public.reports to authenticated;
grant update (status, handled_by, handled_at, resolution) on public.reports to authenticated;
create policy rep_read on public.reports for select to authenticated using (reporter_id = auth.uid() or private.is_staff());
create policy rep_insert on public.reports for insert to authenticated
    with check (reporter_id = auth.uid() and not private.is_suspended());
create policy rep_update on public.reports for update to authenticated
    using (private.is_staff()) with check (private.is_staff());

-- ---------- 13. Reseñas (nacen 'pending'; el autor no puede aprobarlas) ----------
grant select on public.reviews to anon, authenticated;
grant insert (author_id, profile_id, establishment_id, rating, comment) on public.reviews to authenticated;
grant update (rating, comment, status) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;
create policy rev_read on public.reviews for select to anon, authenticated
    using (status = 'approved' or author_id = auth.uid() or private.is_staff());
create policy rev_insert on public.reviews for insert to authenticated
    with check (author_id = auth.uid() and not private.is_suspended()
                and not private.listing_owned(profile_id, establishment_id)
                and private.listing_public(profile_id, establishment_id));
create policy rev_update_own on public.reviews for update to authenticated
    using (author_id = auth.uid()) with check (author_id = auth.uid() and status = 'pending');
create policy rev_update_staff on public.reviews for update to authenticated
    using (private.is_staff()) with check (private.is_staff());
create policy rev_delete on public.reviews for delete to authenticated
    using (author_id = auth.uid() or private.is_staff());

-- ---------- 14. Publicidad y favoritos ----------
grant select on public.advertisements to anon, authenticated;
grant insert, update, delete on public.advertisements to authenticated;
create policy ads_read on public.advertisements for select to anon, authenticated
    using ((is_active and now() between starts_at and ends_at and private.listing_public(profile_id, establishment_id)) or private.is_admin());
create policy ads_admin on public.advertisements for all to authenticated
    using (private.is_admin()) with check (private.is_admin());

grant select, insert, delete on public.favorites to authenticated;
create policy fav_own on public.favorites for all to authenticated
    using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- 15. Mensajes de "Contáctanos": SOLO el servidor escribe; el personal lee ----------
grant select on public.contact_requests to authenticated;
grant update (status, handled_by, handled_at) on public.contact_requests to authenticated;
create policy cr_read on public.contact_requests for select to authenticated using (private.is_staff());
create policy cr_update on public.contact_requests for update to authenticated
    using (private.is_staff()) with check (private.is_staff());
grant select, insert, update on public.contact_requests to service_role;
grant select, insert, delete on public.reveal_log to service_role;

-- ---------- 16. Auditoría: solo lectura para admin ----------
grant select on public.audit_logs to authenticated;
create policy audit_read on public.audit_logs for select to authenticated using (private.is_admin());

-- reveal_log: sin políticas => nadie con anon/authenticated puede leerla ni escribirla.

-- ---------- 17. Funciones RPC expuestas ----------
grant execute on function public.reveal_contact(text, uuid)  to anon, authenticated;
grant execute on function public.register_view(text, uuid)   to anon, authenticated;
grant execute on function public.get_or_create_location(smallint, smallint, text) to authenticated;
grant execute on function public.submit_listing(text, uuid)  to authenticated;
grant execute on function public.staff_review_listing(text, uuid, public.listing_status, text) to authenticated;
grant execute on function public.staff_review_verification(uuid, public.verification_status, text) to authenticated;
grant execute on function public.admin_set_suspended(uuid, boolean) to authenticated;
grant execute on function public.admin_grant_role(uuid, public.app_role) to authenticated;
grant execute on function public.admin_revoke_role(uuid, public.app_role) to authenticated;
