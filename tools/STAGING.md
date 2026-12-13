# BYours 云端测试站

只使用虚构日记和测试图片。测试站网址可公开访问，日记需登录查看。测试 Worker 和 D1 均名为 `byours-staging`。工具从临时目录发布，单独生成配置，不上传照片、生产数据库或网盘配置。附件使用测试库内嵌图片，无法验证 Drive、R2 或视频。

先用项目的 `tools/Cloudflare-Login.cmd` 登录目标 Cloudflare 账号。以下命令在版本根目录运行。首次使用前请确认该账号没有同名站点。

1. 运行 `node tools/staging.mjs init` 创建测试库并发布测试站，保存 Wrangler 显示的测试网址。此时禁止创建首个账号。
2. 运行 `node tools/staging.mjs setup`，按提示输入单独生成的至少 16 位随机口令。若 Wrangler 提示创建 Worker，请取消并先完成第 1 步。请勿使用正式站的创建口令或密码。
3. 在测试网址确认页眉标有「测试站」，刷新后用上述口令创建测试账号，再从站内邀请第二位测试用户。请勿将创建口令发给受邀者。

后续运行 `node tools/staging.mjs deploy` 更新该测试站，保留测试数据。若首次创建测试库成功但发布中断，也可用此命令继续。请勿用正式站的 Setup 工具配置测试站。
