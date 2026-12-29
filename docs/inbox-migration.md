# 手动整理历史收件箱

旧平铺报告和日期目录可以长期共存。整理文件完全可选。工具只处理本机签出的数据目录，应用启动、同步、Agent 和安装流程都不会调用它。它不会运行 Git、推送文件、连接 GitHub 或改变设备的提醒进度。

## 准备

先让常用设备与投递工具都支持日期目录。使用同步到最新修订的独立私有副本，暂停在该副本上同时编辑、同步或运行第二个迁移进程。准备同一磁盘上位于副本之外的新恢复目录。请保留原始副本，任何路径清单、备份和输出都只能保存在私有位置。

以下命令从代码项目根目录运行。将两个变量替换为绝对路径。目录本身及其上级应为普通目录，不能通过符号链接重定向。恢复目录由工具创建。

```sh
CHECKOUT=/path/to/private-copy
RECOVERY=/path/to/private-recovery
node scripts/migrate-inbox.mjs preview "$CHECKOUT"
node scripts/migrate-inbox.mjs preview "$CHECKOUT" --paths
```

两次预览都只读。默认只给数量。第二条命令在本机显示相对路径、字节摘要和冲突位置，路径可能含任务名。检查下列情况。

- `moves` 统计需要从 `inbox/YYYY-MM-DD-<task>.json` 转到 `inbox/YYYY/MM/DD/<task>.json` 的报告。
- `duplicates` 统计两处 JSON 内容相同的报告。工具保留现有日期目录文件的原始字节，恢复副本中保留两份原件。
- `conflicts` 包括同一键内容不一致、无法识别的报告路径及无效内容。先人工确认原件，在副本上处理并重新预览。未知内容不会被覆盖。

## 执行与核对

```sh
node scripts/migrate-inbox.mjs apply "$CHECKOUT" "$RECOVERY"
node scripts/migrate-inbox.mjs verify "$CHECKOUT" "$RECOVERY"
node scripts/library.mjs verify "$CHECKOUT"
```

首次执行会先验证[完整离线归档](backup.md)，再把 `backup.json` 和 `manifest.json` 写入私有恢复目录并重新读回。清单绑定副本及备份摘要，所有可操作路径由已验证的原始资料重新计算。没有旧文件时不创建恢复目录，直接结束即可。

工具先检查整份计划，再逐项独占创建目标，回读核验后才移除旧位置。跨文件操作可以中断，确认完成前不要把中间目录提交到远端。保留可用备份并在独立分支检查完整的 Git 差异。核对当前远端期间的新增文件，把整批变更一起提交。远端推进时在新的副本上重新比对，避免强制覆盖。

输出中的 `before` 和 `after` 应一致。校验范围包括原有逻辑报告、候选编号、来源、审核状态、忽略原因、别名、问题链接、讨论引用和统计。历史投递的提醒键沿用日期和完整任务名，`notificationDelta` 应为零。迁移期间到达的新文件单独计数，超出当前清单的旧路径留给下一次预览。

只整理路径时，CLI、MCP 和网关能继续使用整理前的问题讨论索引。GitHub 模式核对文件版本，本机副本按日期和完整任务名识别不可变报告，读取原文时核验。已存在的两份报告仍需核对，工具不会把不同内容当成同一份报告。请勿改写原文或把新投递放在旧报告名下。

## 中断、回退与恢复演练

中断后保留原副本和同一恢复目录，按需选择继续或回退。两条命令均可重复执行。完成后的 `resume` 应报告零项变化。

```sh
node scripts/migrate-inbox.mjs resume "$CHECKOUT" "$RECOVERY"
node scripts/migrate-inbox.mjs rollback "$CHECKOUT" "$RECOVERY"
```

回退只处理清单列出的报告，恢复原始字节和原有重复项。后来的独立投递与其它编辑保留。路径被占用、字节发生变化、资料身份不匹配或校验失败时停止，请对照副本和归档检查原因。不要用旧备份直接覆盖正在使用的目录。

可在全新目录演练完整归档恢复，并与原始清单比对。

```sh
node scripts/backup.mjs verify "$RECOVERY/backup.json"
node scripts/backup.mjs restore "$RECOVERY/backup.json" /path/to/new-test-directory
node scripts/library.mjs verify /path/to/new-test-directory
```

归档与路径清单包含敏感资料。文件权限和摘要用于限制本地访问、发现损坏，无加密功能。不应将恢复目录、私有路径或输出贴到公开问题或 PR。
