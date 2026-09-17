# 扩展模块说明

## 页面扫描模块

文件：`src/content_script.js`

职责：确认当前页面为微博收藏页、扫描微博卡片、读取微博详情、规范化媒体与元数据，并向后台下载模块提交任务。它也负责在页面右下角展示运行状态。

输入：用户点击扩展图标后收到的 `start-scan` 消息，以及当前微博页面和登录状态。

输出：通过 `chrome.runtime.sendMessage` 发送 `enqueue-post` 消息。消息中的 `post` 包含微博 ID、作者、发布时间、正文、来源链接和媒体列表。

依赖：微博页面 DOM、微博状态接口、Chrome Extension Runtime API。

生命周期：只在匹配的微博页面中加载；一次只运行一个扫描循环。

## 后台下载模块

文件：`src/service_worker.js`

职责：维护内存下载队列、按顺序下载媒体、失败重试、写入 JSON 元数据，并通过本地存储实现去重。

输入：页面扫描模块发送的 `enqueue-post` 消息。

输出：下载到 `微博收藏归档/` 的文件，以及发回页面的 `download-progress` 状态消息。

依赖：Chrome Downloads、Storage、Tabs 和 Runtime API。

生命周期：由浏览器管理的 Manifest V3 Service Worker；队列存在于当前 Worker 生命周期中，持久化的完成记录保存在 `chrome.storage.local`。

## 扩展声明

文件：`src/manifest.json`

职责：定义扩展名称、版本、权限、允许访问的域名、后台入口和内容脚本入口。安装时应选择包含此文件的 `src` 目录。

## 模块边界

页面模块不直接写入文件；后台模块不解析网页 DOM。两者只通过明确的运行时消息连接，以避免页面解析与下载状态相互耦合。

