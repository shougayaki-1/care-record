-- #311. The normal Web, Edge and cron writers have replaced these public
-- operations. Keep the private ledgers, shared checks and all history.
-- A single statement also rolls back earlier batches on a later mismatch.
-- The batches follow caller before callee. Check the prior signatures,
-- ownership, grants and definitions, then drop only with RESTRICT.
do $retire$
declare
  item record;
  f pg_catalog.pg_proc%rowtype;
  count_checked integer;
begin
  perform pg_catalog.set_config('lock_timeout','2s',true);
  if not exists(select from supabase_migrations.schema_migrations where version='20270101014449')
    or pg_catalog.to_regprocedure('private.attendance_recalc_run(integer)') is null
    or pg_catalog.to_regprocedure('public.read_attendance_access(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('public.read_payroll_statements(uuid,date,boolean)') is null
    or pg_catalog.to_regprocedure('public.read_attendance_own_closes(uuid,date)') is null
    or pg_catalog.to_regprocedure('public.read_mcp_attendance_review(uuid,text,uuid)') is null then
      raise exception 'Missing successor';
  end if;
  if not exists(select from supabase_migrations.schema_migrations where version='20270101014462')
    or exists(select from (values
      ('public.retime_shift_atomic(uuid,uuid,timestamptz,timestamptz,text)'),
      ('public.read_attendance_access(uuid,uuid)'),
      ('public.read_attendance_settings(uuid)'),
      ('public.set_attendance_office(uuid,bigint,boolean,boolean,boolean)'),
      ('public.set_attendance_staff(uuid,uuid,bigint,bigint,date,date,uuid,boolean,boolean,boolean,boolean)'),
      ('public.set_attendance_permissions(uuid,uuid,bigint,jsonb)'),
      ('public.read_attendance_own_closes(uuid,date)'),
      ('public.read_attendance_work(uuid,date,date,boolean,text,text,text,integer)'),
      ('public.read_attendance_work_settings(uuid)'),
      ('public.set_attendance_work_settings(uuid,uuid,text,jsonb)'),
      ('public.record_attendance_event(uuid,uuid,date,uuid,text,boolean,jsonb)'),
      ('public.close_attendance_period(uuid,uuid,date,date,text,uuid,text,text)'),
      ('public.record_attendance_visit_claim(uuid,uuid,date,uuid,uuid,text,integer,integer,text)'),
      ('public.read_attendance_work_receipts(uuid,uuid[])'),
      ('public.attendance_connector_choices(uuid,uuid,text)'),
      ('public.payroll_former_desk(uuid,text,date,uuid)'),
      ('public.save_payroll_former_window(uuid,uuid,bigint,uuid,date,date,uuid)'),
      ('public.read_payroll_terms(uuid)'),
      ('public.save_payroll_terms(uuid,uuid,uuid,uuid,date,date,jsonb,text,uuid)'),
      ('public.read_payroll_target(uuid,uuid,uuid,date,date)'),
      ('public.apply_payroll_operation(uuid,uuid,uuid,date,date,text,text,uuid,uuid)'),
      ('public.read_payroll_statements(uuid,date,boolean)'),
      ('public.download_payroll_statement(uuid,uuid,uuid,boolean,uuid,uuid)')
    ) s(signature)
    left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(s.signature)
    cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
    where p.oid is null or pg_catalog.has_function_privilege(r.role_name,p.oid,'execute')
         is distinct from (r.role_name='authenticated'))
    or exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
      where pg_catalog.has_function_privilege(r.role_name,
        pg_catalog.to_regprocedure('public.read_mcp_attendance_review(uuid,text,uuid)'),'execute')
        is distinct from (r.role_name='mcp_import'))
    then raise exception 'Missing or changed successor authorization'; end if;
  if pg_catalog.to_regclass('cron.job') is not null then
    if row_security_active('cron.job'::regclass) or exists(select from cron.job where command ~* 'attendance_v2_') then
      raise exception 'Legacy scheduler or incomplete visibility';
    end if;
  end if;

  -- Former Web operations (115).
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 241 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.apply_attendance_v2_office_settings_grant(uuid,uuid,uuid,text)','4bc2bf12f7dcd26e0e77449a397c7b1abaf06cb7df91c04a662c7f301f21e302'),
    ('public.apply_attendance_v2_office_source_selection(uuid,uuid,uuid,text)','22535a1947aca64db7a63e342cb6e890d6072303f2427fdeaa82fae9c7fdd5d5'),
    ('public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text)','7a0b0d89870d8ba3564cbce677ac7adaacf6241720d19523867a448a6fb58c24'),
    ('public.apply_attendance_v2_worker_binding_case(uuid,uuid,uuid,text)','8d9bd0ae81fedc92cb0d0f981814b927762df1c0cc1c0dc29f17f3f481c8aa09'),
    ('public.approve_attendance_v2_office_source_selection(uuid,uuid,uuid,text)','11d406ab415d18052e2c6524837b3ebd0acae9c68d37fa4441382172b6f746a6'),
    ('public.attendance_v2_privilege_bootstrap_inbox_setup(uuid)','36f175e893588a78b88b3dc3c6cad9d9a3bc6cf59765fe8fc8be1282c9fa3975'),
    ('public.attendance_v2_privilege_bootstrap_prepare_from_intake(uuid,uuid)','fa9c7a9b3fdfa5bfbed3da5ce0b09e3ec8d030e251104278cf6d9aabff6ca2ee'),
    ('public.attendance_v2_privilege_bootstrap_review_from_intake(uuid,uuid,uuid,text)','46e12ec95aa922ab977c0340b277de9a046d0c041cccff4188fa7df2d80f98cb'),
    ('public.check_attendance_v2_office_settings_authority(uuid,uuid,text)','788a1f5abbcbeae42222aa037d32a0555acf1b6a1bd5a4efa47f0d9d22635d65'),
    ('public.check_attendance_v2_office_settings_privilege(uuid)','aefcf16a533e569e6c4b3489d67474817a2d5df373b058cd6d1fabc95bfd275f'),
    ('public.confirm_attendance_v2_office_settings_grant_review(uuid,uuid,uuid,text)','f28e0cc24d3c047f7ef00c67b70b4449b1c53a573fdda2ac4bf247c5f081ff26'),
    ('public.confirm_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text)','82597011da7f8ed78d7393c456aad39cae2ee84db6ac7a11b3f808e6bf231f66'),
    ('public.confirm_attendance_v2_worker_binding_case(uuid,uuid,uuid,text)','f94e76dae8778ff2e496415e61655ed21d11c64a3db9a4ed61cb4b2df52e4935'),
    ('public.get_attendance_v2_identity_onboarding(uuid,uuid,uuid,text)','d67ff3ea849ee9085ec203ab8cc0a950dbd7a62f149b3095e908a06c280096a9'),
    ('public.get_attendance_v2_identity_setup_decision(uuid,uuid)','ad32b3e4c8cecbeeacf2e21c15a48fb1182f2d26e10c74600063d0429dcf54d7'),
    ('public.list_attendance_v2_identity_onboarding(uuid,text)','83cfc691a63b46e0eae6909b5b1200769f17642c84d30c80f50e1d07aebe7830'),
    ('public.list_attendance_v2_office_grant_tasks(uuid,uuid,text)','d6d26d58277abdfd5fba30593664c7e75f9681197fbd8b71b690f6a9077b25ea'),
    ('public.list_attendance_v2_office_source_tasks(uuid,uuid,text)','4ee1a430030ae07fe936789e546fb7853d5085ed61ea93a5f4791594d434857f'),
    ('public.list_attendance_v2_ordinary_approval_tasks(uuid)','cdfb63b13906015eb7e66fd27d1c86572ae1ffc08ad2ba2c590b856e770bcbb5'),
    ('public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text)','4e4dbbe5f5b0cc0745e7a4b004fa74b007619ec6cecff3d0ae3322e6b49cb87c'),
    ('public.list_attendance_v2_review_deadlines(uuid)','c0d4d33456d7db548cc452ae85c0235eebdb3a2879c62f8577ddc70a8a65d50e'),
    ('public.list_attendance_v2_worker_binding_tasks(uuid,uuid)','0098a507eee00deffe49a60d7e0969048a3ce519b0c2fab8723da13696a957c4'),
    ('public.prepare_attendance_v2_identity_onboarding(uuid,uuid,bigint)','ca9b6ebf626707adebe47670c21ca2af7329000ed2ff37da074859d3301ec41d'),
    ('public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint)','934d986a02ea99800b57334eef286b6a1839d9948f1ef5216f2594b6a46ffc10'),
    ('public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid)','44fc834b32d8c94f415d23bb0cbc3b40c58df1355a77bb26125440b8d2db517e'),
    ('public.read_attendance_v2_office_source_selection(uuid,uuid,date)','d4e027a1637d48008ef92dfd6d4485dc33269dc730d61d4db0dfca01340d3dce'),
    ('public.read_attendance_v2_privilege_bootstrap(uuid,uuid)','67aaff3ac6086bd2ffeead7f663725698adfe8a568ce2b314728c25ccedc892e'),
    ('public.read_attendance_v2_worker_binding_case(uuid,uuid)','cfde4a46ca493b3dd48c81addf06ff825871cf7d9a9aaaad2b811ec5f286eee7'),
    ('public.register_attendance_v2_identity_onboarding(uuid,uuid,uuid,text)','265990f812666e04a64adbd067f29b2ecc788cbfcff115ab379365381f1b4469'),
    ('public.register_attendance_v2_privilege_bootstrap(uuid,uuid,uuid,text)','dc4973007b1564412b8ecad8f2b131e035b07a6c4ed31818aa4932af6281124f'),
    ('public.review_attendance_v2_formal_mode_confirmation(uuid,uuid)','a70bbce7642d1e6cccae4fed1fb181672ea689bee6e8e1fe23112ec8d373fd16'),
    ('public.review_attendance_v2_identity_onboarding(uuid,uuid,uuid,uuid,text)','055a171d169d241ece4af61d57687625533f6a22aece8779296ba6b221713274'),
    ('public.review_attendance_v2_office_settings_grant(uuid,uuid)','8dd519baa2d4a8b2eb6ae71b11c266f5165883748b3d1e901dc56d4a0194f906'),
    ('public.review_attendance_v2_office_source_selection(uuid,uuid)','5741e4ba9e54fe22e8a4e7c73fc97a4ea89c7a43372f5073f683185305c58109'),
    ('public.review_attendance_v2_privilege_office_decision(uuid,uuid)','2a71db055fefcc4f59d5e0a34af26513419a8285997eef49e91735e88b801271'),
    ('public.review_attendance_v2_setup_mode_decision(uuid,uuid)','719872b7b723f1a5479240ca6863184818e5c4878c21a06c378bbe88be985cfd'),
    ('public.start_attendance_v2_office_source_offer(uuid,uuid)','6ddf931105ea64cf52c1e2bd10a29c07cbdca53a52021d078aaaed65db1ff842'),
    ('public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text)','06252d451999e19f677678b9c072af28bc9c15a376f105b7090cba4f1b915565'),
    ('public.apply_attendance_v2_external_payroll_result(uuid,uuid,text,text,uuid,text)','9ed586c54608e7adfcab9f6efec58bdfe4064220728d4a121b0c5ea4e0f312b5'),
    ('public.apply_attendance_v2_payroll_verification(uuid,uuid,text,text,uuid,text)','59df7836eb4ae06ead22b6b7025219fb5616a07f6cbbd9605dedd1d455def92c'),
    ('public.approve_attendance_v2_ordinary_adjustment(uuid,uuid,uuid,text)','775b1dbf5f9a40f7bcc2a39774b5622c7b6ca82cbfae39178eb62e7027f8a7a5'),
    ('public.attendance_v2_punch_recovery(uuid,bigint,bigint,uuid,text,text,bigint)','17467d11b6a8930ada0540ed91b4bc0d4b14c7eaef15633c3b0f255f7800aab9'),
    ('public.attendance_v2_visit_correction(uuid,date,text,jsonb)','10f74974e6a21a6ffb4a77e7c5aa76bdda9eb794c7132590535ece2812f2b87a'),
    ('public.attendance_v2_visit_exception(uuid,date,text,jsonb)','deb989a3522b44f69fcdcf55915b633700cac8ba8b06c24f0a333a791d77fd8f'),
    ('public.attendance_v2_visit_reconciliation(uuid,date,text,jsonb)','01f46a113dc299395b40f083b71dbc051a5442311c10caf6e69be2d2ba5a73da'),
    ('public.can_attendance_v2_payroll_trial(uuid,uuid)','d797cbdfb3675a2ead084aeabb83860b4df9fb2c4d64460f7c24b0d6c7ddecb0'),
    ('public.confirm_attendance_v2_holiday_calendar(uuid,uuid,uuid,bigint,text)','eef692d0800d0c7105a6ff1d60b4c838008c9138cfb53dfdd749b42ff5f9c2cf'),
    ('public.confirm_attendance_v2_identity_impact(uuid,uuid,uuid,text,text)','404e8c3225b65d4a839363a381ff189860d3200d76808c9b282fbb51409af44b'),
    ('public.confirm_attendance_v2_payroll_item_master_stage(uuid,uuid,uuid,text,text)','adf5d626607c9d2a6d5e77f05c43e3e75b1e7d97abac9c673800cb4236a4e778'),
    ('public.confirm_attendance_v2_payroll_source_stage(uuid,uuid,uuid,text,text)','d8dfe893d6d81ee66a6cc26cdb3934614ce0dc3d3d084ef65f67c07657fbcaf2'),
    ('public.confirm_attendance_v2_schedule(uuid,uuid,uuid,bigint,text)','13b131bb09e75ba1bf9630af390b8070f11bab71dc17e645f1ae1b7b5e4821ca'),
    ('public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text)','86104429a10408efae7d9ec16dd8bd17b39a0a111680a55fbddc5e150851d391'),
    ('public.has_attendance_v2_total_access(uuid)','b73752134a4a7c98d100bae0ce3c6dfd06f7619fcf136a09ac081bb91949493b'),
    ('public.issue_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid)','56239b038d10fc8aab4d7b1ca909120e0da5b13e4979dd69a85484d28e109899'),
    ('public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text)','e3fec376dd438cc29634ba2ce79b606c72223544dc74a157214620487afc813b'),
    ('public.list_attendance_v2_additional_identity_tasks(uuid)','cb74e8d2c895a0c91461767a46c26e5e35211ce1f15ac2a832f511498af59e0b'),
    ('public.list_attendance_v2_allocation_claims(uuid,uuid)','9c8e4b5bb4fabd41ee89eb41959624ecd778e1e892dd605a935dd1c99d801367'),
    ('public.list_attendance_v2_duty_orders(uuid,date)','a5ad457d3da094f8607103b4589ccff94e36079000e8bcb1ca139d74730be722'),
    ('public.list_attendance_v2_duty_orders_page(uuid,date,uuid,boolean)','76d7adf4b5236646b499f85147a5e1c90efdbbdb1b9b0156f96e1d39979731b6'),
    ('public.list_attendance_v2_multi_office_tasks_page(uuid,uuid,boolean)','d98b15beeb92e4355a737e60179dac13841e5bae96f3c398bfb4f6c0e10c1441'),
    ('public.list_attendance_v2_multirate_offers(uuid)','5e592bbf13498bc022ceeaff8f9c4627f90f37a12d29b927ebc7af46e49736d8'),
    ('public.list_attendance_v2_ordinary_calculation_cases(uuid)','8273ded4cc77fc9c891fe340eebe0f428bba8a19785ce8f6c4e2408b3e5dec49'),
    ('public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid)','24bec79d774d170d592b7dcc3669adbbb380d4a491e1ac95a73081db82475327'),
    ('public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid)','f1575430b3943a6bc72b9d9658dae1c1a01e21208ef1430f92a6fcea8e163a92'),
    ('public.list_attendance_v2_ordinary_payroll_offers(uuid,date)','6a477a83cdcdd41894f4e2ef3f92e7b79135c68c4b448e76cc17c4ee4d0130a5'),
    ('public.list_attendance_v2_ordinary_payroll_tasks(uuid,date)','3aef13e102d53d42910ebbdec81f8cb7c091d6b142591be091745ebc4483346c'),
    ('public.list_attendance_v2_payroll_item_master_cases(uuid)','0d92b15ebbb1a59c912962aa976227cbf4c2440a9037045b6621068040e57b26'),
    ('public.list_attendance_v2_payroll_ordinary_value_cases(uuid)','50c36f010bd2248209d4fe417c4740f89fe6a6cb10ae4aea9be12331ea1581a5'),
    ('public.list_attendance_v2_payroll_source_cases(uuid)','2c1e3109bc95647a2e298795d167fea9b9a9aa4746068a72dc8d704d11325337'),
    ('public.list_attendance_v2_payroll_trial_targets()','9b80fb78422a8d9c3b4d2313fa50a37aa9f1741719d63318ee5be64bc3b74b61'),
    ('public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid)','5f6065b8c4fd9e042179ad4301be0d61051d7adfdc82da754abf1d99e0fb7412'),
    ('public.list_attendance_v2_workflow(uuid)','e51ec6d18522314843b74b650825acdd0c9de64fe5c08e56bfaf76d48830afdc'),
    ('public.list_attendance_v2_workflow_page(uuid,uuid,boolean)','ed88d7167fe56854c580259bb5c9b7e70f7669239aff3d54a068b22a69218a8d'),
    ('public.list_attendance_v2_workflow_reissues(uuid)','3e1b91d6fc4f1b4ba4ab4ac77db3d7e6616997bd1631dfb200fb76c9007699f9'),
    ('public.preview_attendance_v2_ordinary_payroll_trial(uuid,uuid,bigint,bigint,integer)','7e711129924f25fa4ed43bb1af55214a6b9217f3f496bbadb4d7be32622f873f'),
    ('public.probe_attendance_v2_multirate_candidate(uuid,uuid)','178dd114fb86c93729d6dacdf05930ecc26f69af747ddb8afa5f0f5915170326'),
    ('public.propose_attendance_v2_holiday_calendar(uuid,date,date,bigint,text,jsonb,jsonb,text)','4cc923f63f2c597f06e9477cb79cbaeafcc6b12dd89686376a4584d01d09c630'),
    ('public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)','cdee7e935b7fa6359ef6385458fb93916040d45f64371a48e7998a96500ba846'),
    ('public.propose_attendance_v2_ordinary_rule(uuid,uuid,uuid,text)','8425b400f25aef1a0d1b67800531c011ddb6cb94eaf63f94fd2f015a1b4aa8ba'),
    ('public.propose_attendance_v2_schedule(uuid,date,bigint,text,uuid)','be611f09e3fb6b5cb2d2104e51e967e120ccc362857a14b48ac899f0b23a1333'),
    ('public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid)','c9caed5c1d2ee905435c066195e5e91f7d28e90872ded56a93d9218f0e346c93'),
    ('public.read_attendance_v2_allocation_claim(uuid,uuid)','4118d66add0e49545e0d2aabe2673ba1011ef761e5e6601f3a3cde2a34f15ecc'),
    ('public.read_attendance_v2_group_total(uuid,uuid,text)','719c0e3dadabd60e306838000dcff427181099d221d071292ddbfef1a053ba5d'),
    ('public.read_attendance_v2_holiday_calendar(uuid,date,date)','c91fb58b8900423dcd26094af8a9de4da97a934f39a1651df13a3b930d36e1e2'),
    ('public.read_attendance_v2_holiday_calendar_admission(uuid)','aebc6281f8a2bfc79414b23adaeea73c7e5bba361d8090ad51e9ec8c7b40ee2e'),
    ('public.read_attendance_v2_identity_impact(uuid,uuid)','4f333e22609a60ececa402641d79c1c51d020b8384c86657cb9731f0ed8b83a9'),
    ('public.read_attendance_v2_month_reopen(uuid,uuid)','788f7171aa16e28f848aadaa98815c45f9d6904bb496dab7e5e2e45993a31c23'),
    ('public.read_attendance_v2_ordinary_payroll_trial(uuid,uuid)','dc90ed74d252316c66ba29d9fea7c85c7f8f098c7a04dde5a80a18c40ab50cd5'),
    ('public.read_attendance_v2_own_correction_admission(uuid)','cdce5a08bd5440c882a731d78656441c4f92fd74bdea50152d5c3f36bdaf1bfd'),
    ('public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint)','259f95c163cb15393ea57c987cefaf36af0194551b1f1501fe9f54175229cdc5'),
    ('public.read_attendance_v2_own_holiday_calendar(uuid,date,bigint,bigint)','f179f04fef46a7a2ed719847cdcb0831bb47ea146163fd7632dc36c148fb31be'),
    ('public.read_attendance_v2_own_manual_daily_comparison(uuid,date,bigint,bigint)','3a1c82b618fa5425587310c1deab0348fe722de99591ea4fe3001faf8836e82a'),
    ('public.read_attendance_v2_own_month_progress(uuid,date,bigint,bigint)','c7c9908c321a19d36eacf80e0e4dad5c52a2ba206341c2f0f3b07827d526d375'),
    ('public.read_attendance_v2_own_visit_month(uuid,date,bigint,bigint)','19823b96bf6c150010a21da2ad35fd4a2dcf7c9d11fc15690a9721f7f0fc5d4f'),
    ('public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint)','f98507e932b70bb0cd542e7784206de5e33b42c3f1a64e1bb1cdf42473a46572'),
    ('public.read_attendance_v2_payroll_item_master_case(uuid,uuid)','dcb595a3cb544ee520c6d3881ba5191007d839a2b328456ede34a4dff1c02391'),
    ('public.read_attendance_v2_payroll_source_case(uuid,uuid)','c97dea7c9126997935068603059ec0f6fe54055e49dd9b49a509f2b6158ded56'),
    ('public.read_attendance_v2_pending_review_entry(uuid)','d8c54cdfa05ac7be6c56924bdb5c73ed772a6acc077e387016ccc60c395b8c74'),
    ('public.read_attendance_v2_schedule_admission(uuid)','0c1548841c090ac27e3dc4b38f868dc94fdf3a72a5beb9485ec43bbc8dccd24e'),
    ('public.read_attendance_v2_schedule_day(uuid,date)','f4820a38021fd4f56e4af1c3778ea7c13b88b99afe8e9579890f1c4f5b7abce1'),
    ('public.read_attendance_v2_schedule_no_assignment_day(uuid,date)','7215c91f218e16caf94172683d09dfd07b0a8e9de633c60aff2d9a69da41e391'),
    ('public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)','0243a00e53dc7c75ecf50fdaa45b2b194559863d0d29916bd80cf728b0ed711f'),
    ('public.read_attendance_v2_self_verified_actuals_admission(uuid,date)','7db1715d93cd7276b20782643cb2f804e87511efe33f76851b041f269396bb92'),
    ('public.read_attendance_v2_visit_duty_navigation(uuid)','bd18e39191d0d52e4b6473c8138b8374c264888358831eaaa81d314bea0ccd60'),
    ('public.read_attendance_v2_visit_duty_review_day(uuid,date)','f8da6869f34764d0e57d19b586e3ea5f88220b1265eb0b0a1571f0ca60c2ddc9'),
    ('public.read_attendance_v2_visit_duty_review_page(uuid,date,text)','2562c08fb69915b6bcac59ed72b8ace8c03a4b2e96a72e4616f9221d59e4fecd'),
    ('public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean)','9917bd81f007d8ea93a4d722994c633eff2f5f543a650eb0b548fe35691b50b9'),
    ('public.review_attendance_v2_rate_documents(uuid,uuid[],bigint[],text[],text)','6c8073b099c8c0b86b5b7bac023562872353c6f616ddf4b7cc1408feff8abb96'),
    ('public.review_attendance_v2_terminal_punch(uuid,bigint,bigint,uuid,text,uuid,text,text)','c9a5415045c14ca0f955925bc28de46d61c3146b5272d5dd710f352b6bc2b879'),
    ('public.review_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,uuid,text,uuid,text,text)','ef41837924aa2328d1da2192660ed5de379ad57973c679574d8744e707ce1fb7'),
    ('public.review_attendance_v2_visit_gate(uuid,date,uuid,text,jsonb)','882a3eaa7ff0a588d490a7349ad749382e13758c2717fa9312b2e0abaf504179'),
    ('public.review_attendance_v2_visit_punch(uuid,date,text,text)','bfed49be8add42cd9573e645a813f305b9743fa483e2e59c06f5b1a332f1ce45'),
    ('public.start_attendance_v2_ordinary_offer(uuid,uuid)','63660298a3641629189810240b872625fd6a40d8ab59c21a908e1e64c5186c57'),
    ('public.submit_attendance_v2_visit_extension(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,jsonb,uuid)','a4f7b0fdcdcd704ff7f71480dd8699f74404a0d73411116753892d182e055713'),
    ('public.write_attendance_v2_manual_revision(uuid,jsonb,uuid,text,date,uuid,text,jsonb,boolean)','d3f3b87d024d1d1d54d397f47b580c17f0b5b75c7db176b11879c718fcfc2fec')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>115 then raise exception 'Unexpected count'; end if;

  drop function public.apply_attendance_v2_office_settings_grant(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_office_source_selection(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_worker_binding_case(uuid,uuid,uuid,text) restrict;
  drop function public.approve_attendance_v2_office_source_selection(uuid,uuid,uuid,text) restrict;
  drop function public.attendance_v2_privilege_bootstrap_inbox_setup(uuid) restrict;
  drop function public.attendance_v2_privilege_bootstrap_prepare_from_intake(uuid,uuid) restrict;
  drop function public.attendance_v2_privilege_bootstrap_review_from_intake(uuid,uuid,uuid,text) restrict;
  drop function public.check_attendance_v2_office_settings_authority(uuid,uuid,text) restrict;
  drop function public.check_attendance_v2_office_settings_privilege(uuid) restrict;
  drop function public.confirm_attendance_v2_office_settings_grant_review(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_worker_binding_case(uuid,uuid,uuid,text) restrict;
  drop function public.get_attendance_v2_identity_onboarding(uuid,uuid,uuid,text) restrict;
  drop function public.get_attendance_v2_identity_setup_decision(uuid,uuid) restrict;
  drop function public.list_attendance_v2_identity_onboarding(uuid,text) restrict;
  drop function public.list_attendance_v2_office_grant_tasks(uuid,uuid,text) restrict;
  drop function public.list_attendance_v2_office_source_tasks(uuid,uuid,text) restrict;
  drop function public.list_attendance_v2_ordinary_approval_tasks(uuid) restrict;
  drop function public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text) restrict;
  drop function public.list_attendance_v2_review_deadlines(uuid) restrict;
  drop function public.list_attendance_v2_worker_binding_tasks(uuid,uuid) restrict;
  drop function public.prepare_attendance_v2_identity_onboarding(uuid,uuid,bigint) restrict;
  drop function public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint) restrict;
  drop function public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid) restrict;
  drop function public.read_attendance_v2_office_source_selection(uuid,uuid,date) restrict;
  drop function public.read_attendance_v2_privilege_bootstrap(uuid,uuid) restrict;
  drop function public.read_attendance_v2_worker_binding_case(uuid,uuid) restrict;
  drop function public.register_attendance_v2_identity_onboarding(uuid,uuid,uuid,text) restrict;
  drop function public.register_attendance_v2_privilege_bootstrap(uuid,uuid,uuid,text) restrict;
  drop function public.review_attendance_v2_formal_mode_confirmation(uuid,uuid) restrict;
  drop function public.review_attendance_v2_identity_onboarding(uuid,uuid,uuid,uuid,text) restrict;
  drop function public.review_attendance_v2_office_settings_grant(uuid,uuid) restrict;
  drop function public.review_attendance_v2_office_source_selection(uuid,uuid) restrict;
  drop function public.review_attendance_v2_privilege_office_decision(uuid,uuid) restrict;
  drop function public.review_attendance_v2_setup_mode_decision(uuid,uuid) restrict;
  drop function public.start_attendance_v2_office_source_offer(uuid,uuid) restrict;
  drop function public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text) restrict;
  drop function public.apply_attendance_v2_external_payroll_result(uuid,uuid,text,text,uuid,text) restrict;
  drop function public.apply_attendance_v2_payroll_verification(uuid,uuid,text,text,uuid,text) restrict;
  drop function public.approve_attendance_v2_ordinary_adjustment(uuid,uuid,uuid,text) restrict;
  drop function public.attendance_v2_punch_recovery(uuid,bigint,bigint,uuid,text,text,bigint) restrict;
  drop function public.attendance_v2_visit_correction(uuid,date,text,jsonb) restrict;
  drop function public.attendance_v2_visit_exception(uuid,date,text,jsonb) restrict;
  drop function public.attendance_v2_visit_reconciliation(uuid,date,text,jsonb) restrict;
  drop function public.can_attendance_v2_payroll_trial(uuid,uuid) restrict;
  drop function public.confirm_attendance_v2_holiday_calendar(uuid,uuid,uuid,bigint,text) restrict;
  drop function public.confirm_attendance_v2_identity_impact(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_payroll_item_master_stage(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_payroll_source_stage(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_schedule(uuid,uuid,uuid,bigint,text) restrict;
  drop function public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text) restrict;
  drop function public.has_attendance_v2_total_access(uuid) restrict;
  drop function public.issue_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid) restrict;
  drop function public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text) restrict;
  drop function public.list_attendance_v2_additional_identity_tasks(uuid) restrict;
  drop function public.list_attendance_v2_allocation_claims(uuid,uuid) restrict;
  drop function public.list_attendance_v2_duty_orders(uuid,date) restrict;
  drop function public.list_attendance_v2_duty_orders_page(uuid,date,uuid,boolean) restrict;
  drop function public.list_attendance_v2_multi_office_tasks_page(uuid,uuid,boolean) restrict;
  drop function public.list_attendance_v2_multirate_offers(uuid) restrict;
  drop function public.list_attendance_v2_ordinary_calculation_cases(uuid) restrict;
  drop function public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid) restrict;
  drop function public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid) restrict;
  drop function public.list_attendance_v2_ordinary_payroll_offers(uuid,date) restrict;
  drop function public.list_attendance_v2_ordinary_payroll_tasks(uuid,date) restrict;
  drop function public.list_attendance_v2_payroll_item_master_cases(uuid) restrict;
  drop function public.list_attendance_v2_payroll_ordinary_value_cases(uuid) restrict;
  drop function public.list_attendance_v2_payroll_source_cases(uuid) restrict;
  drop function public.list_attendance_v2_payroll_trial_targets() restrict;
  drop function public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid) restrict;
  drop function public.list_attendance_v2_workflow(uuid) restrict;
  drop function public.list_attendance_v2_workflow_page(uuid,uuid,boolean) restrict;
  drop function public.list_attendance_v2_workflow_reissues(uuid) restrict;
  drop function public.preview_attendance_v2_ordinary_payroll_trial(uuid,uuid,bigint,bigint,integer) restrict;
  drop function public.probe_attendance_v2_multirate_candidate(uuid,uuid) restrict;
  drop function public.propose_attendance_v2_holiday_calendar(uuid,date,date,bigint,text,jsonb,jsonb,text) restrict;
  drop function public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text) restrict;
  drop function public.propose_attendance_v2_ordinary_rule(uuid,uuid,uuid,text) restrict;
  drop function public.propose_attendance_v2_schedule(uuid,date,bigint,text,uuid) restrict;
  drop function public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid) restrict;
  drop function public.read_attendance_v2_allocation_claim(uuid,uuid) restrict;
  drop function public.read_attendance_v2_group_total(uuid,uuid,text) restrict;
  drop function public.read_attendance_v2_holiday_calendar(uuid,date,date) restrict;
  drop function public.read_attendance_v2_holiday_calendar_admission(uuid) restrict;
  drop function public.read_attendance_v2_identity_impact(uuid,uuid) restrict;
  drop function public.read_attendance_v2_month_reopen(uuid,uuid) restrict;
  drop function public.read_attendance_v2_ordinary_payroll_trial(uuid,uuid) restrict;
  drop function public.read_attendance_v2_own_correction_admission(uuid) restrict;
  drop function public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_own_holiday_calendar(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_own_manual_daily_comparison(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_own_month_progress(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_own_visit_month(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_payroll_item_master_case(uuid,uuid) restrict;
  drop function public.read_attendance_v2_payroll_source_case(uuid,uuid) restrict;
  drop function public.read_attendance_v2_pending_review_entry(uuid) restrict;
  drop function public.read_attendance_v2_schedule_admission(uuid) restrict;
  drop function public.read_attendance_v2_schedule_day(uuid,date) restrict;
  drop function public.read_attendance_v2_schedule_no_assignment_day(uuid,date) restrict;
  drop function public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint) restrict;
  drop function public.read_attendance_v2_self_verified_actuals_admission(uuid,date) restrict;
  drop function public.read_attendance_v2_visit_duty_navigation(uuid) restrict;
  drop function public.read_attendance_v2_visit_duty_review_day(uuid,date) restrict;
  drop function public.read_attendance_v2_visit_duty_review_page(uuid,date,text) restrict;
  drop function public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean) restrict;
  drop function public.review_attendance_v2_rate_documents(uuid,uuid[],bigint[],text[],text) restrict;
  drop function public.review_attendance_v2_terminal_punch(uuid,bigint,bigint,uuid,text,uuid,text,text) restrict;
  drop function public.review_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,uuid,text,uuid,text,text) restrict;
  drop function public.review_attendance_v2_visit_gate(uuid,date,uuid,text,jsonb) restrict;
  drop function public.review_attendance_v2_visit_punch(uuid,date,text,text) restrict;
  drop function public.start_attendance_v2_ordinary_offer(uuid,uuid) restrict;
  drop function public.submit_attendance_v2_visit_extension(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,jsonb,uuid) restrict;
  drop function public.write_attendance_v2_manual_revision(uuid,jsonb,uuid,text,date,uuid,text,jsonb,boolean) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 126 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- Approvals used by the former operations (3).
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 126 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text)','b56012a143d3b993292e1f1990b22d49f688544cc1a3b6bc4b2b107244f5a1f8'),
    ('public.confirm_attendance_v2_payroll_ordinary_value_stage(uuid,uuid,uuid,text,text)','765685768e27f5e8d7a9988792d5fc432a173a3ae7cc4804d9b9d6c8d4270547'),
    ('public.read_attendance_v2_payroll_ordinary_value_case(uuid,uuid)','bb9955cfc60c7e2d8f26671e212a1b129b4cba655e857a953f66bd0c18260710')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>3 then raise exception 'Unexpected count'; end if;

  drop function public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_payroll_ordinary_value_stage(uuid,uuid,uuid,text,text) restrict;
  drop function public.read_attendance_v2_payroll_ordinary_value_case(uuid,uuid) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 123 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- Initial and delegated setup (17).
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 123 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.apply_attendance_v2_authority_review(uuid,uuid,uuid,text)','d572bb527b594d8a552ae40039671362498a333821cafde2ad40830246d8b023'),
    ('public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','5788de1a20a88c0731c310a501169db479cd97ea5c644b75de8dc5ee86ce4f3d'),
    ('public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text)','d78938cc850dd053944816b727a2f5730a2841efa55ea0224c1c484baba6c49c'),
    ('public.apply_attendance_v2_manual_grant_decision(uuid,uuid,uuid,text)','962c9962a9f4e2db48e9da0d1940ae9a617aab82836127dcb0828f76e64c073f'),
    ('public.apply_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text)','575fcab87318cff6ec9fc80acf59f7ff9ede0cf8218fd431a582453db5979a46'),
    ('public.apply_attendance_v2_setup_initial_responsible(uuid,uuid,uuid,text)','f0917c9eda56ca2c14f0c502ee2a4ef5b34a2581cb6fb2baace6d99c00f3d309'),
    ('public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text)','0606c1414bdf90182d54f6e2e3b5e474f19516f8cd9917540991ecc28d6e6a48'),
    ('public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(uuid,uuid)','ef94986a86b7a0bcf5e4ececf8825d8e0baa20b7e651dc735097150c531f2c03'),
    ('public.attendance_v2_privilege_bootstrap_review_from_intake_setup(uuid,uuid,uuid,text)','9afefcf85f82d209734fced2e92286c6db0f5edb836ad150036d8b3239ad65ab'),
    ('public.confirm_attendance_v2_additional_identity_case(uuid,uuid,text,bigint,text)','0cdb58e13b660db29f0274d47a4518b8559ac514ef91920f8cc8b553de95791e'),
    ('public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','cef306693dd9abb91e7d5a161d729b8438d08dc22106d31e802377cc92da1723'),
    ('public.confirm_attendance_v2_manual_grant_review(uuid,uuid,uuid,text)','2600741a74655c50848a5b6adda02d7ce180ee23ec19ea537b87b2ed09134a7b'),
    ('public.confirm_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text)','bcd201c05b1c5fcc33ded80b639934d88e4925bbc0f6acdcb31b996299db4314'),
    ('public.prepare_attendance_v2_additional_identity_case(uuid,uuid,bigint)','20b74056169be1fd4162f3c4a95115f1dd1bd2d2c28e8037639f8983871ca79a'),
    ('public.prepare_attendance_v2_office_settings_grant(uuid,uuid,text,text,uuid,uuid,bigint,date,date,text)','913df8cfbc990bfbec8633c4e95f0441882a5edadf232ebd323e6ddea946a806'),
    ('public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text)','c7d77455edab19a6f60889fe05cbcc09fea519ddc69fa115437c56dbe186e282'),
    ('public.register_attendance_v2_privilege_bootstrap_setup(uuid,uuid,uuid,text)','eabd4fb31a3556390a95464d9a64acddf209109fc67c00a1e9950988bb4681d3')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>17 then raise exception 'Unexpected count'; end if;

  drop function public.apply_attendance_v2_authority_review(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text) restrict;
  drop function public.apply_attendance_v2_manual_grant_decision(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_setup_initial_responsible(uuid,uuid,uuid,text) restrict;
  drop function public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text) restrict;
  drop function public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(uuid,uuid) restrict;
  drop function public.attendance_v2_privilege_bootstrap_review_from_intake_setup(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_additional_identity_case(uuid,uuid,text,bigint,text) restrict;
  drop function public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_manual_grant_review(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text) restrict;
  drop function public.prepare_attendance_v2_additional_identity_case(uuid,uuid,bigint) restrict;
  drop function public.prepare_attendance_v2_office_settings_grant(uuid,uuid,text,text,uuid,uuid,bigint,date,date,text) restrict;
  drop function public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text) restrict;
  drop function public.register_attendance_v2_privilege_bootstrap_setup(uuid,uuid,uuid,text) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 106 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- Follow-up decisions for the former approvals (10).
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 106 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.apply_attendance_v2_statement_offer(uuid,uuid,text,text)','546b77f1c45c4fb2e574d173cdd249a4c558f9bc89b6323882bbfef879ccdd08'),
    ('public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text)','f976bb15cd45d3d8ce487c76cca3399a5711050e9d17d6c1feab2eeb4a963071'),
    ('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)','7eca042dd7ee5d1ceeb7af6e41d55aba065ffffad93f9f06aec7db43c6e52fd1'),
    ('public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text)','848702b604344b8cd0993f664a2812706ccbd6d9f03bb8015fa39af30fa081d7'),
    ('public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text)','cb321560dfefb88631a52446c1fdb03b0eef023976f3deb8409a49130ab5b8a8'),
    ('public.confirm_attendance_v2_ordinary_payroll(uuid,uuid,text,uuid,text)','6b4012e27271d37c2c29c3bfae419f49b49242b6fec2723064e9b2e4142638ff'),
    ('public.confirm_attendance_v2_ordinary_rule(uuid,uuid,uuid,text)','9b219e75cd9c499c543ab5277e4ca2fd8bb425fd920073d0aea7f2c7b9f812da'),
    ('public.prepare_attendance_v2_month_reseal(uuid,uuid)','fd22e913b865e30d1945fb3ea65bcf5b0a137a98a31105f4c43a8600c240dfba'),
    ('public.review_attendance_v2_duty_order(uuid,uuid,text,bigint,uuid)','f5686d0cc38ec2aaa13c47f962edb6e01ec4d74f104c66da2e62896182977b35'),
    ('public.start_attendance_v2_ordinary_payroll_offer(uuid,uuid)','cc7aa9dd546848f2f47cad39140a77e5390b70591b45ed3bbb4ba9712623194d')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>10 then raise exception 'Unexpected count'; end if;

  drop function public.apply_attendance_v2_statement_offer(uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text) restrict;
  drop function public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text) restrict;
  drop function public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text) restrict;
  drop function public.confirm_attendance_v2_ordinary_payroll(uuid,uuid,text,uuid,text) restrict;
  drop function public.confirm_attendance_v2_ordinary_rule(uuid,uuid,uuid,text) restrict;
  drop function public.prepare_attendance_v2_month_reseal(uuid,uuid) restrict;
  drop function public.review_attendance_v2_duty_order(uuid,uuid,text,bigint,uuid) restrict;
  drop function public.start_attendance_v2_ordinary_payroll_offer(uuid,uuid) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 96 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- Retired writers (19). Keep all private evidence, readers and shared normal writers.
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 96 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text)','82ceed0b0f7f809bb7977eba75a55d3cfa1b1f4a4b6f448ff92913937069dfeb'),
    ('public.attendance_v2_connector_choices(uuid,uuid,text)','777653f5304ba4a968a1fc97986cbdbd3d2733f26136c82c781af1eb7e8fbbc1'),
    ('public.attendance_v2_former_desk(uuid,text,date)','ef43e8eecbcad4a9d61b3aefbff2bfa09fca8de5231dd645dd2a9d9af662e7e4'),
    ('public.attendance_v2_leave_terms(uuid,uuid,text,text)','b58e31de10cad6592085fab929fb8f7f377138882dd796502e9646d9508ab31c'),
    ('public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text)','20e3a34adc457dfe9dfc5edbe81aefb8568be53bf70a0e7560bf58ed81342642'),
    ('public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,integer,integer)','80788a4a84ff20715948aaf783f2792e5630854c003e6e53180264599511429e'),
    ('public.issue_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid)','70cc14956deb9db1032e7bd42b0fdf0012c48120d927690a4bda1afc0ba4f326'),
    ('public.manage_attendance_v2_work_limit(uuid,uuid,text,jsonb)','a84a895caf1c36447be84450e5e56c8c3de0a63da1c1bd38606a47cf776edca7'),
    ('public.reissue_attendance_v2_workflow(uuid,uuid)','3a99879bdcca3f1f26612d8a0bec5bc34c1cd14b68493ef288a7de37619edb60'),
    ('public.request_attendance_v2_multi_office(uuid,uuid,date)','953aec3bd1210186e94bc9978194791f42d5f3d27b0a801f070b7d26f6cb0421'),
    ('public.request_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date,text,integer,text,uuid)','dd7a9cc3dfa20a0a768f6b9c292f398f5c1b5f73825d30dd161d6ad472b0e50f'),
    ('public.retrieve_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid,uuid)','151ff22349d2b8e134148f9bbdcb2975104b552e67f277c2407407a218318191'),
    ('public.retrieve_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid,uuid)','41393fa808f76b37ded95582361a7c2df6d67ffa96a4c3327884e5ac451aebb6'),
    ('public.review_attendance_v2_external_work_day(uuid,date,bigint,bigint,uuid,uuid,text,text)','9dc33c5bd7872168dbb52097e280a31ea4e65c107064038daf3846d680139ab7'),
    ('public.submit_attendance_v2_external_work_day(uuid,date,bigint,bigint,bigint,uuid,uuid,text,jsonb,text)','093eda0e527d20d8c5e2701262de636c5023ace3687ca385af552d25fbb87e15'),
    ('public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean)','574c1acf546f1ba7660dccb0fc2b9c03950a662eabde0cd73700f5e813618cc4'),
    ('public.submit_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,uuid)','0e2cc734b22f6b6f90ae7b3bbfa1b26150459031e60ef83483bf7c690665a5a1'),
    ('public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint)','1198f24a1f38260ce0c8eb71f1689a364bdd91a6bcee706599ab60c6e909937a'),
    ('public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text)','a3e3510efc320d44a016f9e7f688f2ff821bc3b0a3bcb740daa8d6f5deaa805d')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>19 then raise exception 'Unexpected count'; end if;

  drop function public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text) restrict;
  drop function public.attendance_v2_connector_choices(uuid,uuid,text) restrict;
  drop function public.attendance_v2_former_desk(uuid,text,date) restrict;
  drop function public.attendance_v2_leave_terms(uuid,uuid,text,text) restrict;
  drop function public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text) restrict;
  drop function public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,integer,integer) restrict;
  drop function public.issue_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid) restrict;
  drop function public.manage_attendance_v2_work_limit(uuid,uuid,text,jsonb) restrict;
  drop function public.reissue_attendance_v2_workflow(uuid,uuid) restrict;
  drop function public.request_attendance_v2_multi_office(uuid,uuid,date) restrict;
  drop function public.request_attendance_v2_punch_correction(uuid,bigint,bigint,uuid,date,text,integer,text,uuid) restrict;
  drop function public.retrieve_attendance_v2_ordinary_adjustment_csv(uuid,uuid,uuid,uuid) restrict;
  drop function public.retrieve_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid,uuid) restrict;
  drop function public.review_attendance_v2_external_work_day(uuid,date,bigint,bigint,uuid,uuid,text,text) restrict;
  drop function public.submit_attendance_v2_external_work_day(uuid,date,bigint,bigint,bigint,uuid,uuid,text,jsonb,text) restrict;
  drop function public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean) restrict;
  drop function public.submit_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,uuid) restrict;
  drop function public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint) restrict;
  drop function public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 77 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- The last caller of the old correction writer was the retired punch request.
  count_checked:=0;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 77 then raise exception 'Changed legacy inventory'; end if;
  for item in select * from (values
    ('public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text)','0996018de5e89ebdf259cca46d89d7a46a66a7860b8e49d7fd5d9d355f06fb7c')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>1 then raise exception 'Unexpected count'; end if;

  drop function public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text) restrict;
  if (select count(*) from pg_catalog.pg_proc where pronamespace='public'::regnamespace
      and proname ~ '(^|_)attendance_v2_') <> 76 then
    raise exception 'Unexpected legacy endpoint count';
  end if;

  -- #311. Retain old receipts and inspection only. These definitions are
  -- not client RPCs. A caller or privilege change must stop the whole batch.
  declare
    keeper record;
    old_reader pg_catalog.pg_proc%rowtype;
  begin
    for keeper in select * from (values
      ('public.attendance_v2_workflow(uuid,uuid,text)','dc36e6bfe55051c5aaf7a9e49587bbbbd3aedbeabdc383c512504942d7e69c89'),
      ('public.review_attendance_v2_multi_office(uuid,uuid,text,text)','b431f63ae1fd7835f999f47e46dc33658325806833d458cfc6ef7965273bb358'),
      ('private.reissue_attendance_v2_workflow(uuid,uuid)','a06371c62e4f8b85acd49eb5a5858ccae16d51a8e8e8b5898b524559ff6b5214'),
      ('public.read_attendance_v2_leave_application(uuid,uuid)','889f4f104ef6943e2988ccc72dc103e172abddeb2f5fd56e1ca9cda13b44a42d'),
      ('public.list_attendance_v2_multi_office_tasks(uuid)','96354601b95652641a4ffbe87533f8ec9456b7484ffc5e998c23a6ac49676a32')
    ) t(signature,original_sha)
    loop
      select * into strict old_reader from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(keeper.signature);
      if old_reader.prokind<>'f' or pg_catalog.pg_get_userbyid(old_reader.proowner)<>'postgres'
        or old_reader.proacl::text is distinct from '{postgres=X/postgres}'
        or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(old_reader.oid),'UTF8')),'hex') is distinct from keeper.original_sha
        or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
          where pg_catalog.has_function_privilege(r,old_reader.oid,'execute'))
        or exists(select from pg_catalog.pg_depend x where x.refclassid='pg_proc'::regclass and x.refobjid=old_reader.oid)
        or exists(select from pg_catalog.pg_depend x where x.classid='pg_proc'::regclass and x.objid=old_reader.oid and x.deptype in ('e','i'))
        then raise exception 'Changed historical reader, dependency or authorization: %',keeper.signature;end if;
      if old_reader.proname in ('attendance_v2_workflow','review_attendance_v2_multi_office')
        and exists(select from pg_catalog.pg_proc p where p.oid<>old_reader.oid and p.prokind in ('f','p')
          and lower(p.prosrc) like '%'||old_reader.proname||'%'
          and lower(p.prosrc) ~ ('\m'||old_reader.proname||'\M')
          and not case old_reader.proname
            when 'attendance_v2_workflow' then p.oid in (
              'private.reissue_attendance_v2_workflow(uuid,uuid)'::regprocedure,
              'public.read_attendance_v2_leave_application(uuid,uuid)'::regprocedure)
            else p.oid='public.list_attendance_v2_multi_office_tasks(uuid)'::regprocedure
          end) then raise exception 'Review new historical caller';end if;
    end loop;
  end;

  create or replace function public.attendance_v2_workflow(p_org uuid,p_ticket uuid,p_action text)
  returns jsonb language plpgsql volatile security definer set search_path='' as $workflow$
declare c private.attendance_v2_workflow_cases%rowtype; phase text; own boolean;
begin
 if p_action is distinct from 'read'
   or current_setting('transaction_isolation')<>'read committed'
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_ticket and organization_id=p_org
  and auth.uid() in (actor_id,reviewer);
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
 if not found then return null;end if;
 -- Keep the original lock order and recheck withdrawals under the case lock.
 perform 1 from private.attendance_v2_workflow_cases where ticket=c.ticket for update;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o on o.organization_id=g.organization_id
  where g.organization_id=p_org and g.actor_id=c.actor_id for share of g,o;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
  where m.organization_id=p_org and m.user_id in (c.reviewer,c.actor_id) order by m.user_id for share of m,u;
 if private.attendance_v2_workflow_current(c) is not true then return null;end if;
 own:=auth.uid()=c.actor_id;
 select coalesce(max(case action when 'cancel' then 4 when 'reject' then 3 when 'approve' then 2 else 1 end),0)::text
  into phase from private.attendance_v2_workflow_events where ticket=c.ticket;
 phase:=case phase when '4' then 'cancel' when '3' then 'reject' when '2' then 'approve' when '1' then 'submit'
  when '0' then case when c.purpose='gross_lines' then 'prepared' else 'draft' end end;
 if (phase='draft' and not own) or (own and c.purpose='gross_lines') then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.workflow.read','attendance_v2_workflow_case',c.ticket::text,'success');
 if private.attendance_v2_workflow_current(c) is not true then raise exception using errcode='40001',message='authorization changed';end if;
 return jsonb_build_object('day',c.effective_day,'purpose',c.purpose,'phase',phase,'own',own,'figures',(select figures from private.attendance_v2_workflow_details where ticket=c.ticket));
end$workflow$;

  create or replace function public.review_attendance_v2_multi_office(p_org uuid,p_task uuid,p_action text,p_expected text)
  returns jsonb language plpgsql volatile security definer set search_path='' as $multi$
declare t private.attendance_v2_multi_office_tasks%rowtype; c private.attendance_v2_month_close_cases%rowtype;
 d private.attendance_v2_multi_office_days%rowtype; permit uuid; deadline timestamptz; state text;
begin
 if p_action is distinct from 'read' or p_expected is null
  or current_setting('transaction_isolation')<>'read committed'
  or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into t from private.attendance_v2_multi_office_tasks where task_id=p_task and reviewer=auth.uid();
 if not found then return null;end if;
 select * into c from private.attendance_v2_month_close_cases where case_id=t.case_id and organization_id=p_org;
 if not found or c.expires_at<=clock_timestamp() then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=t.reviewer and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 -- The retained inbox passes an empty pin. Never manufacture the first
 -- version, advance a stale one, or revoke a different permit on a read.
 select * into d from private.attendance_v2_multi_office_days
  where (organization_id,employer_id,worker_id,work_date)=(p_org,c.employer_id,c.worker_id,t.work_date)
  order by version desc limit 1 for share;
 if not found or p_expected not in ('',d.version::text)
  or private.attendance_v2_current_multi_office_seconds(p_org,c.employer_id,c.worker_id,t.work_date,d.version) is null
  or private.attendance_v2_multi_office_authority(c,t,d.sources) is not true then return null;end if;
 select p.decision_id,p.expires_at into permit,deadline from private.attendance_v2_multi_office_permits p
  where p.case_id=c.case_id and p.result_version=d.version for share;
 if found and deadline<=clock_timestamp() then return null;end if;
 state:=case when permit is null then 'pending' when exists(select from private.attendance_v2_multi_office_revocations
  where decision_id=permit) then 'revoked' else 'allowed' end;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,t.reviewer,'attendance_v2.multi_office.review','attendance_v2_multi_office_task',t.task_id::text,'success');
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
  or private.attendance_v2_multi_office_authority(c,t,d.sources) is not true
  or private.attendance_v2_current_multi_office_seconds(p_org,c.employer_id,c.worker_id,t.work_date,d.version) is null
  or c.expires_at<=clock_timestamp() or deadline<=clock_timestamp()
  or (state='allowed' and exists(select from private.attendance_v2_multi_office_revocations where decision_id=permit))
  then raise exception using errcode='40001',message='review changed';end if;
 return jsonb_build_object('day',t.work_date,'office',c.office_label,'state',state,'version',d.version::text,'expires',c.expires_at);
end$multi$;



  -- Retired setup and separate office decisions had private entry points
  -- as well. These invoker-only functions have no surviving consumer.
  -- Protect the complete overload set before dropping the four callers.
  if (select count(*) from pg_catalog.pg_proc where pronamespace='private'::regnamespace
      and proname in (
      'admit_attendance_v2_later_recovery',
      'admit_attendance_v2_office_grant_source',
      'admit_attendance_v2_office_source_offer',
      'admit_attendance_v2_privilege_bootstrap_intake',
      'admit_attendance_v2_worker_binding_case',
      'attendance_v2_additional_identity_task_card',
      'attendance_v2_apply_privilege_office_decision',
      'attendance_v2_formal_mode_step',
      'attendance_v2_identity_setup_review',
      'attendance_v2_office_grant_dispose',
      'attendance_v2_privilege_bootstrap_inbox_step',
      'attendance_v2_privilege_bootstrap_step',
      'attendance_v2_worker_binding_case_step',
      'consume_attendance_v2_formal_mode_reauth',
      'initialize_attendance_v2_setup_office_off',
      'prepare_attendance_v2_privilege_bootstrap',
      'record_attendance_v2_formal_mode_decision',
      'record_attendance_v2_office_source_decision',
      'record_attendance_v2_setup_mode_decision',
      'register_attendance_v2_additional_identity_source',
      'register_attendance_v2_identity_onboarding_source',
      'withdraw_attendance_v2_additional_identity_source',
      'withdraw_attendance_v2_identity_onboarding_source',
      'withdraw_attendance_v2_office_grant_source',
      'withdraw_attendance_v2_office_source_decision',
      'withdraw_attendance_v2_office_source_offer',
      'withdraw_attendance_v2_worker_binding_case'
      )) <> 28 then raise exception 'Changed private decision inventory'; end if;

  count_checked:=0;
  for item in select * from (values
    ('private.attendance_v2_additional_identity_task_card(uuid,uuid)','98368ca838728680c0d3d3127157c4b9ebd4a6ac0f6ca545f85eaee205d3674a'),
    ('private.attendance_v2_formal_mode_step(uuid,uuid,uuid,text,text)','8f20a83d07e129b53d1922826a3c745f610a77d4c107ec78b5cf982c37f4237f'),
    ('private.attendance_v2_privilege_bootstrap_inbox_step(uuid,uuid,uuid,text,text,text)','5f975693fd60822a380792586a11d4472d22a9e4b3747394c111c86cea1e8bfb'),
    ('private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamp with time zone)','b3d0ac3986a1ccd6f831990bdaf4fb3ad70b988c33e4366893cd1f56538e6899')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or f.prosecdef or f.pronamespace<>'private'::regnamespace or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>4 then raise exception 'Unexpected private count'; end if;

  drop function private.attendance_v2_additional_identity_task_card(uuid,uuid) restrict;
  drop function private.attendance_v2_formal_mode_step(uuid,uuid,uuid,text,text) restrict;
  drop function private.attendance_v2_privilege_bootstrap_inbox_step(uuid,uuid,uuid,text,text,text) restrict;
  drop function private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamp with time zone) restrict;

  count_checked:=0;
  for item in select * from (values
    ('private.admit_attendance_v2_later_recovery(private.attendance_v2_privilege_bootstrap_intakes)','bd9e7ebd0d29142f9520f798c3f08cf91988adf59f472571524b4d30e62b31ff'),
    ('private.admit_attendance_v2_office_grant_source(uuid,uuid,uuid,uuid,uuid,text,timestamp with time zone)','ac20bfb94b3faaa8f30a0f29c7607c792ff1ce8eb34cd2f5bfe236d7a63f2817'),
    ('private.admit_attendance_v2_office_source_offer(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,text,timestamp with time zone,timestamp with time zone,text,text,date,date,bigint,bigint)','afc69922fb0f0018df90acd326a23667895a54fe058b2d70d5b830f7f9babfec'),
    ('private.admit_attendance_v2_privilege_bootstrap_intake(private.attendance_v2_privilege_bootstrap_intakes)','f57e1f891422fa4884fef90543405d321e16b8ae31e50bbbd7989b69f678f319'),
    ('private.admit_attendance_v2_worker_binding_case(uuid,uuid,uuid,bigint,uuid,uuid,text,bigint,date,date,uuid,text,text,timestamp with time zone)','ff63af79821593ffcef21b0dede7fef75f4ece98fa09ec8f23b300a2da654a43'),
    ('private.attendance_v2_apply_privilege_office_decision(uuid,uuid,uuid,text,boolean)','630310debcf8d4a1f30f2e4dcefad44fa1a224b5ec61b396d894f4a2337883cd'),
    ('private.attendance_v2_identity_setup_review(uuid,uuid)','50f464244941fff1ae548932b80e8729d268c08dc92015921f787a4493008e91'),
    ('private.attendance_v2_office_grant_dispose(uuid,uuid,uuid,text,text)','6aae30107096d2427fad50ecf265eda1fa811d712b5eb58cbd911a84549ba2c1'),
    ('private.attendance_v2_privilege_bootstrap_step(uuid,uuid,uuid,text,text,uuid,text)','d3f1c2e49cb21e45ca92987fc7d1a4d6715d9ba658c079cd46a3eeaa2e3f7fb2'),
    ('private.attendance_v2_worker_binding_case_step(uuid,uuid,uuid,text,text)','9ca6ae8584a53dae8503eb9de8183ee06ff10708bcd4e6b0de680a4b56f776c1'),
    ('private.consume_attendance_v2_formal_mode_reauth(uuid,uuid,bigint,uuid,text)','8b1f5a60fcf0aca9afbead483f79a5b49c571e18613e5b60f7912a01fca61c52'),
    ('private.initialize_attendance_v2_setup_office_off(uuid,uuid,uuid,uuid)','464953947b7fe3c9d9a69365e0d9b1b730a29b5b6692076adb756c5e27b9c54a'),
    ('private.prepare_attendance_v2_privilege_bootstrap(uuid,bigint,uuid,text,bigint,uuid,uuid,uuid,uuid,uuid,date,text,text,text,text)','3df3cb5d88ea359b29372aa5ca94c7ba68dddcaf73835af4d9d4b09f3c4f5a43'),
    ('private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamp with time zone,date)','f49810723748e57ad0016ddae5f4cc2e250a49b6b1ed70e3364194dfe7c3920a'),
    ('private.record_attendance_v2_office_source_decision(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,timestamp with time zone,timestamp with time zone,text,text,date,date,bigint,bigint)','e0c4317e0d7ef584797a8ebd6103bb2ab66d16644dd7d6145a02b031e03f3e84'),
    ('private.record_attendance_v2_setup_mode_decision(uuid,text,bigint,uuid,uuid,uuid,timestamp with time zone)','be8b24b10bf1d9c721df462342296631e5a2b87e80e7d9c6764cf871e30a1194'),
    ('private.register_attendance_v2_additional_identity_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid,uuid,uuid,uuid,uuid,text,date,date,timestamp with time zone,uuid,bigint,bigint,bigint)','588b35c08c34b2c57eba0fc534ee88d7c54140429881e0c57f1d42ccdec417ad'),
    ('private.register_attendance_v2_identity_onboarding_source(uuid,jsonb,uuid,text,uuid,uuid,text,uuid,timestamp with time zone)','58d94c6c8700793cdb685941193c91a161d919e04af9dfb9b1767494e8065d93'),
    ('private.withdraw_attendance_v2_additional_identity_source(uuid,uuid,bigint,uuid)','17f536eb310df50f0aeea85b5b5348ea0c2f89393587f48b371e8eb62c1a255b'),
    ('private.withdraw_attendance_v2_identity_onboarding_source(uuid,uuid,uuid)','dd4a85013e1779f08f727fb0061da36062e7e8951b73d9dd751900a679eeaddc'),
    ('private.withdraw_attendance_v2_office_grant_source(uuid,uuid,uuid)','02352f202c032399e29fabb11fd6adeea941dc54c4269bc39b4249793203038a'),
    ('private.withdraw_attendance_v2_office_source_decision(uuid,uuid,uuid)','6d1c6ae780a4c61e529f32018d175b8258d2905a8991bb7422f267900b673cdf'),
    ('private.withdraw_attendance_v2_office_source_offer(uuid,uuid,uuid)','e44b1e33eea21ce231491d450806a8d0fb4c26642292660b6d190b5929268f75'),
    ('private.withdraw_attendance_v2_worker_binding_case(uuid,uuid,uuid)','98b81df90fdc08aebe1ca685bc3ea14733bf66ad669c1475833a285403fc4cbd')
  ) v(signature, definition_sha256)
  loop
    select * into strict f from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(item.signature);
    if f.prokind <> 'f' or f.prosecdef or f.pronamespace<>'private'::regnamespace or pg_catalog.pg_get_userbyid(f.proowner)<>'postgres'
      or f.proacl::text is distinct from '{postgres=X/postgres}'
      or encode(sha256(convert_to(pg_catalog.pg_get_functiondef(f.oid),'UTF8')),'hex') is distinct from item.definition_sha256
      or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
        where pg_catalog.has_function_privilege(r,f.oid,'execute'))
      or exists(select from pg_catalog.pg_depend d where d.refclassid='pg_proc'::regclass and d.refobjid=f.oid)
      or exists(select from pg_catalog.pg_depend d where d.classid='pg_proc'::regclass and d.objid=f.oid and d.deptype in ('e','i'))
      or exists(select from pg_catalog.pg_proc p where p.oid<>f.oid and p.prokind in ('f','p')
        and lower(p.prosrc) like '%'||f.proname||'%' and lower(p.prosrc) ~ ('\m'||f.proname||'\M')) then
        raise exception 'Changed definition, permissions or references: %', item.signature;
    end if;
    count_checked:=count_checked+1;
  end loop;
  if count_checked<>24 then raise exception 'Unexpected private count'; end if;

  drop function private.admit_attendance_v2_later_recovery(private.attendance_v2_privilege_bootstrap_intakes) restrict;
  drop function private.admit_attendance_v2_office_grant_source(uuid,uuid,uuid,uuid,uuid,text,timestamp with time zone) restrict;
  drop function private.admit_attendance_v2_office_source_offer(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,text,timestamp with time zone,timestamp with time zone,text,text,date,date,bigint,bigint) restrict;
  drop function private.admit_attendance_v2_privilege_bootstrap_intake(private.attendance_v2_privilege_bootstrap_intakes) restrict;
  drop function private.admit_attendance_v2_worker_binding_case(uuid,uuid,uuid,bigint,uuid,uuid,text,bigint,date,date,uuid,text,text,timestamp with time zone) restrict;
  drop function private.attendance_v2_apply_privilege_office_decision(uuid,uuid,uuid,text,boolean) restrict;
  drop function private.attendance_v2_identity_setup_review(uuid,uuid) restrict;
  drop function private.attendance_v2_office_grant_dispose(uuid,uuid,uuid,text,text) restrict;
  drop function private.attendance_v2_privilege_bootstrap_step(uuid,uuid,uuid,text,text,uuid,text) restrict;
  drop function private.attendance_v2_worker_binding_case_step(uuid,uuid,uuid,text,text) restrict;
  drop function private.consume_attendance_v2_formal_mode_reauth(uuid,uuid,bigint,uuid,text) restrict;
  drop function private.initialize_attendance_v2_setup_office_off(uuid,uuid,uuid,uuid) restrict;
  drop function private.prepare_attendance_v2_privilege_bootstrap(uuid,bigint,uuid,text,bigint,uuid,uuid,uuid,uuid,uuid,date,text,text,text,text) restrict;
  drop function private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamp with time zone,date) restrict;
  drop function private.record_attendance_v2_office_source_decision(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,timestamp with time zone,timestamp with time zone,text,text,date,date,bigint,bigint) restrict;
  drop function private.record_attendance_v2_setup_mode_decision(uuid,text,bigint,uuid,uuid,uuid,timestamp with time zone) restrict;
  drop function private.register_attendance_v2_additional_identity_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid,uuid,uuid,uuid,uuid,text,date,date,timestamp with time zone,uuid,bigint,bigint,bigint) restrict;
  drop function private.register_attendance_v2_identity_onboarding_source(uuid,jsonb,uuid,text,uuid,uuid,text,uuid,timestamp with time zone) restrict;
  drop function private.withdraw_attendance_v2_additional_identity_source(uuid,uuid,bigint,uuid) restrict;
  drop function private.withdraw_attendance_v2_identity_onboarding_source(uuid,uuid,uuid) restrict;
  drop function private.withdraw_attendance_v2_office_grant_source(uuid,uuid,uuid) restrict;
  drop function private.withdraw_attendance_v2_office_source_decision(uuid,uuid,uuid) restrict;
  drop function private.withdraw_attendance_v2_office_source_offer(uuid,uuid,uuid) restrict;
  drop function private.withdraw_attendance_v2_worker_binding_case(uuid,uuid,uuid) restrict;

  notify pgrst,'reload schema';
end $retire$;
