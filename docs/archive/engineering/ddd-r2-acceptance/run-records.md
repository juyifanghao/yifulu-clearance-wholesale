> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 可核验的运行记录

下表的 SHA-256 针对本机原始文件字节。随后的摘录保留原行号以便逐项查找。摘录未包含业务载荷。构建命令、版本归属和环境范围见[验收矩阵](acceptance.md)。

## A　固定基线 Maven verify

原件 `verify.txt` · SHA-256 `63368e62b6b893a53b85f41334c3cfb5fa31782e9391da0d9287549082422b39`。

~~~text
231  [INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.122 s -- in com.yifulu.market.AggregateCodeCompatibilityTest
264  [INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 3.776 s -- in com.yifulu.market.app.spring.MarketApplicationTests
266  [INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.004 s -- in com.yifulu.market.CheckoutPricingRulesTest
412  PASS T145_snapshot_upcaster_renames_fields_and_backfills_missing_primitives
430  PASS T163_pr53_windowed_payment_and_cross_day_refund_reconciliation
433  PASS T166_pr56_bank_late_claim_refund_provider_time_and_5k_reconcile
473  PASS W035_p0_refund_maker_checker_sweep_isolation_5xx_and_time_expire
476  PASS W038_pr56_wechat_refund_rfc3339_offset_time_cross_day_reconcile
478  PASS W040_pr61_terminal_abnormal_closed_refund_exit_and_maker_checker_http
480  PASS W042_pr63_partial_ship_plus_return_refund_keeps_all_delivered_false
489  PASS R408_mixed_batch_supplier_snapshot_recon_window_reprice_lock_and_delete_account_unblock
493  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 10.19 s -- in com.yifulu.market.OfflineVerificationTest
495  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.005 s -- in com.yifulu.market.RefundFulfillmentAllocationTest
497  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.010 s -- in com.yifulu.market.trigger.BuyerTradeResponseTest
499  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.068 s -- in com.yifulu.market.verification.CheckoutHttpContractTest
501  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 0.006 s -- in com.yifulu.market.verification.StableReceiptTypeTest
504  [INFO] Tests run: 6, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 1.642 s -- in com.yifulu.market.ArchitectureTest
508  [INFO] Tests run: 19, Failures: 0, Errors: 0, Skipped: 0
529  [INFO] market-types ....................................... SUCCESS [  1.016 s]
530  [INFO] market-api ......................................... SUCCESS [  0.356 s]
531  [INFO] market-domain ...................................... SUCCESS [  1.187 s]
532  [INFO] market-case ........................................ SUCCESS [  1.692 s]
533  [INFO] market-infrastructure .............................. SUCCESS [  0.804 s]
534  [INFO] market-trigger ..................................... SUCCESS [  0.729 s]
535  [INFO] market-app ......................................... SUCCESS [ 21.815 s]
537  [INFO] BUILD SUCCESS
~~~

## B　固定基线 Maven dependency:tree

原件 `dependency-tree.txt` · SHA-256 `16f122e228588427cfa712113b7c2564cb7d5e6adbd7c49b2d9de7112166a9e0`。

~~~text
98  [INFO] market-types ....................................... SUCCESS [  0.004 s]
99  [INFO] market-api ......................................... SUCCESS [  0.008 s]
100  [INFO] market-domain ...................................... SUCCESS [  0.005 s]
101  [INFO] market-case ........................................ SUCCESS [  0.009 s]
102  [INFO] market-infrastructure .............................. SUCCESS [  0.005 s]
103  [INFO] market-trigger ..................................... SUCCESS [  0.030 s]
104  [INFO] market-app ......................................... SUCCESS [  0.192 s]
106  [INFO] BUILD SUCCESS
~~~

## C　PR-06a 工作树历史 MySQL

原件 `E:/Temp/ddd-pr06-evidence-mysql-final.log` · SHA-256 `2ceccec99ad2390709630d7d4ba0506cc3c8dd4137f2909bfec01ce645ef006c`。

~~~text
812  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 2.076 s -- in com.yifulu.market.FlywayMySqlIT
814  PASS M001_real_mysql_insert_reload
815  PASS M002_rollback_discards_state_and_claim
816  PASS M003_write_explicit_new_version
817  PASS M004_stale_CAS_rejected
818  PASS M005_unique_claim_owner_conflict
819  PASS M006_multiple_connections_last_item
820  PASS M007_real_purchase_and_duplicate_key
821  PASS M019_checkout_second_stock_failure_rolls_back_first_stock_and_quote_claim
822  PASS M008_new_connection_reloads_exact_version
823  PASS M009_database_outbox_inbox
824  PASS M010_read_only_snapshot_does_not_block_on_active_write_lock
825  PASS M011_mysql_catalog_projection_sync_rollback_and_over_100_pagination
826  PASS M012_non_locking_merchant_reads_allow_concurrent_checkouts
827  PASS M013_concurrent_identical_idempotency_key_replays_cleanly_not_409
828  PASS M014_catalog_projection_listing_update_never_overwrites_concurrent_stock
829  PASS M015_concurrent_unique_claim_conflict_and_migrate_legacy_roles_non_blocking
830  PASS M016_concurrent_last_admin_unbind_and_request_refund_serialization
831  PASS M017_period_reconciliation_mysql_repeatable_read_and_aggregate_state
832  PASS M018_pr56_bank_late_claim_and_5k_reconcile_mysql
833  PASS M014_mysql_query_newest_keyset_pagination_and_update_promotion
835  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 6.738 s -- in com.yifulu.market.MySqlIT
901  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 18.72 s -- in com.yifulu.market.PiiEncryptionAndBackupIT
903  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 43.95 s -- in com.yifulu.market.SpringMySqlBrowserE2EIT
909  [INFO] Tests run: 6, Failures: 0, Errors: 0, Skipped: 0
929  [INFO] BUILD SUCCESS
~~~

## D　PR-00 历史 MySQL

原件 `E:/Temp/ddd-pr00-mysql-it.log` · SHA-256 `0bd8f0593544e1695a2a31ab2c9eb4d87df09d6aca757bd8bc33216796810437`。

~~~text
821  [ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 127.6 s <<< FAILURE! -- in com.yifulu.market.SpringMySqlBrowserE2EIT
842  [ERROR] Tests run: 6, Failures: 1, Errors: 0, Skipped: 0
862  [INFO] BUILD FAILURE
~~~

## E　旧版上传专项

原件 `E:/Temp/ddd-r2-red-mysql-final.log` · SHA-256 `f672d7492391b147153711a9a03dbed6b63bf985a0cf45156e44b5c18966bbd4`。

~~~text
294  [ERROR] Tests run: 7, Failures: 4, Errors: 0, Skipped: 0, Time elapsed: 5.324 s <<< FAILURE! -- in com.yifulu.market.EvidencePublicationIT
349  [ERROR]   EvidencePublicationIT.committedFileSurvivesLostAcknowledgementAndUnavailableReadback:164->assertPublished:148 Unexpected private evidence files ==> expected: <[E:\Temp\junit-5023242544197097901\file_f2eb7ab0718747a297623d4fbfe5909b.bin]> but was: <[]>
350  [ERROR]   EvidencePublicationIT.deadlockRetriesEvidenceTransactionOnceWithoutOrphanOrDuplicateAudit:175->assertPublished:148 Unexpected private evidence files ==> expected: <[E:\Temp\junit-6681516671864797885\file_05f25397d33e4573ade6efdb5c2295a0.bin]> but was: <[E:\Temp\junit-6681516671864797885\file_05f25397d33e4573ade6efdb5c2295a0.bin, E:\Temp\junit-6681516671864797885\file_ba02439355ab4b1d991da4272685ceef.bin]>
351  [ERROR]   EvidencePublicationIT.revocationBetweenFilePublicationAndFinalWritePreventsInvoiceCommit:253 Expected com.yifulu.market.types.BusinessException to be thrown, but nothing was thrown.
352  [ERROR]   EvidencePublicationIT.simultaneousIdenticalUploadsConvergeOnOneOriginalPublication:204->assertPublished:148 Unexpected private evidence files ==> expected: <[E:\Temp\junit-364994164228919885\file_5e236e4769cf4191887e2fc376501fce.bin]> but was: <[E:\Temp\junit-364994164228919885\file_037e0f228bef4f04a88da81dedf6e3fd.bin, E:\Temp\junit-364994164228919885\file_5e236e4769cf4191887e2fc376501fce.bin]>
354  [ERROR] Tests run: 7, Failures: 4, Errors: 0, Skipped: 0
~~~

## F　角色定义锁修复前

原件 `E:/Temp/evidence-race-y4cugpaa/7973a5d-final.log` · SHA-256 `945c1508f4471419ddb3fff3d9de39aa95513baab2c53018f5172b66ab808aa2`。

~~~text
366  [ERROR] Tests run: 10, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 22.05 s <<< FAILURE! -- in com.yifulu.market.EvidencePublicationIT
382  [ERROR]   EvidencePublicationIT.customRoleEditWaitsForAuthorizedInvoiceCommitThenRejectsReplay:366 Custom role revocation committed before the final invoice transaction released its lock ==> Expected com.yifulu.market.types.BusinessException to be thrown, but nothing was thrown.
384  [ERROR] Tests run: 10, Failures: 1, Errors: 0, Skipped: 0
~~~

## G　角色定义锁修复后

原件 `E:/Temp/evidence-race-y4cugpaa/fbfe23d-final.log` · SHA-256 `08bf900f284d63406082a22e24820956905a46e7453a2b4a3acee14dbe1b64f9`。

~~~text
359  [INFO] Tests run: 10, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 19.46 s -- in com.yifulu.market.EvidencePublicationIT
363  [INFO] Tests run: 10, Failures: 0, Errors: 0, Skipped: 0
383  [INFO] BUILD SUCCESS
~~~

## H　e0e0a16 集成红灯

原件 `E:/Temp/ddd-r2-e0e0a16-mysql.log` · SHA-256 `218e5ad536d8c6c83c1b9350f528b10cc5dbc93fdfd7dfed3e02b21f2d4e054f`。

~~~text
1064  RuntimeError: mysqldump output missing 'Dump completed' footer
1080  RuntimeError: mysqldump output missing 'Dump completed' footer
1115  RuntimeError: mysqldump output missing 'Dump completed' footer
1118  [ERROR] Tests run: 16, Failures: 1, Errors: 0, Skipped: 0
~~~

## I　758ba1e 集成全量历史日志

原件 `E:/Temp/ddd-r2-restore-758ba1e-integration-full.log` · SHA-256 `0aa2ea553c8ae6b7b31e3d92fd260cc9dabe6422e3a71a1f367d157c7838556d`。

~~~text
597  [INFO] Tests run: 31, Failures: 0, Errors: 0, Skipped: 0
859  [INFO] Tests run: 10, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 6.042 s -- in com.yifulu.market.EvidencePublicationIT
987  RESULT passed=21 failed=0 storage=MySQL
1056  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 44.09 s -- in com.yifulu.market.SpringMySqlBrowserE2EIT
1062  [INFO] Tests run: 16, Failures: 0, Errors: 0, Skipped: 0
1082  [INFO] BUILD SUCCESS
~~~

## J　错文件、错长度、错 SHA 修复后

原件 `E:/Temp/restore-reference-1795850758359/reference-green.log` · SHA-256 `3276a443ffad7786dbac18443ba286f9f2a9360cb6fb78d09247a57cf55564d2`。

~~~text
284  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 25.54 s -- in com.yifulu.market.PiiEncryptionAndBackupIT
307  [INFO] BUILD SUCCESS
~~~

## K　旧归档兼容与第二连接

原件 `E:/Temp/restore-reference-1795850758359/compat/result.log` · SHA-256 `58eb1ec32081531857844812860c35a12b3aea02c382ba8582a9bc1a6fb9e6de`。

~~~text
4  cd01044 archive + custom AAD + current restore: RESTORE_VERIFIED (1 referenced, 1 orphan)
5  stored key distinct from aggregate ID verified
6  second MySQL connection committed another valid Evidence after dump: refused, no archive
~~~

## L　目录缺失修复前

原件 `E:/Temp/restore-directory-1795849995759/red.log` · SHA-256 `4d8deafaac5a41ef6afd5477bf0f350eedc44d1064303306ffa50fb91c8281a3`。

~~~text
238  [ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 2.609 s <<< FAILURE! -- in com.yifulu.market.PiiEncryptionAndBackupIT
261  [ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0
~~~

## M　目录缺失修复后

原件 `E:/Temp/restore-directory-1795849995759/green.log` · SHA-256 `d40a3ddbd8214239c794c638ea3ff67a22d26197f470e1b36f68f3431f0dd2e1`。

~~~text
284  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 28.22 s -- in com.yifulu.market.PiiEncryptionAndBackupIT
307  [INFO] BUILD SUCCESS
~~~

## N　集成基线上叠加 footer 修复的定向运行

原件 `E:/Temp/restore-footer-1795851894485/verified.log` · SHA-256 `f8220babf72adbb8290371bcc2dd2b8e71f243f835dbb03407a009efd98d2533`。

~~~text
308  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 24.14 s -- in com.yifulu.market.PiiEncryptionAndBackupIT
332  [INFO] BUILD SUCCESS
~~~

## O　证据分支本地浏览器失败

原件 `E:/Temp/ddd-r2-evidence-mysql-final.log` · SHA-256 `44e98a29dd9dda1456d82164765c2433d9850aa7207d49eabcb73fd43c5aa998`。

~~~text
1016  [ERROR] Tests run: 1, Failures: 1, Errors: 0, Skipped: 0, Time elapsed: 42.76 s <<< FAILURE! -- in com.yifulu.market.SpringMySqlBrowserE2EIT
1037  [ERROR] Tests run: 16, Failures: 1, Errors: 0, Skipped: 0
~~~

## P　PR-06a 工作树浏览器结果

原件 `../ddd-pr06-evidence/verification/results/browser-spring-mysql-e2e-summary.json` · SHA-256 `de6a99add1c9fb49986cdff7aab6b56d0a17b4f4e1ee48bd0b525a5e314e1af9`。

passed=9，failed=0，exit_code=0。

B001 PASS、B002 PASS、B003 PASS、B004 PASS、B005 PASS、B006 PASS、B007 PASS、B008 PASS、B009 PASS。

## Q　旧版接受了三份应拒绝的归档

原件 `E:/Temp/restore-reference-1795850758359/cd01044-red.log` · SHA-256 `9779a12ffdc8ecf026b831fa6164f0557714f68dd6daf7c7c7c4e8927ac8cd06`。L291、293、295 分别记录 rejected-evidence.enc、rejected-hash.enc、rejected-size.enc，三次状态均为 ENCRYPTED_BACKUP_READY。紧随各行的断言记录实际退出码为 0；L375 汇总 1 项测试失败。修复版同一组三个负例见 J，旧包恢复见 K。

## R　核心改动集成真实 MySQL

原件 `E:/Temp/ddd-r2-core-check-mysql-final.log` · SHA-256 `103f99d2941c4cf697b40814afdeed785b37df6a0c26afe8f6d882656497183d`。L606 记录向回环地址上的 MySQL 8.0 测试库连接。L950–971 的 22 个 PASS 含单独命名的供应商场景和两个名称不同的 M014。

~~~text
581  [INFO] Tests run: 31, Failures: 0, Errors: 0, Skipped: 0
958  PASS M020_payment_capture_second_line_failure_rolls_back
959  PASS supplier_shipment_late_failure_rolls_back_and_concurrent_callback_records_once
972  RESULT passed=22 failed=0 storage=MySQL
973  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 7.631 s -- in com.yifulu.market.MySqlIT
1041  [INFO] Tests run: 1, Failures: 0, Errors: 0, Skipped: 0, Time elapsed: 42.29 s -- in com.yifulu.market.SpringMySqlBrowserE2EIT
1047  [INFO] Tests run: 16, Failures: 0, Errors: 0, Skipped: 0
1067  [INFO] BUILD SUCCESS
~~~
