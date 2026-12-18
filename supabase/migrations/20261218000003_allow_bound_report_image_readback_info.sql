-- Hosted Storage evaluated GET /object/authenticated under the authenticated
-- object-info operation. Both operation names stay bound to the same exact
-- report object and live verifier session; listing and signing remain denied.
alter policy "Dedicated report image verifier reads only claimed objects" on storage.objects
  using (
    bucket_id = 'report-images'
    and (
      storage.allow_only_operation('storage.object.get_authenticated')
      or storage.allow_only_operation('storage.object.get_authenticated_info')
    )
    and private.report_image_machine_allows(name, 'verifier', null)
  );
