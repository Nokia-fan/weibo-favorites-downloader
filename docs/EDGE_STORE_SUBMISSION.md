# Microsoft Edge 插件商城提交资料

本文件用于在 Partner Center 填写商店资料。提交前请再次核对版本号和隐私政策。

## 基本信息

- 扩展名称：微博收藏媒体批量下载
- 版本：0.2.0
- 类别：生产力 / 下载管理
- 定价：免费
- 可见性：公开
- 网站 URL：https://github.com/Nokia-fan/weibo-favorites-downloader
- 支持 URL：https://github.com/Nokia-fan/weibo-favorites-downloader/issues
- 隐私政策 URL：https://github.com/Nokia-fan/weibo-favorites-downloader/blob/main/docs/PRIVACY.md

## 简短说明

批量备份微博“我的收藏”中的图片、视频和完整元数据，并按作者和日期自动整理。

## 完整说明

微博收藏媒体批量下载器是一款面向个人归档的 Microsoft Edge 扩展。用户在登录微博并打开“我的收藏”后，只需点击扩展图标，即可自动扫描当前收藏列表，将其中的图片、视频和 JSON 元数据保存到本机。

主要功能：

- 自动滚动和扫描微博收藏页
- 下载收藏微博中的图片与可用视频
- 按作者、日期和微博 ID 整理文件
- 保存正文、作者、发布时间和来源地址等 JSON 元数据
- 记录已完成项目，重复运行时自动跳过
- 下载失败时自动重试

隐私说明：扩展不保存账号密码，不会把登录信息、浏览记录或下载内容上传到作者或第三方服务器，也不会取消收藏、点赞或转发。所有下载内容仅保存在用户本机。

本工具仅用于备份用户有权访问和保存的内容。请遵守适用法律、微博服务条款和内容作者的授权要求。

## 权限说明

- `downloads`：把用户选择备份的媒体和 JSON 元数据保存到本机。
- `storage`：在本机记录已成功下载的项目，避免重复下载。
- `activeTab`：仅在用户主动点击扩展图标后，与当前微博收藏页交互。
- `https://weibo.com/*` 与 `https://www.weibo.com/*`：扫描收藏页并读取微博详情。
- 微博媒体域名：下载微博返回的图片和视频资源。

## 认证测试说明

1. 在 Microsoft Edge 中安装扩展。
2. 使用测试人员可用的微博账号登录 `https://weibo.com/`。
3. 打开“我的收藏”页面并等待收藏列表显示。
4. 点击工具栏中的扩展图标。
5. 页面右下角会显示扫描状态；媒体和 JSON 元数据会下载到默认下载目录的 `微博收藏归档` 文件夹。
6. 扩展不会修改收藏、点赞或转发状态。

测试依赖已登录的微博账号和至少一条包含图片或视频的收藏。项目作者不向审核人员提供或收集账号密码。

## 商店图片

- 扩展图标：`store-assets/store-logo-300.png`（300 × 300）
- 小型宣传图：`store-assets/small-promotional-tile-440x280.png`（440 × 280）
- 图标源文件：`store-assets/icon-source.png`
- 宣传图源文件：`store-assets/promotional-tile-source.png`

商店素材由 OpenAI 图像生成工具辅助创作，未使用微博或 Microsoft Edge 的官方标志。
