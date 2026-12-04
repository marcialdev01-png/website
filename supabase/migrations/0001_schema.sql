-- =====================================================================
-- Portal Dulces & Cariñosas — 0001: esquema (tablas, restricciones, triggers)
-- Motor: PostgreSQL 15+ (diseñado para Supabase). Orden: 0001 → 0002 → 0003 → 0004.
-- Principios: datos mínimos, nada de datos de tarjetas, contacto privado separado
-- de la ficha pública, documentos de identidad solo como RUTAS a un bucket privado.
-- =====================================================================

create schema if not exists extensions;
create schema if not exists private;      -- funciones auxiliares: NO expuestas por la API (solo 'public' lo está)
create extension if not exists pgcrypto with schema extensions;

-- ---------- Tipos ----------
create type public.app_role           as enum ('admin','moderator','model','professional','establishment','user');
create type public.listing_status     as enum ('draft','pending','approved','rejected','suspended');
create type public.verification_status as enum ('pending','verified','rejected');
create type public.attention_type     as enum ('hoteles','depto','domicilio','local');
create type public.media_kind         as enum ('photo','video');
create type public.subscription_status as enum ('pending_payment','active','expired','cancelled');
create type public.payment_status     as enum ('pending','paid','failed','refunded');
create type public.report_status      as enum ('open','reviewing','resolved','dismissed');
create type public.report_reason      as enum ('minor','no_consent','stolen_photos','trafficking','illegal','fake','spam','other');
create type public.review_status      as enum ('pending','approved','rejected');
create type public.contact_kind       as enum ('modelo','local');
create type public.contact_status     as enum ('new','read','answered','spam');

-- ---------- Geografía de Chile ----------
create table public.regions (
    id    smallint primary key,
    code  text not null unique,
    name  text not null unique,
    sort  smallint not null
);

create table public.communes (
    id        smallint generated always as identity primary key,
    region_id smallint not null references public.regions(id),
    name      text not null,
    unique (region_id, name),
    unique (id, region_id)                      -- permite la clave foránea compuesta de locations
);
create index communes_region_idx on public.communes (region_id);

-- ---------- Cuentas y roles ----------
-- public.users extiende a auth.users (Supabase Auth guarda la contraseña con bcrypt).
create table public.users (
    id               uuid primary key references auth.users(id) on delete cascade,
    username         text not null constraint username_format check (username ~ '^[a-z0-9._-]{3,30}$'),
    display_name     text not null check (char_length(display_name) between 1 and 60),
    is_suspended     boolean not null default false,
    age_confirmed_at timestamptz,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
create unique index users_username_key on public.users (username);

create table public.user_roles (
    user_id    uuid not null references public.users(id) on delete cascade,
    role       public.app_role not null,
    granted_by uuid references public.users(id) on delete set null,
    granted_at timestamptz not null default now(),
    primary key (user_id, role)
);

-- ---------- Catálogos administrables ----------
create table public.categories (
    id         smallint generated always as identity primary key,
    slug       text not null unique check (slug ~ '^[a-z0-9-]+$'),
    name       text not null unique check (char_length(name) between 1 and 40),
    applies_to text[] not null default '{modelo,local}',
    sort       smallint not null default 0,
    is_active  boolean not null default true
);

create table public.plans (
    id            smallint generated always as identity primary key,
    code          text not null unique check (code ~ '^[a-z0-9_-]+$'),
    name          text not null check (char_length(name) between 1 and 40),
    audience      text not null check (audience in ('individual','establishment')),
    price_clp     integer not null check (price_clp >= 0),
    duration_days integer not null check (duration_days > 0),
    max_photos    smallint not null check (max_photos between 0 and 50),
    max_videos    smallint not null default 0 check (max_videos between 0 and 10),
    is_featured   boolean not null default false,
    stats_level   smallint not null default 0 check (stats_level between 0 and 2),
    is_active     boolean not null default true
);

-- ---------- Ubicaciones (compartidas; la dirección exacta nunca es residencial) ----------
create table public.locations (
    id                 uuid primary key default gen_random_uuid(),
    region_id          smallint not null,
    commune_id         smallint not null,
    commercial_address text check (char_length(commercial_address) <= 160),   -- solo establecimientos
    created_at         timestamptz not null default now(),
    foreign key (commune_id, region_id) references public.communes (id, region_id)
);
create unique index locations_unique_idx
    on public.locations (region_id, commune_id, coalesce(commercial_address, ''));

-- ---------- Fichas públicas ----------
create table public.individual_profiles (
    id                    uuid primary key default gen_random_uuid(),
    user_id               uuid not null unique references public.users(id) on delete cascade,
    alias                 text not null check (char_length(alias) between 1 and 60),
    category_id           smallint not null references public.categories(id),
    description           text not null check (char_length(description) between 1 and 400),
    age                   smallint not null check (age between 18 and 99),
    measures              text check (char_length(measures) <= 30),
    products              text check (char_length(products) <= 120),
    schedule              text not null check (char_length(schedule) between 1 and 80),
    attention             public.attention_type[] not null check (cardinality(attention) >= 1),
    location_id           uuid not null references public.locations(id),
    social                jsonb not null default '{}'::jsonb check (jsonb_typeof(social) = 'object' and pg_column_size(social) < 2048),
    status                public.listing_status not null default 'draft',
    is_active             boolean not null default true,
    verified              boolean not null default false,          -- solo el flujo de verificación lo cambia
    ownership_declared_at timestamptz,                             -- titularidad de fotos + consentimiento + mayoría de edad
    rejection_reason      text check (char_length(rejection_reason) <= 300),
    featured_until        timestamptz,
    view_count            integer not null default 0 check (view_count >= 0),
    created_at            timestamptz not null default now(),
    updated_at            timestamptz not null default now(),
    constraint declared_before_review check (status = 'draft' or ownership_declared_at is not null)
);
create index individual_profiles_public_idx on public.individual_profiles (status, is_active, category_id, location_id);

create table public.establishments (
    id                    uuid primary key default gen_random_uuid(),
    owner_id              uuid not null unique references public.users(id) on delete cascade,
    name                  text not null check (char_length(name) between 1 and 60),
    category_id           smallint not null references public.categories(id),
    description           text not null check (char_length(description) between 1 and 400),
    products              text check (char_length(products) <= 120),
    schedule              text not null check (char_length(schedule) between 1 and 80),
    attention             public.attention_type[] not null check (cardinality(attention) >= 1),
    promo                 text check (char_length(promo) <= 120),
    social                jsonb not null default '{}'::jsonb check (jsonb_typeof(social) = 'object' and pg_column_size(social) < 2048),
    location_id           uuid not null references public.locations(id),
    status                public.listing_status not null default 'draft',
    is_active             boolean not null default true,
    verified              boolean not null default false,
    ownership_declared_at timestamptz,
    rejection_reason      text check (char_length(rejection_reason) <= 300),
    featured_until        timestamptz,
    view_count            integer not null default 0 check (view_count >= 0),
    created_at            timestamptz not null default now(),
    updated_at            timestamptz not null default now(),
    constraint declared_before_review check (status = 'draft' or ownership_declared_at is not null)
);
create index establishments_public_idx on public.establishments (status, is_active, category_id, location_id);

-- Un local puede asociar profesionales; la profesional debe CONFIRMAR (consentimiento).
create table public.establishment_members (
    establishment_id uuid not null references public.establishments(id) on delete cascade,
    profile_id       uuid not null references public.individual_profiles(id) on delete cascade,
    role_label       text check (char_length(role_label) <= 40),
    confirmed_at     timestamptz,
    added_at         timestamptz not null default now(),
    primary key (establishment_id, profile_id)
);

-- Datos de contacto PRIVADOS: no se leen por la API pública (se entregan con reveal_contact).
create table public.listing_contacts (
    id               uuid primary key default gen_random_uuid(),
    profile_id       uuid unique references public.individual_profiles(id) on delete cascade,
    establishment_id uuid unique references public.establishments(id) on delete cascade,
    whatsapp         text not null check (whatsapp ~ '^569[0-9]{8}$'),
    phone            text check (phone ~ '^\+?[0-9]{8,15}$'),
    updated_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null))
);

-- ---------- Servicios, tarifas, galería, disponibilidad ----------
create table public.services (
    id               uuid primary key default gen_random_uuid(),
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    name             text not null check (char_length(name) between 1 and 60),
    duration_minutes smallint check (duration_minutes between 5 and 1440),
    sort             smallint not null default 0,
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null))
);
create index services_profile_idx on public.services (profile_id);
create index services_establishment_idx on public.services (establishment_id);

create table public.service_prices (
    id         uuid primary key default gen_random_uuid(),
    service_id uuid not null references public.services(id) on delete cascade,
    amount_clp integer not null check (amount_clp between 0 and 10000000),
    label      text check (char_length(label) <= 40),
    created_at timestamptz not null default now()
);
create index service_prices_service_idx on public.service_prices (service_id);

create table public.galleries (
    id               uuid primary key default gen_random_uuid(),
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    kind             public.media_kind not null default 'photo',
    original_path    text not null check (char_length(original_path) <= 300),   -- bucket PRIVADO media-original
    public_path      text check (char_length(public_path) <= 300),              -- bucket público media-public (con sello)
    mime             text not null check (mime in ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
    byte_size        integer not null check (byte_size between 1 and 26214400),
    position         smallint not null default 0 check (position between 0 and 20),
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null)),
    check ((kind = 'photo' and mime like 'image/%') or (kind = 'video' and mime like 'video/%'))
);
create index galleries_profile_idx on public.galleries (profile_id);
create index galleries_establishment_idx on public.galleries (establishment_id);

create table public.availability (
    id               uuid primary key default gen_random_uuid(),
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    weekday          smallint not null check (weekday between 0 and 6),
    opens            time,
    closes           time,
    is_closed        boolean not null default false,
    check ((profile_id is null) <> (establishment_id is null)),
    check (is_closed or (opens is not null and closes is not null))
);
create unique index availability_profile_day_idx on public.availability (profile_id, weekday) where profile_id is not null;
create unique index availability_est_day_idx on public.availability (establishment_id, weekday) where establishment_id is not null;

-- ---------- Planes, suscripciones y pagos (sin datos de tarjetas) ----------
create table public.subscriptions (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid not null references public.users(id) on delete cascade,
    plan_id    smallint not null references public.plans(id),
    status     public.subscription_status not null default 'pending_payment',
    starts_at  timestamptz,
    ends_at    timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create unique index subscriptions_one_active_idx on public.subscriptions (user_id) where status = 'active';
create index subscriptions_user_idx on public.subscriptions (user_id);

create table public.payments (
    id              uuid primary key default gen_random_uuid(),
    subscription_id uuid not null references public.subscriptions(id),
    user_id         uuid not null references public.users(id),
    provider        text not null check (provider in ('flow','webpay','mercadopago','manual')),
    provider_ref    text,                                  -- referencia de la pasarela; JAMÁS datos de tarjeta
    amount_clp      integer not null check (amount_clp >= 0),
    currency        text not null default 'CLP' check (currency = 'CLP'),
    status          public.payment_status not null default 'pending',
    paid_at         timestamptz,
    created_at      timestamptz not null default now(),
    unique (provider, provider_ref)
);
create index payments_user_idx on public.payments (user_id);

-- ---------- Verificación, denuncias, reseñas, publicidad, favoritos ----------
create table public.verification_requests (
    id                 uuid primary key default gen_random_uuid(),
    user_id            uuid not null references public.users(id) on delete cascade,
    id_document_path   text not null check (char_length(id_document_path) <= 300),  -- bucket PRIVADO verification
    selfie_path        text not null check (char_length(selfie_path) <= 300),
    status             public.verification_status not null default 'pending',
    reviewed_by        uuid references public.users(id) on delete set null,
    reviewed_at        timestamptz,
    reject_reason      text check (char_length(reject_reason) <= 300),
    purge_after        timestamptz,                         -- los archivos se eliminan al vencer (minimización de datos)
    created_at         timestamptz not null default now()
);
create index verification_requests_user_idx on public.verification_requests (user_id);
create index verification_requests_pending_idx on public.verification_requests (status) where status = 'pending';

create table public.reports (
    id               uuid primary key default gen_random_uuid(),
    reporter_id      uuid references public.users(id) on delete set null,
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    reason           public.report_reason not null,
    details          text check (char_length(details) <= 1000),
    status           public.report_status not null default 'open',
    handled_by       uuid references public.users(id) on delete set null,
    handled_at       timestamptz,
    resolution       text check (char_length(resolution) <= 500),
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null))
);
create index reports_status_idx on public.reports (status, created_at);

create table public.reviews (
    id               uuid primary key default gen_random_uuid(),
    author_id        uuid not null references public.users(id) on delete cascade,
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    rating           smallint not null check (rating between 1 and 5),
    comment          text check (char_length(comment) <= 500),
    status           public.review_status not null default 'pending',
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null)),
    unique (author_id, profile_id),
    unique (author_id, establishment_id)
);

create table public.advertisements (
    id               uuid primary key default gen_random_uuid(),
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    placement        text not null check (placement in ('destacado','banner','promocion')),
    starts_at        timestamptz not null,
    ends_at          timestamptz not null,
    priority         smallint not null default 0,
    is_active        boolean not null default true,
    created_by       uuid references public.users(id) on delete set null,
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null)),
    check (ends_at > starts_at)
);

create table public.favorites (
    user_id          uuid not null references public.users(id) on delete cascade,
    profile_id       uuid references public.individual_profiles(id) on delete cascade,
    establishment_id uuid references public.establishments(id) on delete cascade,
    created_at       timestamptz not null default now(),
    check ((profile_id is null) <> (establishment_id is null))
);
create unique index favorites_profile_idx on public.favorites (user_id, profile_id) where profile_id is not null;
create unique index favorites_est_idx on public.favorites (user_id, establishment_id) where establishment_id is not null;

-- ---------- Formulario "Contáctanos" (lo escribe solo la función de servidor) ----------
create table public.contact_requests (
    id           uuid primary key default gen_random_uuid(),
    kind         public.contact_kind not null,
    name         text not null check (char_length(name) between 1 and 60),
    region_id    smallint not null,
    commune_id   smallint not null,
    description  text not null check (char_length(description) between 1 and 600),
    pricing      text not null check (char_length(pricing) between 1 and 400),
    whatsapp     text not null check (whatsapp ~ '^569[0-9]{8}$'),
    email        text not null check (char_length(email) <= 120 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    consent_at   timestamptz not null,
    ip_hash      text check (char_length(ip_hash) <= 64),         -- hash con sal secreta; nunca la IP
    status       public.contact_status not null default 'new',
    email_status text not null default 'pending' check (email_status in ('pending','sent','failed')),
    handled_by   uuid references public.users(id) on delete set null,
    handled_at   timestamptz,
    created_at   timestamptz not null default now(),
    foreign key (commune_id, region_id) references public.communes (id, region_id)
);
create index contact_requests_status_idx on public.contact_requests (status, created_at desc);
create index contact_requests_iphash_idx on public.contact_requests (ip_hash, created_at);

-- ---------- Auditoría (solo se agrega; no se edita ni se borra) ----------
create table public.audit_logs (
    id         bigint generated always as identity primary key,
    actor_id   uuid,                                            -- sin FK: el registro sobrevive a la cuenta
    action     text not null check (char_length(action) <= 80),
    entity     text not null check (char_length(entity) <= 60),
    entity_id  text,
    data       jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_entity_idx on public.audit_logs (entity, entity_id);

-- ---------- Configuración del sitio (sello de agua) y control de abuso ----------
create table public.site_settings (
    id                 boolean primary key default true check (id),     -- una sola fila
    watermark_active   boolean not null default false,
    watermark_text     text not null default 'Dulces & Cariñosas' check (char_length(watermark_text) between 1 and 40),
    watermark_position text not null default 'abajo-derecha'
        check (watermark_position in ('centro','abajo-derecha','abajo-izquierda','arriba-izquierda','diagonal')),
    watermark_size     text not null default 'M' check (watermark_size in ('S','M','L')),
    watermark_opacity  smallint not null default 40 check (watermark_opacity between 10 and 80),
    updated_by         uuid references public.users(id) on delete set null,
    updated_at         timestamptz not null default now()
);

create table public.reveal_log (
    ip_hash text not null,
    at      timestamptz not null default now()
);
create index reveal_log_idx on public.reveal_log (ip_hash, at);

-- =====================================================================
-- Funciones auxiliares en el esquema PRIVATE (SECURITY DEFINER con search_path vacío)
-- =====================================================================

create function private.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.user_roles r join public.users u on u.id = r.user_id
        where r.user_id = auth.uid() and r.role = p_role and not u.is_suspended);
$$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
    select private.has_role('admin');
$$;

create function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
    select private.has_role('admin') or private.has_role('moderator');
$$;

create function private.is_suspended() returns boolean
language sql stable security definer set search_path = '' as $$
    select coalesce((select u.is_suspended from public.users u where u.id = auth.uid()), true);
$$;

-- ¿La cuenta dueña de una ficha puede mostrarse? (no suspendida + suscripción vigente)
create function private.owner_visible(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.users u where u.id = p_user and not u.is_suspended)
       and exists (select 1 from public.subscriptions s
                   where s.user_id = p_user and s.status = 'active' and (s.ends_at is null or s.ends_at > now()));
$$;

create function private.owns_profile(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.individual_profiles p where p.id = p_id and p.user_id = auth.uid());
$$;

create function private.owns_establishment(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.establishments e where e.id = p_id and e.owner_id = auth.uid());
$$;

create function private.profile_is_public(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.individual_profiles p
                   where p.id = p_id and p.status = 'approved' and p.is_active and private.owner_visible(p.user_id));
$$;

create function private.establishment_is_public(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.establishments e
                   where e.id = p_id and e.status = 'approved' and e.is_active and private.owner_visible(e.owner_id));
$$;

create function private.location_is_public(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.individual_profiles p where p.location_id = p_id and private.profile_is_public(p.id))
        or exists (select 1 from public.establishments e where e.location_id = p_id and private.establishment_is_public(e.id));
$$;

create function private.location_is_mine(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.individual_profiles p where p.location_id = p_id and p.user_id = auth.uid())
        or exists (select 1 from public.establishments e where e.location_id = p_id and e.owner_id = auth.uid());
$$;

-- =====================================================================
-- Triggers
-- =====================================================================

create function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
    -- Contar una visita no cambia la "fecha de actualización" visible de la ficha.
    if tg_table_name in ('individual_profiles', 'establishments')
       and (to_jsonb(new) - 'updated_at' - 'view_count') = (to_jsonb(old) - 'updated_at' - 'view_count') then
        return new;
    end if;
    new.updated_at := now();
    return new;
end $$;

create trigger users_updated before update on public.users for each row execute function private.set_updated_at();
create trigger profiles_updated before update on public.individual_profiles for each row execute function private.set_updated_at();
create trigger establishments_updated before update on public.establishments for each row execute function private.set_updated_at();
create trigger subscriptions_updated before update on public.subscriptions for each row execute function private.set_updated_at();
create trigger contacts_updated before update on public.listing_contacts for each row execute function private.set_updated_at();
create trigger settings_updated before update on public.site_settings for each row execute function private.set_updated_at();

-- Alta de cuenta: el rol NUNCA viene del cliente salvo user/model/professional/establishment.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    v_meta     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
    v_username text  := lower(coalesce(nullif(v_meta ->> 'username', ''), 'u' || substr(replace(new.id::text, '-', ''), 1, 12)));
    v_type     text  := coalesce(v_meta ->> 'account_type', 'user');
    v_role     public.app_role := 'user';
begin
    if v_type in ('model', 'professional', 'establishment') then
        v_role := v_type::public.app_role;                 -- admin y moderator jamás se asignan aquí
    end if;
    insert into public.users (id, username, display_name)
    values (new.id, v_username, left(coalesce(nullif(v_meta ->> 'display_name', ''), v_username), 60));
    insert into public.user_roles (user_id, role) values (new.id, v_role);
    return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
    for each row execute function private.handle_new_user();

-- Una ficha aprobada que cambia su contenido vuelve a moderación.
create function private.remoderate_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
    if old.status = 'approved' and (
        new.alias is distinct from old.alias or new.category_id is distinct from old.category_id or
        new.description is distinct from old.description or new.age is distinct from old.age or
        new.measures is distinct from old.measures or new.products is distinct from old.products or
        new.schedule is distinct from old.schedule or new.attention is distinct from old.attention or
        new.location_id is distinct from old.location_id or new.social is distinct from old.social) then
        new.status := 'pending';
    end if;
    return new;
end $$;
create trigger profiles_remoderate before update on public.individual_profiles
    for each row execute function private.remoderate_profile();

create function private.remoderate_establishment() returns trigger
language plpgsql set search_path = '' as $$
begin
    if old.status = 'approved' and (
        new.name is distinct from old.name or new.category_id is distinct from old.category_id or
        new.description is distinct from old.description or new.products is distinct from old.products or
        new.schedule is distinct from old.schedule or new.attention is distinct from old.attention or
        new.promo is distinct from old.promo or new.location_id is distinct from old.location_id or
        new.social is distinct from old.social) then
        new.status := 'pending';
    end if;
    return new;
end $$;
create trigger establishments_remoderate before update on public.establishments
    for each row execute function private.remoderate_establishment();

-- La dirección exacta nunca se publica para personas (solo dirección comercial de locales).
create function private.forbid_address_for_individuals() returns trigger
language plpgsql set search_path = '' as $$
begin
    if exists (select 1 from public.locations l where l.id = new.location_id and l.commercial_address is not null) then
        raise exception 'individual_profiles cannot use a location with a street address' using errcode = '23514';
    end if;
    return new;
end $$;
create trigger profiles_no_address before insert or update of location_id on public.individual_profiles
    for each row execute function private.forbid_address_for_individuals();

-- Límites: modelos 6 fotos y 2 videos; locales 8 fotos; además el tope del plan activo.
create function private.enforce_gallery_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    v_owner uuid; v_cap_photos int; v_cap_videos int; v_plan_cap int; v_count int;
begin
    if new.profile_id is not null then
        select user_id into v_owner from public.individual_profiles where id = new.profile_id;
        v_cap_photos := 6; v_cap_videos := 2;
        select count(*) into v_count from public.galleries where profile_id = new.profile_id and kind = new.kind;
    else
        select owner_id into v_owner from public.establishments where id = new.establishment_id;
        v_cap_photos := 8; v_cap_videos := 0;
        select count(*) into v_count from public.galleries where establishment_id = new.establishment_id and kind = new.kind;
    end if;

    select p.max_photos into v_plan_cap
    from public.subscriptions s join public.plans p on p.id = s.plan_id
    where s.user_id = v_owner and s.status = 'active' limit 1;
    if v_plan_cap is not null then v_cap_photos := least(v_cap_photos, v_plan_cap); end if;

    if new.kind = 'photo' and v_count >= v_cap_photos then
        raise exception 'photo limit reached (%)', v_cap_photos using errcode = '54000';
    end if;
    if new.kind = 'video' and v_count >= v_cap_videos then
        raise exception 'video limit reached (%)', v_cap_videos using errcode = '54000';
    end if;
    return new;
end $$;
create trigger galleries_limits before insert on public.galleries
    for each row execute function private.enforce_gallery_limits();

create function private.enforce_service_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
    select count(*) into v_count from public.services
    where (profile_id is not null and profile_id = new.profile_id)
       or (establishment_id is not null and establishment_id = new.establishment_id);
    if v_count >= 10 then
        raise exception 'service limit reached (10)' using errcode = '54000';
    end if;
    return new;
end $$;
create trigger services_limit before insert on public.services
    for each row execute function private.enforce_service_limit();

-- Auditoría automática de decisiones de moderación.
create function private.audit_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if tg_table_name = 'users' then
        if new.is_suspended is distinct from old.is_suspended then
            insert into public.audit_logs (actor_id, action, entity, entity_id, data)
            values (auth.uid(), case when new.is_suspended then 'user.suspend' else 'user.unsuspend' end,
                    'users', new.id::text, '{}'::jsonb);
        end if;
    elsif tg_table_name in ('individual_profiles', 'establishments') then
        if new.status is distinct from old.status or new.verified is distinct from old.verified then
            insert into public.audit_logs (actor_id, action, entity, entity_id, data)
            values (auth.uid(), 'listing.review', tg_table_name, new.id::text,
                    jsonb_build_object('from', old.status, 'to', new.status, 'verified', new.verified));
        end if;
    elsif tg_table_name = 'verification_requests' then
        if new.status is distinct from old.status then
            insert into public.audit_logs (actor_id, action, entity, entity_id, data)
            values (auth.uid(), 'verification.review', tg_table_name, new.id::text,
                    jsonb_build_object('to', new.status));
        end if;
    elsif tg_table_name = 'user_roles' then
        if tg_op = 'DELETE' then
            insert into public.audit_logs (actor_id, action, entity, entity_id, data)
            values (auth.uid(), 'role.delete', tg_table_name, old.user_id::text, jsonb_build_object('role', old.role));
        else
            insert into public.audit_logs (actor_id, action, entity, entity_id, data)
            values (auth.uid(), 'role.insert', tg_table_name, new.user_id::text, jsonb_build_object('role', new.role));
        end if;
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
end $$;
create trigger audit_users after update on public.users for each row execute function private.audit_changes();
create trigger audit_profiles after update on public.individual_profiles for each row execute function private.audit_changes();
create trigger audit_establishments after update on public.establishments for each row execute function private.audit_changes();
create trigger audit_verification after update on public.verification_requests for each row execute function private.audit_changes();
create trigger audit_roles after insert or delete on public.user_roles for each row execute function private.audit_changes();

create function private.prevent_audit_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
    raise exception 'audit_logs is append-only' using errcode = '42501';
end $$;
create trigger audit_logs_immutable before update or delete on public.audit_logs
    for each row execute function private.prevent_audit_mutation();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
    for each statement execute function private.prevent_audit_mutation();

-- =====================================================================
-- RPC (procedimientos que el cliente puede invocar; todos validan permisos adentro)
-- =====================================================================

-- Ubicación compartida (evita que cualquiera inserte filas libremente).
create function public.get_or_create_location(p_region smallint, p_commune smallint, p_address text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_addr text := nullif(btrim(p_address), '');
begin
    if auth.uid() is null or private.is_suspended() then raise exception 'not allowed' using errcode = '42501'; end if;
    if v_addr is not null and not private.has_role('establishment') then
        raise exception 'only establishments may publish a commercial address' using errcode = '42501';
    end if;
    select id into v_id from public.locations
    where region_id = p_region and commune_id = p_commune and coalesce(commercial_address, '') = coalesce(v_addr, '');
    if v_id is null then
        insert into public.locations (region_id, commune_id, commercial_address)
        values (p_region, p_commune, v_addr) returning id into v_id;
    end if;
    return v_id;
end $$;

-- El dueño envía su ficha a moderación (exige la declaración de titularidad/consentimiento).
create function public.submit_listing(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or private.is_suspended() then raise exception 'not allowed' using errcode = '42501'; end if;
    if p_kind = 'profile' then
        update public.individual_profiles set status = 'pending'
        where id = p_id and user_id = auth.uid() and status in ('draft', 'rejected', 'pending')
          and ownership_declared_at is not null;
    elsif p_kind = 'establishment' then
        update public.establishments set status = 'pending'
        where id = p_id and owner_id = auth.uid() and status in ('draft', 'rejected', 'pending')
          and ownership_declared_at is not null;
    else
        raise exception 'invalid kind';
    end if;
    if not found then raise exception 'listing not found or declaration missing' using errcode = '42501'; end if;
end $$;

-- Moderación (admin o moderador). Todo cambio queda en audit_logs por trigger.
create function public.staff_review_listing(p_kind text, p_id uuid, p_status public.listing_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
    if p_status not in ('approved', 'rejected', 'suspended') then raise exception 'invalid status'; end if;
    if p_status <> 'approved' and nullif(btrim(p_reason), '') is null then raise exception 'reason required'; end if;
    if p_kind = 'profile' then
        update public.individual_profiles set status = p_status,
            rejection_reason = case when p_status = 'approved' then null else left(p_reason, 300) end
        where id = p_id;
    elsif p_kind = 'establishment' then
        update public.establishments set status = p_status,
            rejection_reason = case when p_status = 'approved' then null else left(p_reason, 300) end
        where id = p_id;
    else
        raise exception 'invalid kind';
    end if;
    if not found then raise exception 'listing not found'; end if;
end $$;

create function public.staff_review_verification(p_id uuid, p_status public.verification_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
    if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
    if p_status = 'pending' then raise exception 'invalid status'; end if;
    if p_status = 'rejected' and nullif(btrim(p_reason), '') is null then raise exception 'reason required'; end if;
    update public.verification_requests
       set status = p_status, reviewed_by = auth.uid(), reviewed_at = now(),
           reject_reason = case when p_status = 'rejected' then left(p_reason, 300) else null end,
           purge_after = now() + interval '30 days'
     where id = p_id and status = 'pending'
     returning user_id into v_user;
    if v_user is null then raise exception 'request not found or already reviewed'; end if;
    update public.individual_profiles set verified = (p_status = 'verified') where user_id = v_user;
    update public.establishments set verified = (p_status = 'verified') where owner_id = v_user;
end $$;

create function public.admin_set_suspended(p_user uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
    if p_user = auth.uid() then raise exception 'cannot suspend yourself'; end if;
    update public.users set is_suspended = p_suspended where id = p_user;
    if not found then raise exception 'user not found'; end if;
end $$;

create function public.admin_grant_role(p_user uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
    insert into public.user_roles (user_id, role, granted_by) values (p_user, p_role, auth.uid())
    on conflict do nothing;
end $$;

create function public.admin_revoke_role(p_user uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not private.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
    if p_user = auth.uid() and p_role = 'admin' then raise exception 'cannot revoke your own admin role'; end if;
    delete from public.user_roles where user_id = p_user and role = p_role;
end $$;

-- Entrega el WhatsApp SOLO al pulsar "Contactar", con límite por IP (anti-extracción masiva).
create function public.reveal_contact(p_kind text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
    v_ip text; v_hash text; v_count int; v_row record;
begin
    v_ip := split_part(coalesce((nullif(current_setting('request.headers', true), '')::jsonb) ->> 'x-forwarded-for', 'unknown'), ',', 1);
    v_hash := encode(extensions.digest(btrim(v_ip) || coalesce(current_setting('app.ip_salt', true), ''), 'sha256'), 'hex');

    select count(*) into v_count from public.reveal_log where ip_hash = v_hash and at > now() - interval '1 hour';
    if v_count >= 30 then raise exception 'rate_limited' using errcode = 'P0001'; end if;
    insert into public.reveal_log (ip_hash) values (v_hash);
    if random() < 0.01 then delete from public.reveal_log where at < now() - interval '2 hours'; end if;

    if p_kind = 'profile' and private.profile_is_public(p_id) then
        select whatsapp, phone into v_row from public.listing_contacts where profile_id = p_id;
    elsif p_kind = 'establishment' and private.establishment_is_public(p_id) then
        select whatsapp, phone into v_row from public.listing_contacts where establishment_id = p_id;
    end if;
    if v_row is null then raise exception 'not found' using errcode = 'P0002'; end if;
    return jsonb_build_object('whatsapp', v_row.whatsapp, 'phone', v_row.phone);
end $$;

create function public.register_view(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if p_kind = 'profile' then
        update public.individual_profiles set view_count = view_count + 1
        where id = p_id and private.profile_is_public(id);
    elsif p_kind = 'establishment' then
        update public.establishments set view_count = view_count + 1
        where id = p_id and private.establishment_is_public(id);
    end if;
end $$;
