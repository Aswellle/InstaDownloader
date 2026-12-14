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
    library: '图库',
    settings: '设置',
    language: '切换语言',
    placeholder: '粘贴 Instagram 帖子 / Reels / 主页链接，或输入用户名…  (Ctrl+K)',
    paste: '粘贴',
    pasteTooltip: '读取剪贴板中的链接',
    parse: '读取',
    login: '登录',
    loginTooltip: '登录 Instagram（用于查看 Stories 和主页内容）',
    accountTooltip: '已登录 Instagram：@{name}（点击查看账号详情）',
    // 语言名以其自身文字显示，两本字典里的值保持一致
    languageZh: '简体中文',
    languageEn: 'English'
  },

  // ── 主页 / 空状态 ──
  home: {
    tagline: '在本地保存 Instagram 图片和视频',
    subtitle:
      '支持图片、多图帖子、Reels 视频和 Stories（需要登录）。所有处理都在本机完成，不会上传你的数据。',
    tryLabel: '试试：',
    exampleProfile: '@instagram 主页',
    examplePost: '示例帖子',
    historical: '查找公开的历史帖子',
    historicalHint: '主页没有可浏览的帖子时，可以从公开存档、搜索服务或你导入的文件里查找线索。',
    steps: {
      paste: '粘贴链接',
      pasteDesc: '帖子 / Reels / 主页链接，或直接输入用户名',
      preview: '预览并选择',
      previewDesc: '点击卡片选择，Shift 连选，双击放大预览',
      batch: '批量下载',
      batchDesc: '保存最高画质原图/原视频，中断后可继续，自动整理',
      manage: '本地管理',
      manageDesc: '按用户名、日期和类型整理，随时可以回来查看'
    },
    parsing: '正在读取链接…'
  },

  // ── 剪贴板检测 ──
  clipboard: {
    post: '检测到帖子链接',
    postDesc: '{kind} · 编号 {shortcode}',
    postAction: '立即读取',
    profile: '检测到主页链接',
    profileDesc: '@{username} 的主页内容，可浏览并批量下载',
    profileAction: '打开主页',
    story: '检测到 Stories 链接',
    storyDesc: '@{username} 的限时动态（需要先登录）',
    highlight: '检测到合集（Highlights）链接',
    highlightDesc: '精选合集暂不支持，请打开原链接查看',
    bareName: '检测到 Instagram 用户名',
    generic: '检测到 Instagram 链接',
    dropDetected: '已检测到链接，正在读取…'
  },

  // ── 解析结果 ──
  parse: {
    failed: '读取失败',
    retry: '重试',
    login: '登录 Instagram',
    back: '返回',
    backTooltip: '返回主页（Esc 也可）',
    post: '帖子',
    stories: 'Stories',
    mediaCount: '{n} 个内容',
    loadMore: '再加载 10 条',
    loadedCount: '已加载 {n} 条',
    loadedAll: '已加载全部 {n} 条',
    profileEmpty: '该主页没有可公开浏览的帖子',
    loadingMore: '正在加载…'
  },

  // ── 错误文案（worker/AppError code → 文案）：说明发生了什么 + 下一步做什么 ──
  error: {
    E_INVALID_URL: '链接无效：请输入 Instagram 帖子 / Reels / 主页链接，或直接输入用户名',
    E_PARSE_FAILED: '没有找到可下载的内容：帖子可能已被删除。请返回重试，或换一个链接。',
    E_IG_RATE_LIMIT: '访问太频繁，Instagram 暂时限制了访问。请等一两分钟再重试；频繁重试会让限制更久。',
    E_IG_LOGIN_REQUIRED: '需要登录才能查看。点击下方按钮登录 Instagram；账号密码只会提交给 Instagram。',
    E_IG_PRIVATE: '这是一个私密账号，无法查看其中的内容。',
    E_IG_NOT_FOUND: '没有找到这条内容。帖子或用户可能不存在、改了名字，或者只对关注者可见。',
    E_IG_VISIBILITY_UNKNOWN: '无法确认这个主页是否公开。为避免把私密内容当成公开内容，已停止操作，请稍后重试。',
    E_IG_REDIRECT_BLOCKED: '链接跳转到了不受信任的位置，已阻止访问。',
    E_RESPONSE_TOO_LARGE: '返回的内容异常大，已停止读取以保护应用。请稍后重试。',
    E_REQUEST_BUDGET: '这次读取尝试了太多地址，已安全停止。请稍后重试。',
    E_REQUEST_DEADLINE: '这次读取用时过长，已安全停止。请稍后重试。',
    E_HTTP_ERROR: 'Instagram 返回了无法处理的响应，请稍后重试。',
    E_WORKER_BUSY: '同时处理的请求太多，请等当前操作完成后再试。',
    E_WORKER_DOWN: '暂时无法读取链接，正在自动恢复。可以点击下方重试；正在下载的任务不受影响。',
    E_NETWORK: '网络不稳定，内容没有加载完整。请检查网络后重试；已经下载的文件不受影响。',
    E_DISK: '无法保存文件：请检查下载文件夹所在位置的空间和权限，或在设置中换一个文件夹。',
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
    successDesc: '登录信息已安全保存在这台电脑上，现在可以查看 Stories 和主页内容。',
    incomplete: '登录未完成，请重试',
    timeout: '登录没有完成，可能需要先通过 Instagram 的安全验证。请重试。'
  },

  // ── 图片 ──
  image: {
    expiredTooltip: '图片链接已失效（Instagram 的图片地址会过期）'
  },

  // ── 网格卡片 / 查看器 ──
  grid: {
    copyLink: '复制链接',
    openInBrowser: '在浏览器打开',
    revealFile: '打开所在文件夹',
    noFilePath: '找不到这个文件的位置',
    linkCopied: '链接已复制到剪贴板',
    copyFailed: '复制失败'
  },

  viewer: {
    prev: '上一张',
    next: '下一张',
    prevKey: '上一张 (←)',
    nextKey: '下一张 (→)',
    downloadThis: '下载这条内容',
    keysHint: '← → 翻页 · Enter 下载 · Esc 关闭',
    keysHintNoDownload: '← → 翻页 · Esc 关闭',
    videoBroken: '视频无法播放，链接可能已经过期。',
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
    clearTitle: '清除所有已结束的下载记录（包括未成功的）',
    confirmClearTitle: '清除已结束的下载记录？',
    confirmClearBody:
      '将移除 {n} 条已结束的下载记录（包括未成功的）。删除后无法恢复；已经下载到电脑上的文件不会被删除。',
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
    confirmRemoveTitle: '移除这条下载记录？',
    confirmRemoveBody: '「{name}」的下载记录会从列表中移除；已经保存到电脑上的文件不会被删除。',
    errOffline: '没有网络连接。请检查网络后重试。',
    errNetwork: '网络连接中断了，可能是网络波动。请点击重试。',
    errDns: '无法连接到服务器。请检查网络连接后重试；如果使用了网络加速工具，也请检查它的设置。',
    errForbidden: '暂时无法访问这条内容，链接可能已经过期。请返回重新读取后再试。',
    errGone: '这条内容已经不存在，链接可能失效了。请返回重新读取后再试。',
    errGeneric: '下载没有完成。请点击重试；如果多次失败，请返回重新读取这条内容。'
  },

  // ── 历史面板 ──
  history: {
    title: '下载历史',
    count: '{n} 条',
    clear: '清空',
    empty: '暂无下载记录',
    emptyAction: '去读取第一个链接',
    viewInApp: '在应用内查看',
    openExternal: '用电脑上的默认程序打开',
    reveal: '在文件夹中显示',
    copyPath: '复制路径',
    pathCopied: '路径已复制',
    copyFailed: '复制失败',
    revealFailed: '无法打开文件夹',
    openFailed: '无法打开文件',
    fetchFailed: '无法加载下载历史',
    cleared: '下载历史已清空',
    clearFailed: '操作失败，请重试',
    confirmTitle: '清空下载历史？',
    confirmBody:
      '将删除全部 {n} 条历史记录。删除后无法恢复；已经下载到电脑上的文件不会被删除。'
  },

  // ── 库面板（侧边） ──
  library: {
    title: '图库',
    fullscreenTitle: '全屏查看图库（网格视图和更多筛选）',
    openItem: '打开',
    totalFiles: '共 {n} 个文件',
    imagesSuffix: '{n} 张图片',
    videosSuffix: '{n} 个视频',
    groupByAuthor: '按作者分组',
    showAll: '显示全部',
    searchPlaceholder: '搜索作者…',
    noMedia: '暂无内容',
    noMediaHint: '下载的图片和视频会显示在这里',
    emptyAction: '去读取第一个链接',
    filesCount: '{n} 个文件',
    avgSize: '平均尺寸 {w}×{h}',
    loginWallRetry: '重试'
  },

  // ── 个人资料头部 ──
  profile: {
    privateAccount: '私密账号',
    posts: '帖子',
    followers: '粉丝',
    loadedSuffix: '（已加载 {n}）'
  },

  // ── 全屏图库 ──
  libFull: {
    back: '返回主页',
    collapse: '收起',
    title: '图库',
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
    empty: '图库为空，下载的图片和视频会出现在这里',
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
    searchAll: '搜索作者、帖子编号或文件名…',
    clearFilters: '清除过滤条件',
    selectedOf: '已选 {sel} / {total}',
    totalItems: '共 {n} 项',
    helpPrevNext: '查看器内上一张 / 下一张',
    helpEnter: '在查看器中下载当前内容',
    helpEsc: '逐级退出：帮助/下拉 → 清除多选 → 关闭查看器 → 收起全屏库',
    helpFilterSort: '类型（全部/图片/视频）、作者下拉、四种排序循环切换',
    helpArrows: '← → 方向键',
    loadFailed: '无法加载图库',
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
    downloadDesc: '保存位置和同时下载数量',
    downloadDir: '下载文件夹',
    downloadDirHint: '文件按 用户名 / 日期 / 类型 自动归类',
    chooseDir: '选择新的下载文件夹',
    concurrency: '同时下载任务数',
    concurrencyHint: '同时下载的任务越多，速度可能越快，但也更容易被 Instagram 暂时限制。建议保持 3 个。',
    concurrencyWarn: '同时下载 {n} 个任务可能被 Instagram 暂时限制访问',
    concurrencyOk: '{n} 个任务同时下载',
    change: '更改',
    openInFileManager: '在文件管理器中打开',
    anonymousFirstLong: '优先不使用账号（强烈建议开启）',
    anonymousFirstLongHint:
      '下载公开内容时不会使用你的账号，Instagram 也无法把这些请求和你的账号关联起来，可以降低账号被限制的风险。关闭后，公开内容也会带上你的登录信息（不推荐）。',
    warnAccountUseLong: '使用账号前先提醒',
    warnAccountUseLongHint:
      '查看 Stories 等必须登录的功能前，会先提醒你「这次操作会使用你的 Instagram 登录状态」，你可以选择取消。',
    autoCacheLong: '自动保存看过的图片',
    autoCacheLongHint:
      '把头像和缩略图保存在这台电脑上。Instagram 的图片链接几小时后就会失效，保存后仍能正常显示。占用的空间可以在下方「存储与数据」中清理。',
    accountDescLong: '用于查看主页内容和 Stories（需要登录）',
    loggedInBadge: '已登录',
    loggedInAsShort: '已登录：@{name}',
    sessionEncryptedNote: '登录信息已安全保存在这台电脑上 · 点击顶栏头像查看详情',
    logoutShort: '退出',
    notLoggedInGuide:
      '点击下方按钮会打开 Instagram 官方登录页，请在那里登录。账号密码只会提交给 Instagram，本应用不会接触；登录状态会安全地保存在这台电脑上，不会上传。',
    waitingLogin: '等待登录…',
    statsLoading: '统计中…',
    behavior: '行为',
    behaviorDesc: '链接读取与剪贴板',
    autoClipboard: '剪贴板自动检测',
    autoClipboardHint: '窗口处于前台时，自动识别剪贴板里的 Instagram 链接并提示',
    privacy: '隐私与账号安全',
    privacyDesc: '控制什么时候使用你的 Instagram 登录状态',
    anonymousFirstAlways: '这是应用的默认保护，始终开启，不能关闭',
    warnAccountUse: '使用账号前再次确认',
    account: 'Instagram 账号',
    login: '登录 Instagram',
    advanced: '高级',
    pasteCookie: '手动粘贴登录信息（高级）',
    pasteCookieHint:
      '通常不需要使用。仅当登录窗口打不开，或你已经有现成的登录信息时使用。格式：sessionid=…（可以包含多个值，用分号隔开）',
    storage: '存储与数据',
    storageDesc: '本机占用空间与清理',
    imageCache: '临时图片',
    filesCount: '{n} 个文件',
    cacheHint: '头像和缩略图会保存在这台电脑上，这样 Instagram 的图片地址过期后仍能显示。清空后，下次浏览会重新保存。',
    clearCache: '清理临时图片',
    recordsCount: '{n} 条记录',
    historyHint: { pre: '清空的是历史列表，', bold: '已经下载到电脑上的文件不会被删除', post: '。' },
    clearHistory: '清空下载历史',
    about: '关于',
    aboutDesc: '版本信息与源代码',
    repoLinkTitle: '在浏览器中打开源代码页面',
    starPromptPre: '如果这个项目帮你留住了想收藏的内容，欢迎到 GitHub 给一个',
    starPromptPost: '—— 这是对独立开发者最实在的鼓励，也能让更多人看到它。',
    confirmCacheTitle: '清理临时图片？',
    confirmCacheBody:
      '将删除 {n} 个临时图片文件（{size}）。删除后无法恢复；下次浏览时会重新保存，第一次显示可能稍慢。',
    confirmCacheBodyGeneric: '将删除全部临时图片文件。删除后无法恢复。',
    cacheCleared: '已清理临时图片（{n} 个文件）',
    cacheClearedDesc: '下次浏览时会重新保存，第一次显示可能稍慢',
    clearFailed: '操作失败，请重试',
    confirmHistoryTitle: '清空下载历史？',
    confirmHistoryBody:
      '将删除全部 {n} 条历史记录。删除后无法恢复；已经下载到电脑上的文件不会被删除。',
    historyCleared: '已清空下载历史',
    historyClearedDesc: '已经下载的文件不会被删除',
    confirmLogoutTitle: '退出 Instagram 登录？',
    confirmLogoutBody:
      '将清除这台电脑上保存的登录信息。退出后无法查看主页内容和 Stories，重新登录即可恢复。',
    logoutLabel: '退出登录',
    loggedOut: '已退出登录，保存在本机的登录信息已清除',
    logoutFailed: '退出登录失败，请重试',
    dirNotSet: '还没有选择下载文件夹',
    dirOpenFailed: '无法打开文件夹',
    cookieSavedNote: '登录信息已安全保存在这台电脑上',
    loginOk: '已登录 Instagram：@{name}',
    loginOkPlain: 'Instagram 登录成功',
    loginCancelled: '已取消登录',
    loginFailed: '没有检测到登录成功，请重试',
    loginError: '登录失败'
  },

  // ── 账号面板 ──
  account: {
    title: 'Instagram 账号',
    unknownAccount: '未知账号',
    connected: '已登录 Instagram 账号',
    openProfile: '在浏览器中打开我的主页',
    profileShort: '主页',
    capabilities: '登录后可用的功能',
    capProfile: '查看主页内容',
    capProfileHint: '浏览并批量下载某个账号的主页内容',
    capStories: '查看 Stories',
    capStoriesHint: '查看当前有效的限时动态',
    capPrivate: '私密账号内容',
    capPrivateHint: '只有对方接受了你的关注请求后才可用',
    policyTitle: '登录信息使用说明（账号安全）',
    policyNever: '默认绝不使用你的账号。',
    policyNeverBody:
      '下载公开内容（帖子、Reels、主页）时不会使用你的账号，Instagram 无法把这些请求和你的账号关联起来。',
    policyOnly: '只有查看 Stories、私密账号内容等必须登录的功能才会使用你的账号，并且会提前提醒。',
    policyRollback:
      '如果担心账号安全，可以随时点「退出登录」清除本机的登录信息。退出后，除了 Stories 和私密内容，其他功能仍然可用。',
    sessionStatus: '登录状态',
    statusPersisted: '已安全保存在这台电脑上',
    statusPartition: '登录窗口仍保持登录',
    sessionValid: '登录仍然有效',
    sessionInvalid: '没有检测到有效的登录状态',
    statusEncryptedNote:
      '登录信息会使用系统提供的安全存储保存在这台电脑上，不会上传到任何服务器。账号密码始终只提交给 Instagram，本应用不会接触。',
    relogin: '重新登录',
    processing: '处理中…',
    logout: '退出登录',
    login: '登录 Instagram',
    notLoggedInTitle: '尚未登录 Instagram',
    notLoggedInHint:
      '登录后可以保存任意账号的主页内容，并查看 Stories。点击下方按钮会打开 Instagram 官方登录页，在那里登录即可。',
    credentialsNote: '账号密码只会提交给 Instagram，本应用不会接触；登录信息会安全地保存在这台电脑上，不会上传。',
    waitingLogin: '等待登录…',
    loggedOut: '已退出登录，保存在本机的登录信息已清除',
    logoutFailed: '退出登录失败，请重试',
  },

  // ── 账号风险确认 ──
  accountConfirm: {
    title: '查看此内容需要使用你的 Instagram 登录状态',
    body:
      'Stories 和精选合集只能登录后查看，这是 Instagram 的规则。这次访问会使用你的账号，Instagram 可能会把它记为账号活动。如果介意，可以选择取消；之后也可以在「设置 → 账号」中退出登录。',
    proceed: '继续访问'
  },

  // ── 下载提示 ──
  download: {
    queued: '已加入下载列表：{n} 项',
    rejected: '有 {n} 项没有加入：链接无效、不是公开网址，或一次选择太多',
    queueFailed: '无法开始下载',
    workerDown: '读取链接的服务出了点问题，正在自动恢复…',
    workerReviveBanner: '暂时无法读取新链接（帖子和主页），正在下载的任务不受影响。点击重试即可恢复。',
    pythonMissingBanner:
      '缺少读取链接所需的运行组件。正常安装的版本已经自带该组件；如果看到这条提示，请重新安装应用，或安装 Python 3.11 或更高版本后重试。下载功能不受影响。',
    pythonVersionBanner:
      '读取链接所需的组件版本过低（需要 3.11 或更高）。请升级后重试，或重新安装自带该组件的版本。下载功能不受影响。',
    pythonRetry: '重新检测',
    pythonReadyToast: '链接读取已恢复（Python {version}）',
  },


  // ── 拖拽 ──
  drag: {
    dropHere: '松开即可读取链接'
  },

  // ── 历史公开内容发现 ──
  historical: {
    title: '查找公开的历史帖子',
    subtitle:
      '从公开网页和搜索服务中查找可能相关的帖子。找到的只是线索，不一定是原图或原视频；保存前会检查来源和是否允许保存。',
    steps: {
      source: '选择来源',
      review: '查看线索',
      save: '检查并保存'
    },
    targetLabel: '要查找的 Instagram 用户名',
    targetPlaceholder: '例如 dlwlrma',
    targetHint: '只用于这次查找；不会向来源网站发送你的登录信息。',
    sourcesTitle: '来源',
    sourcesNoneAvailable: '当前没有可用的在线来源，可以先导入文件或粘贴帖子链接。',
    sourcesSelectHint: '选择至少一个可用来源，或直接导入文件、粘贴文本。',
    sourcesNote:
      '手动导入和公开来源都只会生成线索和来源记录；第三方网站需要逐个审核；不会向任何来源发送你的 Instagram 登录信息。',
    sourceManual: '人工导入',
    sourceBrave: 'Brave Search',
    sourceDirectory: '公开网页',
    sourceWayback: 'Wayback Machine',
    sourceNotes: {
      manual: 'CSV / JSON / TXT 或粘贴文本，由你提供，可随时检查',
      brave: '使用 Brave 搜索服务；填写密钥后才可用',
      directory: '默认都需要审核；只读取你提供并已审核的页面，并先检查网站的访问规则',
      wayback: '只读取公开的网页历史存档信息'
    },
    sourceStatus: {
      ready: '可用',
      not_configured: '未配置',
      review_required: '待审核',
      blocked: '受限'
    },
    directoryLabel: '公开网页地址（可选）',
    directoryPlaceholder: 'https://…（仅限已审核的网站）',
    directoryNote: '只读取你明确提供的单个页面；不会读取整个网站。',
    searchKeyTitle: '搜索服务密钥',
    searchKeyConfigure: '配置 Brave 搜索密钥',
    searchKeyCollapse: '收起',
    searchKeyHint: '密钥只会保存在这台电脑上；没有填写时，Brave 搜索不可用。',
    searchKeyPlaceholder: '粘贴 Brave 搜索密钥',
    searchKeySave: '保存密钥',
    searchKeyClear: '清除密钥',
    searchKeyConfigured: '已配置（{origin}）',
    searchKeyOrigins: {
      env: '环境变量',
      encrypted: '安全存储',
      session: '仅本次运行'
    },
    searchKeySessionNote: '系统安全存储不可用：密钥只在这次运行期间有效，不会保存到电脑上。',
    actions: {
      discover: '查找公开的历史帖子',
      cancelRun: '取消查找',
      importFile: '导入文件（CSV / JSON / TXT）',
      pasteToggle: '粘贴文本',
      pasteSubmit: '读取粘贴内容',
      commitImport: '确认导入',
      inspect: '检查文件能否访问',
      enqueue: '加入下载列表（{n}）',
      exportJson: '导出 JSON',
      exportCsv: '导出 CSV',
      openLink: '打开来源页面',
      refresh: '刷新',
      dismiss: '关闭提示'
    },
    pastePlaceholder: '每行一个 Instagram 帖子链接或帖子编号，也可以粘贴 CSV 表格内容',
    pasteHint: '每行一条；读取后会先显示预览，确认后才生成线索。',
    import: {
      title: '导入预览',
      summary: '共 {total} 行：有效 {valid} 行，无效 {invalid} 行，重复 {duplicates} 行',
      valid: '有效',
      invalid: '无效',
      duplicates: '重复',
      fileName: '文件：{name}',
      sampleTitle: '有效行示例',
      errorsTitle: '无效行',
      errorLine: '第 {line} 行：{message}',
      errorMore: '另有 {n} 条未显示',
      confirm: '确认导入（{n} 条有效记录）',
      cancel: '取消',
      empty: '没有可导入的有效记录',
      hint: '导入只会生成线索和来源记录，不会自动下载图片或视频。'
    },
    run: {
      title: '查找结果',
      status: '状态',
      sources: '来源数',
      candidates: '找到的帖子',
      evidence: '证据：新增 {new} / 复用 {linked}',
      error: '部分来源没有成功：{detail}',
      interrupted: '上次查找没有完成（应用退出或被中断）。',
      locked: '正在查找，暂时不能修改用户名和来源。',
      PENDING: '等待中',
      RUNNING: '查找中…',
      PARTIAL: '部分完成',
      COMPLETED: '已完成',
      FAILED: '失败',
      CANCELED: '已取消'
    },
    summary: {
      review: '需要人工确认',
      saveable: '可保存的文件'
    },
    candidates: {
      title: '找到的帖子',
      empty: '还没有找到帖子。可以导入线索，或从公开来源查找。',
      emptyImport: '导入线索文件',
      emptyPaste: '粘贴帖子链接',
      loading: '正在加载…',
      identity: '作者信息',
      evidenceCount: '来源记录 {n}',
      assetCount: '文件 {n}',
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
      fan_archive_reference: '粉丝存档线索',
      unverified_candidate: '未确认的线索',
      conflicted: '来源作者存在冲突',
      rejected_mismatch: '明确不符'
    },
    detail: {
      title: '线索详情',
      evidence: '来源记录',
      assets: '图片和视频',
      noEvidence: '暂无来源记录',
      noAssets: '没有可用的图片或视频文件（只有文字信息或预览）。',
      observedAt: '发现时间',
      authority: '来源标注的作者',
      rights: '是否允许保存',
      rightsBasis: '判断依据',
      sha256: '文件完整性检查',
      localPath: '本地文件',
      taskId: '下载任务',
      inspectHint: '检查只能确认文件能否公开访问，不代表允许保存。',
      selectAsset: '选择此项',
      selectHint: '从左侧选择一条线索，查看来源记录和文件状态。',
      notDownloadable: '这个文件暂时不能加入下载列表',
      downloading: '正在下载，完成后这里会自动更新。',
      savedTitle: '已保存 {n} 个文件到本机',
      savedHint: '历史归档会记录在下载历史里，和图库分开保存。',
      openHistory: '在下载历史中查看',
      openFile: '打开文件',
      revealFile: '在文件夹中显示'
    },
    assetStatus: {
      metadata_only: '仅有文字信息',
      preview_only: '仅预览',
      reference_only: '来源未确认',
      public_copy_available: '公开版本可访问',
      rights_review_required: '需要确认是否允许保存',
      access_restricted: '无法访问',
      unavailable: '不可用',
      queued: '已加入下载',
      downloaded_verified: '已保存并检查',
      download_failed: '下载失败'
    },
    rights: {
      owner_authorized: '账号所有者允许保存',
      explicit_license: '已明确允许保存',
      source_terms_allow_personal_download: '来源条款允许个人保存',
      personal_reference_unverified: '仅供个人参考（未确认）',
      unknown: '未知',
      prohibited: '禁止保存'
    },
    evidenceType: {
      official_index: '官方列表',
      search_result: '搜索结果',
      directory_record: '网页记录',
      fan_archive: '粉丝存档',
      web_archive: '网页存档',
      user_import: '人工导入'
    },
    notes: {
      title: '保存前请注意',
      honest:
        '找到线索不等于确认可用：只有文件真正保存到电脑上，并通过完整性检查后，才会显示“已保存并检查”。',
      noAutoDownload: '每次下载都需要你手动选择；本应用不提供转发或再发布功能。',
      sourceTerms: '请确保保存行为符合来源网站的规定和当地法律。'
    },
    importErrors: {
      invalid_url: '无效的 Instagram 帖子链接',
      invalid_shortcode: '无效的帖子编号',
      missing_post_reference: '缺少帖子链接或帖子编号',
      invalid_field: '内容格式不正确',
      invalid_record: '记录格式不正确',
      invalid_json: 'JSON 格式不正确',
      too_many_records: '一次导入的记录太多'
    },
    errors: {
      invalid: '输入内容不正确',
      sourceDisabled: '该来源当前不可用',
      sourceNotConfigured: '该来源还没有设置',
      sourceBlocked: '该来源暂时不可用（未审核、网站不允许访问或访问受限）',
      rateLimited: '来源网站访问太频繁，请稍后再试',
      sourceFailed: '无法访问该来源',
      parseChanged: '来源页面发生变化，已停止读取',
      importEmpty: '没有有效记录',
      importTooLarge: '文件或文本太大',
      importTokenInvalid: '导入预览已过期，请重新导入',
      runNotFound: '找不到这次查找',
      candidateNotFound: '找不到这条线索',
      assetNotFound: '找不到这个文件',
      assetNotDownloadable: '这个文件暂时不能下载',
      openFailed: '无法打开这个文件',
      revealFailed: '无法在文件夹中显示这个文件',
      rightsNotCleared: '还不能确定是否允许保存，因此暂时不能下载',
      network: '网络连接失败',
      exportFailed: '导出失败',
      canceled: '已取消'
    },
    toast: {
      imported: '已导入 {n} 条记录',
      enqueued: '已加入下载列表：{n} 项',
      inspected: '文件检查完成',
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
    settingsHint: '从 GitHub 发布页检查新版本',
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
    actionFailed: '更新没有完成：{detail}',
    error: '更新失败',
    errorHint: '请稍后重试，或前往 GitHub 手动下载。',
    checkFailed: '检查更新失败',
    checkTimeout: '检查更新用时过长，请稍后重试',
    downloadFailed: '下载更新失败',
    installFailed: '安装更新失败',
    invalidVersion: '更新信息有误，请稍后重试',
    unsupportedDevelopment: '当前是开发模式，不能使用应用内更新',
    unsupportedUnpacked: '当前是免安装版本，不能使用应用内更新。请下载安装包后安装。',
    unsupportedPortable: '当前是便携版，不能使用应用内更新。请手动下载新版本。',
    unsupportedNotAppImage: '当前 Linux 版本不支持应用内更新。请使用 AppImage 版本。',
    unsupportedPlatform: '当前系统不支持应用内更新',
    unsupportedDisabled: '应用内更新已关闭'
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
