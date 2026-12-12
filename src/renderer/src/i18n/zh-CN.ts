/**
 * 简中字典（默认语言）。
 *
 * 结构约定：按组件/功能域分组的扁平两层对象，键名用英文语义命名。
 * 含插值的值用 {name} 占位（t() 负责替换）。
 */
export const zhCN = {
  // ── 通用 ──
  common: {
    cancel: '取消',
    confirm: '确认',
    save: '保存',
    done: '完成',
    retry: '重试',
    loading: '加载中…',
    image: '图片',
    video: '视频',
    unknownAuthor: '未知作者',
    close: '关闭',
    errorDetail: '{prefix}：{detail}'
  },

  // ── 顶栏 ──
  topBar: {
    history: '下载历史',
    library: '媒体库',
    settings: '设置',
    language: '切换语言',
    placeholder: '粘贴 Instagram 帖子 / Reels / 主页链接，或输入用户名…  (Ctrl+K)',
    paste: '粘贴',
    pasteTooltip: '读取剪贴板并解析',
    parse: '解析',
    login: '登录',
    loginTooltip: '登录 Instagram 账号（用于 Stories / 主页归档）',
    accountTooltip: '已登录 Instagram：@{name}（点击查看账号详情）',
    // 语言名以其自身文字显示，两本字典里的值保持一致
    languageZh: '简体中文',
    languageEn: 'English'
  },

  // ── 主页 / 空状态 ──
  home: {
    tagline: '本地优先的 Instagram 媒体归档',
    subtitle:
      '支持图片、Carousel 多图、Reels 视频与 Stories（需登录会话）。 全部解析在本地完成，不上传任何数据。',
    tryLabel: '试试：',
    exampleProfile: '@instagram 主页',
    examplePost: '示例帖子',
    steps: {
      paste: '粘贴链接',
      pasteDesc: '帖子 / Reels / 主页链接，或直接输入用户名',
      preview: '预览并选择',
      previewDesc: '点击卡片选择，Shift 连选，双击放大预览',
      batch: '批量下载',
      batchDesc: '最高质量原档保存，断点续传 · 自动归类',
      manage: '本地管理',
      manageDesc: '按 用户名 / 日期 / 类型 归档，可随时回访'
    },
    parsing: '正在解析…'
  },

  // ── 剪贴板检测 ──
  clipboard: {
    post: '检测到帖子链接',
    postDesc: '{kind} · {shortcode}',
    postAction: '立即解析',
    profile: '检测到主页链接',
    profileDesc: '@{username} 的主页媒体，可批量浏览与下载',
    profileAction: '打开主页',
    story: '检测到 Stories 链接',
    storyDesc: '@{username} 的限时动态（需要登录会话）',
    highlight: '检测到合集（Highlights）链接',
    highlightDesc: '精选合集暂不支持解析',
    bareName: '检测到 Instagram 用户名',
    generic: '检测到 Instagram 链接',
    dropDetected: '已检测到链接，正在解析…'
  },

  // ── 解析结果 ──
  parse: {
    failed: '解析失败',
    retry: '重试',
    login: '登录 Instagram',
    back: '返回',
    backTooltip: '返回主页（Esc 也可）',
    post: '帖子',
    stories: 'Stories',
    mediaCount: '{n} 个媒体',
    loadMore: '再加载 10 条',
    loadedCount: '已加载 {n} 条',
    loadedAll: '已加载全部 {n} 条',
    profileEmpty: '该主页没有可公开浏览的帖子',
    loadingMore: '正在加载…'
  },

  // ── 错误文案（worker/AppError code → 文案）：说明发生了什么 + 下一步做什么 ──
  error: {
    E_INVALID_URL: '链接无效：请输入 Instagram 帖子 / Reels / 主页链接，或直接输入用户名',
    E_PARSE_FAILED: '未解析到可下载的媒体：帖子可能已被删除，可返回重试或换个链接',
    E_IG_RATE_LIMIT: '访问过于频繁，Instagram 暂时限流：请等一两分钟再点重试，频繁重试会延长限制',
    E_IG_LOGIN_REQUIRED: '需要登录才能查看：点击下方按钮登录 Instagram（凭据只提交给官方）',
    E_IG_PRIVATE: '该账号为私密账号，无法获取',
    E_IG_NOT_FOUND: '没有找到这条内容：帖子或用户可能不存在、已改名或仅私密可见',
    E_WORKER_DOWN: '解析服务暂时不可用，正在尝试恢复：可点击下方重试；进行中的下载不受影响',
    E_NETWORK: '网络不稳定，内容没有加载完整：请检查网络后点击下方重试；已下载的文件不受影响',
    E_DISK: '磁盘写入失败：请检查下载目录所在磁盘的空间与权限，或在设置中更换目录',
    E_CANCELED: '已取消'
  },

  // ── 多选操作栏 ──
  selection: {
    selected: '已选',
    downloadSelected: '下载所选',
    selectAll: '全选',
    selectAllTitle: '全选 (Ctrl+A)',
    clear: '清除',
    clearTitle: '清除选择 (Esc)'
  },

  // ── 登录成功描述 ──
  login: {
    successDesc: '会话已加密保存在本机，Stories 与主页归档已可用',
    incomplete: '登录未完成，请重试',
    timeout: '登录超时或未完成安全验证，请重试'
  },

  // ── 图片 ──
  image: {
    expiredTooltip: '媒体链接已失效（Instagram CDN 链接会过期）'
  },

  // ── 网格卡片 / 查看器 ──
  grid: {
    copyLink: '复制链接',
    openInBrowser: '在浏览器打开',
    revealFile: '打开所在文件夹',
    noFilePath: '未找到文件路径',
    linkCopied: '链接已复制到剪贴板',
    copyFailed: '复制失败'
  },

  viewer: {
    prev: '上一张',
    next: '下一张',
    prevKey: '上一张 (←)',
    nextKey: '下一张 (→)',
    downloadThis: '下载此媒体',
    keysHint: '← → 翻页 · Enter 下载 · Esc 关闭',
    keysHintNoDownload: '← → 翻页 · Esc 关闭',
    videoBroken: '视频无法播放（链接可能已过期）',
    openOriginal: '在新窗口打开原链接'
  },

  // ── 任务栏 ──
  task: {
    title: '任务',
    idle: '空闲',
    activeCount: '{n} 个进行中',
    completed: '{n} 已完成',
    failed: '{n} 未成功',
    clearCompleted: '清除已完成',
    clearTitle: '清除所有已结束的任务（含未成功的）',
    confirmClearTitle: '清除已结束的任务？',
    confirmClearBody:
      '将移除 {n} 条已结束任务的记录（含未成功的）。此操作不可撤销；已下载到磁盘的文件不受影响。',
    status_WAITING: '等待中',
    status_DOWNLOADING: '下载中',
    status_PAUSED: '已暂停',
    status_SUCCESS: '完成',
    status_FAILED: '失败',
    status_CANCELED: '已取消',
    pause: '暂停',
    resume: '继续',
    cancel: '取消',
    remove: '移除记录',
    openFolder: '打开所在文件夹',
    confirmRemoveTitle: '移除这条任务记录？',
    confirmRemoveBody: '「{name}」的任务记录将从列表移除；已保存到磁盘的文件不受影响。',
    errOffline: '网络未连接：请检查网络后点击重试',
    errNetwork: '网络连接中断：可能是网络波动，请点击重试',
    errDns: '无法连接到服务器：请检查网络或代理设置后重试',
    errForbidden: '内容被拒绝访问：链接可能已过期，请返回重新解析后再试',
    errGone: '内容已不存在：链接可能已失效，请返回重新解析后再试',
    errGeneric: '下载未完成：请点击重试；若反复失败，请返回重新解析该内容'
  },

  // ── 历史面板 ──
  history: {
    title: '下载历史',
    count: '{n} 条',
    clear: '清空',
    empty: '暂无下载记录',
    emptyAction: '去解析第一个链接',
    viewInApp: '在应用内查看',
    openExternal: '用系统默认程序打开',
    reveal: '在文件夹中显示',
    copyPath: '复制路径',
    pathCopied: '路径已复制',
    copyFailed: '复制失败',
    revealFailed: '无法打开文件夹',
    openFailed: '无法打开文件',
    fetchFailed: '获取历史记录失败',
    cleared: '历史记录已清空',
    clearFailed: '清空失败',
    confirmTitle: '清空下载历史？',
    confirmBody:
      '将删除全部 {n} 条历史记录。此操作不可撤销；已下载到磁盘的文件不会被删除。'
  },

  // ── 库面板（侧边） ──
  library: {
    title: '媒体库',
    fullscreenTitle: '切换到全屏媒体库（网格视图 + 更多筛选）',
    openItem: '打开',
    totalFiles: '共 {n} 个文件',
    imagesSuffix: '{n} 图片',
    videosSuffix: '{n} 视频',
    groupByAuthor: '按作者分组',
    showAll: '显示全部',
    searchPlaceholder: '搜索作者…',
    noMedia: '暂无媒体',
    noMediaHint: '下载的媒体会显示在这里',
    emptyAction: '去解析第一个链接',
    filesCount: '{n} 个文件',
    avgSize: '平均 {w}×{h}',
    loginWallRetry: '重试'
  },

  // ── 个人资料头部 ──
  profile: {
    privateAccount: '私密账号',
    posts: '帖子',
    followers: '粉丝',
    loadedSuffix: '（已加载 {n}）'
  },

  // ── 全屏媒体库 ──
  libFull: {
    back: '返回主页',
    collapse: '收起',
    title: '媒体库',
    refresh: '刷新',
    sortNewest: '最新优先',
    sortOldest: '最早优先',
    sortAuthor: '按作者',
    sortSize: '尺寸优先',
    sortTooltip: '切换排序方式',
    authorFilterTooltip: '按作者过滤',
    filters: '筛选',
    filtersTooltip: '作者与排序',
    clearSearch: '清除搜索',
    helpFilterSortLabel: '筛选 + 排序',
    filterAll: '全部',
    filterImage: '图片',
    filterVideo: '视频',
    allAuthors: '全部作者',
    empty: '媒体库为空，下载的媒体会出现在这里',
    noMatch: '没有匹配的内容',
    clearSelection: '取消全选',
    selectAll: '全选结果',
    downloadSelected: '下载所选 ({n})',
    help: '快捷键与操作说明',
    helpTitle: '操作说明',
    helpClick: '单击卡片',
    helpClickDesc: '打开应用内查看器（图片/视频都在应用内，不跳浏览器）',
    helpMulti: 'Ctrl/Shift + 单击',
    helpMultiDesc: '多选卡片（再点取消）；多选态下单击即切换选中',
    helpSelectAll: '底部「全选结果」',
    helpSelectAllDesc: '选中当前筛选出的全部内容，可一键批量下载',
    statsLine: '{total} 项 · 图片 {img} · 视频 {vid}',
    searchAll: '搜索作者 / shortcode / 文件名…',
    clearFilters: '清除过滤条件',
    selectedOf: '已选 {sel} / {total}',
    totalItems: '共 {n} 项',
    helpPrevNext: '查看器内上一张 / 下一张',
    helpEnter: '查看器内下载当前媒体',
    helpEsc: '逐级退出：帮助/下拉 → 清除多选 → 关闭查看器 → 收起全屏库',
    helpFilterSort: '类型（全部/图片/视频）、作者下拉、四种排序循环切换',
    helpArrows: '← → 方向键',
    loadFailed: '加载媒体库失败',
    escHint: 'Esc：选区 → 筛选 → 关闭'
  },

  // ── 设置面板 ──
  settings: {
    title: '设置',
    saved: '已保存',
    appearance: '外观',
    appearanceDesc: '界面主题，立即生效',
    themeLight: '浅色',
    themeDark: '深色',
    themeSystem: '跟随系统',
    languageAuto: '跟随系统',
    download: '下载',
    downloadDesc: '保存位置与并发',
    downloadDir: '下载目录',
    downloadDirHint: '文件按 用户名 / 日期 / 类型 自动归类',
    chooseDir: '选择新的下载目录',
    concurrency: '同时下载任务数',
    concurrencyHint: '并发越高越快，但更容易被 Instagram 限流；建议保持 3',
    concurrencyWarn: '{n} 并发可能触发 IG 限流',
    concurrencyOk: '{n} 个任务同时下载',
    change: '更改',
    openInFileManager: '在文件管理器中打开',
    anonymousFirstLong: '无登录优先（强烈建议保持开启）',
    anonymousFirstLongHint:
      '公开内容一律匿名获取，你的账号完全不进入请求路径，最大限度避免 IG 对自动化工具的风控与封号风险。关闭后公开请求也会携带会话（不推荐）。',
    warnAccountUseLong: '经由账号的操作前提醒',
    warnAccountUseLongHint:
      'Stories 等只能用账号完成的功能，执行前会明确提示「本操作将使用你的 IG 会话」，并提供取消入口。',
    autoCacheLong: '自动缓存浏览过的图片',
    autoCacheLongHint:
      '把头像与缩略图保存到本机；IG 的图片链接带签名几小时后就失效，缓存后图片永久可看。占用可在下方「存储与数据」清理。',
    accountDescLong: '用于主页归档与 Stories（需登录）',
    loggedInBadge: '已登录',
    loggedInAsShort: '已登录：@{name}',
    sessionEncryptedNote: '会话已加密保存在本机 · 点击顶栏头像查看详情',
    logoutShort: '退出',
    notLoggedInGuide:
      '点击下方按钮打开 Instagram 官方登录页，在其中登录你的账号即可。登录凭据直接提交给 Instagram，本应用不接触密码，仅加密保存会话 Cookie（绝不联网上传）。',
    waitingLogin: '等待登录…',
    statsLoading: '统计中…',
    behavior: '行为',
    behaviorDesc: '解析与剪贴板',
    autoClipboard: '剪贴板自动检测',
    autoClipboardHint: '窗口聚焦时检测剪贴板中的 IG 链接并提示',
    privacy: '隐私与账号安全',
    privacyDesc: '控制何时使用你的 IG 会话',
    anonymousFirstAlways: '内置策略，始终开启，不可关闭',
    warnAccountUse: '账号功能二次确认',
    account: 'Instagram 账号',
    login: '登录 Instagram',
    advanced: '高级',
    pasteCookie: '手动粘贴会话 Cookie',
    pasteCookieHint:
      '仅当无法打开登录窗口、或已有现成 Cookie 时使用。格式：sessionid=…（可包含多个 cookie，用 ; 分隔）',
    storage: '存储与数据',
    storageDesc: '本机占用与清理',
    imageCache: '图片缓存',
    filesCount: '{n} 个文件',
    cacheHint: '头像与缩略图缓存在本机，避免 Instagram 链接过期后图片无法显示。清空后再次浏览会重新缓存。',
    clearCache: '清空图片缓存',
    recordsCount: '{n} 条记录',
    historyHint: { pre: '清空的是历史列表，', bold: '已下载到磁盘的文件不会被删除', post: '。' },
    clearHistory: '清空下载历史',
    about: '关于',
    aboutDesc: '版本信息与开源仓库',
    repoLinkTitle: '在浏览器中打开开源仓库',
    starPromptPre: '如果这个项目帮你留住了想收藏的内容，欢迎到 GitHub 给一个',
    starPromptPost: '—— 这是对独立开发者最实在的鼓励，也能让更多人看到它。',
    confirmCacheTitle: '清空图片缓存？',
    confirmCacheBody:
      '将删除 {n} 个缓存文件（{size}）。此操作不可撤销；下次浏览时会重新缓存，缩略图首次显示会稍慢。',
    confirmCacheBodyGeneric: '将删除全部缓存文件。此操作不可撤销。',
    cacheCleared: '已清空图片缓存（{n} 个文件）',
    cacheClearedDesc: '下次浏览时会重新缓存，缩略图首次显示会稍慢',
    clearFailed: '清空失败',
    confirmHistoryTitle: '清空下载历史？',
    confirmHistoryBody:
      '将删除全部 {n} 条历史记录。此操作不可撤销；已下载到磁盘的文件不会被删除。',
    historyCleared: '已清空下载历史',
    historyClearedDesc: '已下载的文件不会被删除',
    confirmLogoutTitle: '退出 Instagram 登录？',
    confirmLogoutBody:
      '将清除本机保存的登录会话，主页归档与 Stories 将不可用，直到重新登录。',
    logoutLabel: '退出登录',
    loggedOut: '已退出登录并清除本地会话',
    logoutFailed: '退出失败',
    dirNotSet: '下载目录未设置',
    dirOpenFailed: '无法打开目录',
    cookieSavedNote: '会话已加密保存在本机',
    loginOk: '已登录 Instagram：@{name}',
    loginOkPlain: 'Instagram 登录成功',
    loginCancelled: '已取消登录',
    loginFailed: '未检测到登录状态，请重试',
    loginError: '登录失败'
  },

  // ── 账号面板 ──
  account: {
    title: 'Instagram 账号',
    unknownAccount: '未知账号',
    connected: '已连接 Instagram 账号',
    openProfile: '在浏览器中打开我的主页',
    profileShort: '主页',
    capabilities: '登录后可用的功能',
    capProfile: '主页帖子归档',
    capProfileHint: '批量浏览并下载某账号的主页媒体',
    capStories: 'Stories 查看',
    capStoriesHint: '读取当前有效的限时动态',
    capPrivate: '私密账号内容',
    capPrivateHint: '仅当你的账号已被对方接受关注时可用',
    policyTitle: '会话使用策略（账号安全）',
    policyNever: '默认绝不使用你的账号。',
    policyNeverBody:
      '公开内容（帖子 / Reels / 主页）一律匿名获取，你的会话不进入请求路径，IG 无法把这些请求与你的账号关联。',
    policyOnly: '仅当功能只能通过账号完成时（查看 Stories、私密账号内容）才会经由会话访问，且执行前会明确提醒。这是为保护你的账号设计的最小暴露原则。',
    policyRollback:
      '回退方式：如担心账号风险，可随时点「退出登录」清除本机会话；未登录状态下除 Stories / 私密内容外的全部功能仍然可用。',
    sessionStatus: '会话状态',
    statusPersisted: '已加密保存到本机',
    statusPartition: '浏览器分区已登录',
    sessionValid: '会话有效',
    sessionInvalid: '未检测到有效会话',
    statusEncryptedNote:
      '会话经系统密钥（safeStorage）加密后仅存于本机，不会上传到任何服务器。凭据始终直接提交给 Instagram，本应用不接触密码。',
    relogin: '重新登录',
    processing: '处理中…',
    logout: '退出登录',
    login: '登录 Instagram',
    notLoggedInTitle: '尚未登录 Instagram',
    notLoggedInHint:
      '登录后可归档任意账号的主页帖子、查看 Stories。点击下方按钮会打开 Instagram 官方登录页，在其中登录即可。',
    credentialsNote: '凭据直接提交给 Instagram，本应用不接触密码，仅加密保存会话 Cookie（绝不联网上传）。',
    waitingLogin: '等待登录…',
    loggedOut: '已退出登录并清除本地会话',
    logoutFailed: '退出失败',
  },

  // ── 账号风险确认 ──
  accountConfirm: {
    title: '此内容需要使用你的 Instagram 会话',
    body:
      'Stories / 精选合集只能经由登录账号查看（IG 官方机制）。本次访问会以你的账号身份进行，IG 可能将其识别为账号活动；如担心风险可选择取消，回退方式是清除会话（设置 → 账号）。',
    proceed: '继续访问'
  },

  // ── 下载提示 ──
  download: {
    queued: '已加入下载队列：{n} 项',
    queueFailed: '加入队列失败',
    workerDown: '解析服务异常，正在重启…',
    workerReviveBanner: '解析服务不可用，帖子/主页解析暂受影响；下载中的任务不受影响，可点击重试恢复',
    pythonMissingBanner:
      '未找到可用的 Python 运行环境，链接解析暂不可用（下载功能不受影响）。正常安装的发行版已内置 Python 运行时；若看到此提示，请参考 README「运行要求」重新安装，或安装 Python 3.11+ 后重试。',
    pythonVersionBanner:
      '检测到系统 Python 版本过低（需要 3.11+），链接解析暂不可用（下载功能不受影响）。请升级 Python 后点击重试；或重新安装带内置运行时的发行版。',
    pythonRetry: '重试检测',
    pythonReadyToast: '解析服务已恢复（Python {version}）',
  },


  // ── 拖拽 ──
  drag: {
    dropHere: '松开以上传链接'
  },

  // ── 历史公开内容发现 ──
  historical: {
    title: '查找历史公开档案',
    subtitle:
      '从公开索引、搜索 API 与网页档案中发现候选线索。线索不等于原始媒体；保存前会核验来源与许可。',
    targetLabel: '目标 Instagram 用户名',
    targetPlaceholder: '例如 dlwlrma',
    targetHint: '默认使用当前主页用户名；仅用于本次查询。',
    sourcesTitle: '来源',
    sourcesNote:
      '人工导入与公开来源都只产生候选与证据；第三方目录页面需逐站审核；不会向任何来源发送 Instagram 会话。',
    sourceManual: '人工导入',
    sourceBrave: 'Brave Search',
    sourceDirectory: '公开目录页面',
    sourceWayback: 'Wayback Machine',
    sourceNotes: {
      manual: 'CSV / JSON / TXT / 粘贴文本，用户可控且可审计',
      brave: '正式 Web Search API；配置 Key 后才可用',
      directory: '默认全部待审核；仅允许用户提供且已审核的页面，并先检查 robots',
      wayback: '只读取公开 CDX 与历史快照的元数据'
    },
    sourceStatus: {
      ready: '可用',
      not_configured: '未配置',
      review_required: '待审核',
      blocked: '受限'
    },
    directoryLabel: '公开页面 URL（可选）',
    directoryPlaceholder: 'https://…（仅已审核域名）',
    directoryNote: '只读取你明确提供的单个页面；不会爬取整站。',
    searchKeyTitle: '搜索 API Key',
    searchKeyHint: '密钥仅保存在本机（safeStorage 加密）；未配置时 Brave 来源不可用。',
    searchKeyPlaceholder: '粘贴 Brave Search API Key',
    searchKeySave: '保存密钥',
    searchKeyClear: '清除密钥',
    searchKeyConfigured: '已配置（{origin}）',
    searchKeyOrigins: {
      env: '环境变量',
      encrypted: '加密存储',
      session: '仅本次会话'
    },
    searchKeySessionNote: '系统加密不可用：密钥仅在本次运行内有效，不会写入磁盘。',
    actions: {
      discover: '查找公开历史记录',
      cancelRun: '取消查询',
      importFile: '导入 CSV / JSON / TXT',
      pasteToggle: '粘贴文本',
      pasteSubmit: '解析粘贴内容',
      commitImport: '确认导入',
      inspect: '核验媒体可用性',
      enqueue: '加入下载队列（{n}）',
      exportJson: '导出 JSON',
      exportCsv: '导出 CSV',
      openLink: '打开来源页面',
      refresh: '刷新',
      dismiss: '关闭提示'
    },
    pastePlaceholder: '每行一个 Instagram 帖子链接或 shortcode，也可粘贴 CSV 表头与数据',
    import: {
      title: '导入预览',
      summary: '共 {total} 行：有效 {valid}，无效 {invalid}，重复候选 {duplicates}',
      valid: '有效',
      invalid: '无效',
      duplicates: '重复',
      fileName: '文件：{name}',
      sampleTitle: '有效记录示例',
      errorsTitle: '无效行',
      errorLine: '第 {line} 行：{message}',
      errorMore: '另有 {n} 条未显示',
      confirm: '确认导入（{n} 条有效记录）',
      cancel: '取消',
      empty: '没有可导入的有效记录',
      hint: '导入只创建候选与证据；不会自动下载媒体。'
    },
    run: {
      title: '查询结果',
      status: '状态',
      sources: '来源数',
      candidates: '候选数',
      error: '部分来源失败：{detail}',
      interrupted: '上次查询未完成（应用退出或被中断）。',
      locked: '查询进行中：目标与来源暂不可修改。',
      PENDING: '等待中',
      RUNNING: '查询中…',
      PARTIAL: '部分完成',
      COMPLETED: '已完成',
      FAILED: '失败',
      CANCELED: '已取消'
    },
    summary: {
      review: '待人工核对',
      saveable: '可保存资产'
    },
    candidates: {
      title: '候选帖子',
      empty: '还没有候选。可以导入线索或查询公开来源。',
      loading: '正在加载候选…',
      identity: '归属',
      evidenceCount: '证据 {n}',
      assetCount: '媒体 {n}',
      downloadable: '可保存 {n}',
      publishedUnknown: '发布时间未知',
      confidence: {
        exact: '时间精确',
        approximate: '时间近似',
        unknown: '时间未知'
      }
    },
    identity: {
      verified_official_post: '已证实官方原帖',
      probable_official_post: '可能为官方原帖',
      fan_archive_reference: '粉丝档案线索',
      unverified_candidate: '未核验线索',
      rejected_mismatch: '明确不符'
    },
    detail: {
      title: '候选详情',
      evidence: '来源证据',
      assets: '媒体资产',
      noEvidence: '暂无证据',
      noAssets: '没有可用的媒体文件（仅元数据或预览）。',
      observedAt: '观察时间',
      authority: '作者声明',
      rights: '保存许可',
      rightsBasis: '许可依据',
      sha256: 'SHA-256',
      localPath: '本地文件',
      taskId: '下载任务',
      inspectHint: '核验只检查文件是否可公开访问，不代表允许保存。',
      selectAsset: '选择此项',
      selectHint: '从左侧选择候选，查看证据与媒体状态。',
      notDownloadable: '该资产当前不可加入下载队列'
    },
    assetStatus: {
      metadata_only: '仅元数据',
      preview_only: '仅预览',
      reference_only: '引用未核验',
      public_copy_available: '公开副本可访问',
      rights_review_required: '需要许可核查',
      access_restricted: '访问受限',
      unavailable: '不可用',
      queued: '已入队',
      downloaded_verified: '已保存并校验',
      download_failed: '下载失败'
    },
    rights: {
      owner_authorized: '账号所有者授权',
      explicit_license: '明确许可',
      source_terms_allow_personal_download: '来源条款允许个人保存',
      personal_reference_unverified: '个人参考（未核实）',
      unknown: '未知',
      prohibited: '禁止保存'
    },
    evidenceType: {
      official_index: '官方索引',
      search_result: '搜索结果',
      directory_record: '目录记录',
      fan_archive: '粉丝档案',
      web_archive: '网页档案',
      user_import: '人工导入'
    },
    notes: {
      title: '合规与保存边界',
      honest:
        '发现不等于核验：只有在文件真实写入并通过 SHA-256 校验后，才会显示“已保存并校验”。',
      noAutoDownload: '所有下载都需要你明确选择；软件不提供二次分发功能。',
      sourceTerms: '你需确保保存行为符合来源条款及适用法律。'
    },
    importErrors: {
      invalid_url: '无效的 Instagram 帖子链接',
      invalid_shortcode: '无效的 shortcode',
      missing_post_reference: '缺少帖子链接或 shortcode',
      invalid_field: '字段格式不合法',
      invalid_record: '记录结构不合法',
      invalid_json: 'JSON 格式不合法',
      too_many_records: '超过单次导入上限'
    },
    errors: {
      invalid: '输入不合法',
      sourceDisabled: '该来源当前不可用',
      sourceNotConfigured: '该来源尚未配置',
      sourceBlocked: '来源被策略拦截（未审核、robots 或访问限制）',
      rateLimited: '来源限流，请稍后再试',
      sourceFailed: '来源请求失败',
      parseChanged: '来源页面结构变化，已停止解析',
      importEmpty: '没有有效记录',
      importTooLarge: '文件或文本超过大小限制',
      importTokenInvalid: '导入预览已过期，请重新导入',
      runNotFound: '查询记录不存在',
      candidateNotFound: '候选不存在',
      assetNotFound: '媒体资产不存在',
      assetNotDownloadable: '该资产当前不可下载',
      rightsNotCleared: '保存许可未明确，不能下载',
      network: '网络请求失败',
      exportFailed: '导出失败',
      canceled: '已取消'
    },
    toast: {
      imported: '已导入 {n} 条记录',
      enqueued: '已加入下载队列：{n} 项',
      inspected: '媒体核验完成',
      exported: '已导出：{name}',
      keySaved: '搜索密钥已保存',
      keyCleared: '搜索密钥已清除'
    }
  },

  // ── 应用内更新 ──
  update: {
    check: '检查更新',
    settingsChecking: '正在检查更新…',
    settingsLatest: '已是最新版本',
    settingsAvailable: '发现新版本 v{version}',
    settingsCheckFailed: '检查更新失败，可稍后重试',
    settingsHint: '从 GitHub Releases 检查新版本',
    availableTitle: '发现新版本 v{version}',
    currentVersion: '当前 v{version}',
    downloadingTitle: '正在下载 v{version}',
    downloadedTitle: 'v{version} 已下载',
    installHint: '安装会关闭并重启应用，进行中的下载会暂停。',
    installing: '正在重启并安装更新…',
    updateNow: '立即更新',
    later: '稍后',
    hide: '后台进行',
    installNow: '重启并安装',
    manualDownload: '前往 GitHub 下载',
    viewNotes: '查看更多',
    notesTitle: '更新内容 v{version}',
    gotIt: '我知道了',
    close: '关闭更新提示',
    installConfirmTitle: '重启并安装更新？',
    installConfirmDesc: '应用将关闭并安装 v{version}，完成后自动重新启动。进行中的下载会暂停。',
    actionFailed: '更新操作失败：{detail}',
    error: '更新失败',
    errorHint: '请稍后重试，或前往 GitHub 手动下载。',
    checkFailed: '检查更新失败',
    checkTimeout: '检查更新超时',
    downloadFailed: '下载更新失败',
    installFailed: '安装更新失败',
    invalidVersion: '更新版本信息无效',
    unsupportedDevelopment: '开发模式不支持应用内更新',
    unsupportedUnpacked: '免安装目录运行不支持应用内更新，请使用安装包',
    unsupportedPortable: '便携版不支持应用内更新，请手动下载新版本',
    unsupportedNotAppImage: '当前 Linux 运行方式不支持应用内更新，请使用 AppImage',
    unsupportedPlatform: '当前平台不支持应用内更新',
    unsupportedDisabled: '应用内更新已被禁用'
  }

} as const

export type Dict = typeof zhCN

/** 扁平化的键路径联合类型（如 'topBar.parse' | 'settings.title' …） */
type Join<K, P> = K extends string
  ? P extends string
    ? `${K}.${P}`
    : never
  : never

type Leaves<T> = T extends string
  ? never
  : {
      [K in keyof T & string]: T[K] extends string ? K : Join<K, Leaves<T[K]>>
    }[keyof T & string]

export type MessageKey = Leaves<Dict>
