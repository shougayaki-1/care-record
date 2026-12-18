-- Keep the caller's existing INSERT authorization; change only the correlated
-- object path and the preflight size field used by Supabase Storage.
DO $migration$
DECLARE
  before_check text;
  expected_check text;
  actual_check text;
  old_path constant text := 'storage.foldername(c.name)';
  new_path constant text := 'storage.foldername(objects.name)';
  old_size constant text := $expr$COALESCE(((metadata ->> 'size'::text))::bigint, (0)::bigint)$expr$;
  new_size constant text := $expr$COALESCE(((metadata ->> 'size'::text))::bigint, ((metadata ->> 'contentLength'::text))::bigint, (0)::bigint)$expr$;
  other_before text;
  other_after text;
BEGIN
  PERFORM pg_catalog.set_config('lock_timeout', '3s', true);
  SELECT with_check INTO STRICT before_check FROM pg_catalog.pg_policies
  WHERE schemaname='storage' AND tablename='objects'
    AND policyname='Authorized report image upload' AND cmd='INSERT'
    AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE'
    AND qual IS NULL;

  IF NOT EXISTS (
    SELECT FROM storage.buckets WHERE id='report-images' AND NOT public
    AND file_size_limit=10485760 AND 'image/webp'=ANY(allowed_mime_types)
  ) OR before_check IS NULL THEN
    RAISE EXCEPTION 'Unexpected image bucket or upload policy; no change';
  END IF;

  -- Staging already has both corrections. Do not replace that policy.
  IF strpos(before_check, old_path)=0 AND strpos(before_check, old_size)=0
     AND (length(before_check)-length(replace(before_check,new_path,'')))/length(new_path)=2
     AND (length(before_check)-length(replace(before_check,new_size,'')))/length(new_size)=2 THEN
    RETURN;
  END IF;

  IF (length(before_check)-length(replace(before_check,old_path,'')))/length(old_path)<>2
     OR (length(before_check)-length(replace(before_check,new_path,'')))/length(new_path)<>0
     OR (length(before_check)-length(replace(before_check,old_size,'')))/length(old_size)<>2
     OR strpos(before_check, new_size)<>0 THEN
    RAISE EXCEPTION 'Unexpected upload policy shape; no change';
  END IF;

  expected_check := replace(replace(before_check, old_path, new_path), old_size, new_size);
  SELECT md5(coalesce(string_agg(row_to_json(p)::text, E'\n' ORDER BY policyname),'')) INTO other_before
    FROM pg_catalog.pg_policies p WHERE schemaname='storage' AND tablename='objects'
      AND policyname <> 'Authorized report image upload';
  EXECUTE format('ALTER POLICY %I ON storage.objects WITH CHECK (%s)', 'Authorized report image upload', expected_check);

  SELECT with_check INTO STRICT actual_check FROM pg_catalog.pg_policies
    WHERE schemaname='storage' AND tablename='objects'
      AND policyname='Authorized report image upload' AND cmd='INSERT'
      AND roles=ARRAY['authenticated']::name[] AND permissive='PERMISSIVE' AND qual IS NULL;
  SELECT md5(coalesce(string_agg(row_to_json(p)::text, E'\n' ORDER BY policyname),'')) INTO other_after
    FROM pg_catalog.pg_policies p WHERE schemaname='storage' AND tablename='objects'
      AND policyname <> 'Authorized report image upload';
  IF actual_check IS DISTINCT FROM expected_check OR other_after IS DISTINCT FROM other_before THEN
    RAISE EXCEPTION 'Unexpected storage policy delta; transaction rolled back';
  END IF;
END
$migration$;
