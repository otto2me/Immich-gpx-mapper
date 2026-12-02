\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF current_database() <> 'immich_e2e' OR current_user <> 'immich_e2e'
    OR (SELECT count(*) FROM public."user") <> 1
    OR NOT EXISTS (SELECT 1 FROM public."user" WHERE email = 'mapper-e2e@example.invalid') THEN
    RAISE EXCEPTION 'This setup is restricted to the isolated synthetic test database';
  END IF;
END
$guard$;

CREATE ROLE mapper_e2e_mover LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE mapper_e2e_backup LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE mapper_e2e_restore LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE immich_e2e TO mapper_e2e_mover, mapper_e2e_backup;
GRANT USAGE ON SCHEMA public TO mapper_e2e_mover, mapper_e2e_backup;
GRANT SELECT ("id", "ownerId", "originalPath", "libraryId", "isExternal", "isOffline", "deletedAt",
  "status", "livePhotoVideoId", "updatedAt", "checksum", "checksumAlgorithm", "type", "isEdited")
  ON public.asset TO mapper_e2e_mover;
GRANT SELECT ON public.asset_file TO mapper_e2e_mover;
GRANT SELECT ("id", "ownerId", "importPaths", "exclusionPatterns", "deletedAt") ON public.library TO mapper_e2e_mover;
GRANT UPDATE ("originalPath") ON public.asset TO mapper_e2e_mover;
GRANT UPDATE ("path") ON public.asset_file TO mapper_e2e_mover;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO mapper_e2e_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO mapper_e2e_backup;

CREATE DATABASE immich_e2e_restore OWNER mapper_e2e_restore TEMPLATE template0;
