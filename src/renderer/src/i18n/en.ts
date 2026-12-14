/**
 * English dictionary. Must stay structurally identical to zh-CN.ts —
 * t() walks both with the same key path, and a dev-time invariant check
 * (tests/unit/i18n.test.ts) fails if the trees drift apart.
 */
export const en = {
  common: {
    cancel: 'Cancel',
    confirm: 'Confirm',
    save: 'Save',
    done: 'Done',
    retry: 'Retry',
    loading: 'Loading…',
    image: 'Image',
    video: 'Video',
    unknownAuthor: 'Unknown author',
    close: 'Close',
    errorDetail: '{prefix}: {detail}'
  },

  topBar: {
    history: 'Download history',
    library: 'Library',
    settings: 'Settings',
    language: 'Switch language',
    placeholder: 'Paste an Instagram post / Reels / profile link, or type a username…  (Ctrl+K)',
    paste: 'Paste',
    pasteTooltip: 'Read the link on your clipboard',
    parse: 'Read',
    login: 'Log in',
    loginTooltip: 'Log in to Instagram (for Stories and profile content)',
    accountTooltip: 'Signed in as @{name} (click for account details)',
    languageZh: '简体中文',
    languageEn: 'English'
  },

  home: {
    tagline: 'Save Instagram photos and videos on your computer',
    subtitle:
      'Photos, multi-photo posts, Reels and Stories (login required). Everything happens on this computer — nothing is uploaded.',
    tryLabel: 'Try:',
    exampleProfile: '@instagram profile',
    examplePost: 'Example post',
    historical: 'Find public historical posts',
    historicalHint:
      'When a profile has no posts to browse, look for leads in public archives, search services, or a file you import.',
    steps: {
      paste: 'Paste a link',
      pasteDesc: 'Post / Reels / profile link, or type a username',
      preview: 'Preview & select',
      previewDesc: 'Click cards to select, Shift for ranges, double-click to zoom',
      batch: 'Batch download',
      batchDesc: 'Highest-quality originals, resume if interrupted, organized for you',
      manage: 'Manage locally',
      manageDesc: 'Organized by username, date and type — easy to find again'
    },
    parsing: 'Reading link…'
  },

  clipboard: {
    post: 'Post link detected',
    postDesc: '{kind} · post {shortcode}',
    postAction: 'Read now',
    profile: 'Profile link detected',
    profileDesc: '@{username}’s profile — browse and download',
    profileAction: 'Open profile',
    story: 'Stories link detected',
    storyDesc: '@{username}’s story (login required)',
    highlight: 'Highlights link detected',
    highlightDesc: 'Highlights are not supported yet — open the original link to view them',
    bareName: 'Instagram username detected',
    generic: 'Instagram link detected',
    dropDetected: 'Link detected, reading…'
  },

  parse: {
    failed: 'Could not read the link',
    retry: 'Retry',
    login: 'Log in to Instagram',
    back: 'Back',
    backTooltip: 'Back to home (Esc also works)',
    post: 'Post',
    stories: 'Stories',
    mediaCount: '{n} items',
    loadMore: 'Load 10 more',
    loadedCount: '{n} loaded',
    loadedAll: 'All {n} loaded',
    profileEmpty: 'This profile has no public posts to browse',
    loadingMore: 'Loading…'
  },

  error: {
    E_INVALID_URL: 'Invalid link: enter an Instagram post / Reels / profile link, or type a username',
    E_PARSE_FAILED: 'No downloadable content found. The post may have been deleted — go back and try again, or use another link.',
    E_IG_RATE_LIMIT: 'Instagram is temporarily limiting access because there were too many requests. Wait a minute or two, then try again; retrying too often can make the limit last longer.',
    E_IG_LOGIN_REQUIRED: 'You need to log in to view this. Click the button below to log in to Instagram; your login details go only to Instagram.',
    E_IG_PRIVATE: 'This is a private account, so its content cannot be viewed.',
    E_IG_NOT_FOUND: 'Nothing found here. The post or user may not exist, may have been renamed, or may only be visible to followers.',
    E_IG_VISIBILITY_UNKNOWN: 'Could not confirm whether this profile is public. The app stopped rather than treat private content as public; try again later.',
    E_IG_REDIRECT_BLOCKED: 'The link redirected to an untrusted location, so the request was blocked.',
    E_RESPONSE_TOO_LARGE: 'The response was unexpectedly large, so the app stopped reading to protect itself. Try again later.',
    E_REQUEST_BUDGET: 'This lookup tried too many addresses and stopped safely. Try again later.',
    E_REQUEST_DEADLINE: 'This lookup took too long and stopped safely. Try again later.',
    E_HTTP_ERROR: 'Instagram returned a response the app could not handle. Try again later.',
    E_WORKER_BUSY: 'Too many requests are in progress. Wait for the current operation to finish and try again.',
    E_WORKER_DOWN: 'Links cannot be read right now, and the app is trying to recover. Try again below; downloads already in progress are not affected.',
    E_NETWORK: 'The network is unstable and the content did not load fully. Check your connection and try again; files already downloaded are not affected.',
    E_DISK: 'Could not save the file. Check the free space and permissions for the download folder, or choose another folder in Settings.',
    E_CANCELED: 'Canceled'
  },

  login: {
    successDesc: 'Your login is saved securely on this computer. You can now view Stories and profile content.',
    incomplete: 'Login not completed, please try again',
    timeout: 'Login did not finish. You may need to complete a security check on Instagram. Please try again.'
  },

  selection: {
    selected: 'Selected',
    downloadSelected: 'Download selected',
    selectAll: 'Select all',
    selectAllTitle: 'Select all (Ctrl+A)',
    clear: 'Clear',
    clearTitle: 'Clear selection (Esc)'
  },

  // ── Image ──
  image: {
    expiredTooltip: 'This image link has expired (Instagram image links expire)'
  },

  grid: {
    copyLink: 'Copy link',
    openInBrowser: 'Open in browser',
    revealFile: 'Show in folder',
    noFilePath: 'Could not find the file location',
    linkCopied: 'Link copied to clipboard',
    copyFailed: 'Copy failed'
  },

  viewer: {
    prev: 'Previous',
    next: 'Next',
    prevKey: 'Previous (←)',
    nextKey: 'Next (→)',
    downloadThis: 'Download this item',
    keysHint: '← → navigate · Enter download · Esc close',
    keysHintNoDownload: '← → navigate · Esc close',
    videoBroken: 'This video cannot play. The link may have expired.',
    openOriginal: 'Open original link in a new window'
  },

  task: {
    title: 'Downloads',
    idle: 'Idle',
    activeCount: '{n} in progress',
    completed: '{n} completed',
    failed: '{n} failed',
    clearCompleted: 'Clear finished',
    clearTitle: 'Clear all finished downloads (including failed ones)',
    confirmClearTitle: 'Clear finished downloads?',
    confirmClearBody:
      'This removes {n} finished download records (including failed ones). This cannot be undone; files already saved to your computer are not deleted.',
    status_WAITING: 'Waiting',
    status_DOWNLOADING: 'Downloading',
    status_PAUSED: 'Paused',
    status_SUCCESS: 'Done',
    status_FAILED: 'Failed',
    status_CANCELED: 'Canceled',
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    remove: 'Remove record',
    openFolder: 'Show in folder',
    confirmRemoveTitle: 'Remove this download record?',
    confirmRemoveBody: 'The record for "{name}" will be removed from the list; files already saved to your computer are not deleted.',
    errOffline: 'No internet connection. Check your connection and try again.',
    errNetwork: 'The connection was interrupted, possibly because of a network hiccup. Try again.',
    errDns: 'Could not reach the server. Check your internet connection and try again; if you use a network accelerator, check its settings too.',
    errForbidden: 'This content cannot be accessed right now. The link may have expired; go back, read it again, and retry.',
    errGone: 'This content no longer exists. The link may be dead; go back, read it again, and retry.',
    errGeneric: 'The download did not finish. Try again; if it keeps failing, go back and read the content again.'
  },

  history: {
    title: 'Download history',
    count: '{n} items',
    clear: 'Clear',
    empty: 'No downloads yet',
    emptyAction: 'Read your first link',
    viewInApp: 'View in app',
    openExternal: 'Open with your default app',
    reveal: 'Show in folder',
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    copyFailed: 'Copy failed',
    revealFailed: 'Cannot open folder',
    openFailed: 'Cannot open file',
    fetchFailed: 'Could not load download history',
    cleared: 'History cleared',
    clearFailed: 'Could not finish. Please try again.',
    confirmTitle: 'Clear download history?',
    confirmBody:
      'This deletes all {n} download records. This cannot be undone; files already downloaded to your computer are not deleted.'
  },

  library: {
    title: 'Library',
    fullscreenTitle: 'View the full library (grid and more filters)',
    openItem: 'Open',
    totalFiles: '{n} files in total',
    imagesSuffix: '{n} images',
    videosSuffix: '{n} videos',
    groupByAuthor: 'Group by author',
    showAll: 'Show all',
    searchPlaceholder: 'Search authors…',
    noMedia: 'Nothing here yet',
    noMediaHint: 'Downloaded photos and videos will appear here',
    emptyAction: 'Read your first link',
    filesCount: '{n} files',
    avgSize: 'average {w}×{h}',
    loginWallRetry: 'Retry'
  },

  profile: {
    privateAccount: 'Private account',
    posts: 'Posts',
    followers: 'Followers',
    loadedSuffix: '({n} loaded)'
  },

  libFull: {
    back: 'Back home',
    collapse: 'Collapse',
    title: 'Library',
    refresh: 'Refresh',
    sortNewest: 'Newest first',
    sortOldest: 'Oldest first',
    sortAuthor: 'By author',
    sortSize: 'By size',
    sortTooltip: 'Change sort order',
    authorFilterTooltip: 'Filter by author',
    filters: 'Filters',
    filtersTooltip: 'Author & sort',
    clearSearch: 'Clear search',
    helpFilterSortLabel: 'Filter + sort',
    filterAll: 'All',
    filterImage: 'Images',
    filterVideo: 'Videos',
    allAuthors: 'All authors',
    empty: 'The library is empty — downloaded photos and videos will appear here',
    noMatch: 'No matching items',
    clearSelection: 'Deselect all',
    selectAll: 'Select all results',
    downloadSelected: 'Download selected ({n})',
    help: 'Shortcuts & actions',
    helpTitle: 'How to use',
    helpClick: 'Click a card',
    helpClickDesc: 'Open the in-app viewer (images and videos stay in the app)',
    helpMulti: 'Ctrl/Shift + click',
    helpMultiDesc: 'Multi-select cards (click again to deselect); while multi-selecting, a click toggles',
    helpSelectAll: '“Select all results” at the bottom',
    helpSelectAllDesc: 'Select everything matching the current filter, ready for batch download',
    statsLine: '{total} items · {img} images · {vid} videos',
    searchAll: 'Search author, post ID or filename…',
    clearFilters: 'Clear filters',
    selectedOf: 'Selected {sel} / {total}',
    totalItems: '{n} items',
    helpPrevNext: 'Previous / next in the viewer',
    helpEnter: 'Download the current item in the viewer',
    helpEsc: 'Exit step by step: help/dropdown → clear selection → close viewer → collapse library',
    helpFilterSort: 'Type (all/images/videos), author dropdown, four sort modes cycled',
    helpArrows: '← → arrow keys',
    loadFailed: 'Could not load the library',
    escHint: 'Esc: selection → filters → close'
  },

  settings: {
    title: 'Settings',
    saved: 'Saved',
    appearance: 'Appearance',
    appearanceDesc: 'UI theme, applies immediately',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSystem: 'System',
    languageAuto: 'System',
    download: 'Download',
    downloadDesc: 'Save location and simultaneous downloads',
    downloadDir: 'Download folder',
    downloadDirHint: 'Files are organized by username, date and type',
    chooseDir: 'Choose a new download folder',
    concurrency: 'Simultaneous downloads',
    concurrencyHint: 'Downloading more at once can be faster, but may make Instagram temporarily limit access. 3 is recommended.',
    concurrencyWarn: 'Downloading {n} at once may make Instagram temporarily limit access',
    concurrencyOk: '{n} downloads at once',
    change: 'Change',
    openInFileManager: 'Open in file manager',
    anonymousFirstLong: 'Prefer not to use your account (strongly recommended)',
    anonymousFirstLongHint:
      'Public content is downloaded without your account, so Instagram cannot link these requests to you. This lowers the risk of your account being limited. If turned off, public requests will also use your login (not recommended).',
    warnAccountUseLong: 'Warn before using your account',
    warnAccountUseLongHint:
      'Before features that need an account, such as Stories, the app will say “this will use your Instagram login” and let you cancel.',
    autoCacheLong: 'Save viewed images automatically',
    autoCacheLongHint:
      'Saves avatars and thumbnails on this computer. Instagram image links expire after a few hours, so saved copies keep working. You can clear them under “Storage & data” below.',
    accountDescLong: 'For viewing profile content and Stories (login required)',
    loggedInBadge: 'Logged in',
    loggedInAsShort: 'Logged in: @{name}',
    sessionEncryptedNote: 'Your login is saved securely on this computer · click the avatar in the top bar for details',
    logoutShort: 'Log out',
    notLoggedInGuide:
      'Click the button below to open Instagram\'s official login page and sign in there. Your Instagram password goes only to Instagram; this app never sees it. Your login is saved securely on this computer and is never uploaded.',
    waitingLogin: 'Waiting for login…',
    statsLoading: 'Counting…',
    behavior: 'Behavior',
    behaviorDesc: 'Reading links and clipboard',
    autoClipboard: 'Clipboard detection',
    autoClipboardHint: 'When the window is active, detect Instagram links on the clipboard and offer to read them',
    privacy: 'Privacy & account safety',
    privacyDesc: 'Control when your Instagram login is used',
    anonymousFirstAlways: 'Built-in protection — always on, cannot be turned off',
    warnAccountUse: 'Confirm before using your account',
    account: 'Instagram account',
    login: 'Log in to Instagram',
    advanced: 'Advanced',
    pasteCookie: 'Paste login information manually (advanced)',
    pasteCookieHint:
      'Usually not needed. Use this only if the login window will not open, or if you already have login information. Format: sessionid=… (you can include several values, separated by semicolons)',
    storage: 'Storage & data',
    storageDesc: 'Space used on this computer and cleanup',
    imageCache: 'Temporary images',
    filesCount: '{n} files',
    cacheHint:
      'Avatars and thumbnails are saved on this computer so they still show after Instagram image links expire. Clearing them means they will be saved again next time you browse.',
    clearCache: 'Clear temporary images',
    recordsCount: '{n} records',
    historyHint: { pre: 'Clearing removes the history list — ', bold: 'files already on your computer are not deleted', post: '.' },
    clearHistory: 'Clear download history',
    about: 'About',
    aboutDesc: 'Version and source code',
    repoLinkTitle: 'Open the source code page in your browser',
    starPromptPre: 'If this project helped you keep the content you love, consider giving it a',
    starPromptPost: 'on GitHub — the most tangible encouragement for a solo developer, and it helps others find it.',
    confirmCacheTitle: 'Clear temporary images?',
    confirmCacheBody:
      'This deletes {n} temporary image files ({size}). This cannot be undone; they will be saved again next time you browse, and thumbnails may load more slowly the first time.',
    confirmCacheBodyGeneric: 'This deletes all temporary image files. This cannot be undone.',
    cacheCleared: 'Temporary images cleared ({n} files)',
    cacheClearedDesc: 'They will be saved again next time you browse; thumbnails may load more slowly the first time',
    clearFailed: 'Could not finish. Please try again.',
    confirmHistoryTitle: 'Clear download history?',
    confirmHistoryBody:
      'This deletes all {n} download records. This cannot be undone; files already downloaded to your computer are not deleted.',
    historyCleared: 'Download history cleared',
    historyClearedDesc: 'Downloaded files are not deleted',
    confirmLogoutTitle: 'Log out of Instagram?',
    confirmLogoutBody:
      'This clears the login information saved on this computer. You will not be able to view profile content or Stories until you log in again.',
    logoutLabel: 'Log out',
    loggedOut: 'Logged out. The login information saved on this computer has been cleared.',
    logoutFailed: 'Could not log out. Please try again.',
    dirNotSet: 'No download folder selected yet',
    dirOpenFailed: 'Could not open the folder',
    cookieSavedNote: 'Your login is saved securely on this computer',
    loginOk: 'Logged in to Instagram: @{name}',
    loginOkPlain: 'Logged in to Instagram',
    loginCancelled: 'Login canceled',
    loginFailed: 'Login was not detected. Please try again.',
    loginError: 'Login failed'
  },

  account: {
    title: 'Instagram account',
    unknownAccount: 'unknown account',
    connected: 'Logged in to Instagram',
    openProfile: 'Open my profile in browser',
    profileShort: 'Profile',
    capabilities: 'What you can do after logging in',
    capProfile: 'View profile content',
    capProfileHint: 'Browse and download a profile’s content',
    capStories: 'View Stories',
    capStoriesHint: 'View currently active Stories',
    capPrivate: 'Private account content',
    capPrivateHint: 'Only when your follow request has been accepted',
    policyTitle: 'How your login is used (account safety)',
    policyNever: 'Your account is never used by default.',
    policyNeverBody:
      'Public content (posts, Reels, profiles) is downloaded without your account, so Instagram cannot link these requests to you.',
    policyOnly:
      'Only features that require an account, such as viewing Stories or private content, use your login, and you will be warned first. This keeps your account as private as possible.',
    policyRollback:
      'If you are worried about your account, you can log out at any time to clear the login saved on this computer. After that, everything except Stories and private content still works.',
    sessionStatus: 'Login status',
    statusPersisted: 'Saved securely on this computer',
    statusPartition: 'Login window still signed in',
    sessionValid: 'Login is still valid',
    sessionInvalid: 'No valid login detected',
    statusEncryptedNote:
      'Your login is saved securely on this computer and is never uploaded to any server. Your Instagram password always goes only to Instagram; this app never sees it.',
    relogin: 'Log in again',
    processing: 'Working…',
    logout: 'Log out',
    login: 'Log in to Instagram',
    notLoggedInTitle: 'Not logged in to Instagram',
    notLoggedInHint:
      'Log in to save any account’s profile content and view Stories. The button below opens Instagram\'s official login page — sign in there.',
    credentialsNote:
      'Your Instagram password goes only to Instagram; this app never sees it. Your login is saved securely on this computer and is never uploaded.',
    waitingLogin: 'Waiting for login…',
    loggedOut: 'Logged out. The login information saved on this computer has been cleared.',
    logoutFailed: 'Could not log out. Please try again.',
  },

  accountConfirm: {
    title: 'This content needs your Instagram login',
    body:
      'Stories and Highlights can only be viewed after logging in, which is an Instagram rule. This visit will use your account, and Instagram may record it as account activity. If that concerns you, choose Cancel; you can also log out later in Settings → Account.',
    proceed: 'Continue'
  },

  download: {
    queued: 'Added to downloads: {n} items',
    rejected: 'Skipped {n} item(s): the link was invalid, was not a public web address, or too many were selected at once',
    queueFailed: 'Could not start the download',
    workerDown: 'Something went wrong while reading links. Recovering automatically…',
    workerReviveBanner: 'New links cannot be read right now (posts and profiles). Downloads already in progress are not affected. Try again to recover.',
    pythonMissingBanner:
      'A component needed to read links is missing. Normal installers include it; if you see this, reinstall the app, or install Python 3.11 or later and try again. Downloads are not affected.',
    pythonVersionBanner:
      'The component needed to read links is too old (3.11 or later is required). Upgrade it and try again, or reinstall a version that includes it. Downloads are not affected.',
    pythonRetry: 'Check again',
    pythonReadyToast: 'Link reading is working again (Python {version})',
  },

  drag: {
    dropHere: 'Drop to read the link'
  },

  historical: {
    title: 'Find public posts',
    subtitle:
      'Look for possible related posts on public websites and search services. A lead is not the original photo or video; the source and whether saving is allowed are checked before saving.',
    steps: {
      source: 'Choose sources',
      review: 'Review leads',
      save: 'Check and save'
    },
    targetLabel: 'Instagram username to look for',
    targetPlaceholder: 'e.g. dlwlrma',
    targetHint: 'Used only for this search; your login is never sent to any source.',
    sourcesTitle: 'Sources',
    sourcesNoneAvailable:
      'No online source is available right now. You can import a file or paste post links instead.',
    sourcesSelectHint: 'Choose at least one available source, or import a file or paste text.',
    sourcesNote:
      'Manual imports and public sources only create leads and source records. Third-party websites need to be reviewed one by one. Your Instagram login is never sent to any source.',
    sourceManual: 'Manual import',
    sourceBrave: 'Brave Search',
    sourceDirectory: 'Public web page',
    sourceWayback: 'Wayback Machine',
    sourceNotes: {
      manual: 'CSV / JSON / TXT or pasted text, provided by you and easy to check',
      brave: 'Brave search service; available after you enter a key',
      directory: 'All sites need review first; only pages you provide and review are read, after checking the site’s access rules',
      wayback: 'Public archived web page information only'
    },
    sourceStatus: {
      ready: 'Ready',
      not_configured: 'Not configured',
      review_required: 'Review required',
      blocked: 'Blocked'
    },
    directoryLabel: 'Public web address (optional)',
    directoryPlaceholder: 'https://… (reviewed websites only)',
    directoryNote: 'Reads only the single page you provide; it never reads the whole website.',
    searchKeyTitle: 'Search service key',
    searchKeyConfigure: 'Set up a Brave search key',
    searchKeyCollapse: 'Hide',
    searchKeyHint: 'The key is saved only on this computer. Brave search is unavailable until you enter one.',
    searchKeyPlaceholder: 'Paste your Brave search key',
    searchKeySave: 'Save key',
    searchKeyClear: 'Clear key',
    searchKeyConfigured: 'Configured ({origin})',
    searchKeyOrigins: {
      env: 'environment variable',
      encrypted: 'secure storage',
      session: 'this run only'
    },
    searchKeySessionNote:
      'Secure storage is unavailable: the key works only during this run and is not saved to this computer.',
    actions: {
      discover: 'Find public posts',
      cancelRun: 'Cancel search',
      importFile: 'Import file (CSV / JSON / TXT)',
      pasteToggle: 'Paste text',
      pasteSubmit: 'Read pasted text',
      commitImport: 'Confirm import',
      inspect: 'Check whether the file can be opened',
      enqueue: 'Add to downloads ({n})',
      exportJson: 'Export JSON',
      exportCsv: 'Export CSV',
      openLink: 'Open source page',
      refresh: 'Refresh',
      dismiss: 'Dismiss'
    },
    pastePlaceholder:
      'One Instagram post link or post ID per line; you can also paste CSV table content',
    pasteHint: 'One entry per line. You will see a preview before any lead is created.',
    import: {
      title: 'Import preview',
      summary: '{total} rows: {valid} valid, {invalid} invalid, {duplicates} duplicates',
      valid: 'Valid',
      invalid: 'Invalid',
      duplicates: 'Duplicate',
      fileName: 'File: {name}',
      sampleTitle: 'Example of valid rows',
      errorsTitle: 'Invalid rows',
      errorLine: 'Line {line}: {message}',
      errorMore: '{n} more not shown',
      confirm: 'Import {n} valid records',
      cancel: 'Cancel',
      empty: 'No valid records to import',
      hint: 'Importing only creates leads and source records. It never downloads photos or videos automatically.'
    },
    run: {
      title: 'Search results',
      status: 'Status',
      sources: 'Sources',
      candidates: 'Found posts',
      evidence: 'Evidence: {new} new / {linked} reused',
      error: 'Some sources did not work: {detail}',
      interrupted: 'The last search did not finish (the app closed or was interrupted).',
      locked: 'A search is in progress, so the username and sources cannot be changed.',
      PENDING: 'Pending',
      RUNNING: 'Searching…',
      PARTIAL: 'Partly finished',
      COMPLETED: 'Finished',
      FAILED: 'Failed',
      CANCELED: 'Canceled'
    },
    summary: {
      review: 'Needs a manual check',
      saveable: 'Files you can save'
    },
    candidates: {
      title: 'Found posts',
      empty: 'Nothing found yet. You can import leads or search public sources.',
      emptyImport: 'Import a lead file',
      emptyPaste: 'Paste post links',
      loading: 'Loading…',
      identity: 'Who posted it',
      evidenceCount: '{n} source records',
      assetCount: '{n} files',
      downloadable: '{n} you can save',
      publishedUnknown: 'Publish time unknown',
      confidence: {
        exact: 'Exact time',
        approximate: 'Approximate time',
        unknown: 'Unknown time'
      }
    },
    identity: {
      verified_official_post: 'Confirmed official post',
      probable_official_post: 'Likely official post',
      fan_archive_reference: 'Fan archive record',
      unverified_candidate: 'Unconfirmed lead',
      conflicted: 'Conflicting authors',
      rejected_mismatch: 'Mismatch'
    },
    detail: {
      title: 'Lead details',
      evidence: 'Source records',
      assets: 'Photos and videos',
      noEvidence: 'No source records yet',
      noAssets: 'No photo or video file available (text information or preview only).',
      observedAt: 'Found on',
      authority: 'Author listed by the source',
      rights: 'Allowed to save?',
      rightsBasis: 'Why this was decided',
      sha256: 'File integrity check',
      localPath: 'Local file',
      taskId: 'Download task',
      inspectHint:
        'This check only confirms whether the file can be opened publicly; it does not mean saving is allowed.',
      selectAsset: 'Select this file',
      selectHint: 'Choose a lead on the left to see its source records and file status.',
      notDownloadable: 'This file cannot be added to downloads right now',
      downloading: 'Downloading. This panel updates automatically when it finishes.',
      savedTitle: '{n} file(s) saved to this computer',
      savedHint: 'Historical archives are listed in Download history, separate from the library.',
      openHistory: 'View in Download history',
      openFile: 'Open file',
      revealFile: 'Show in folder'
    },
    assetStatus: {
      metadata_only: 'Text information only',
      preview_only: 'Preview only',
      reference_only: 'Source not confirmed',
      public_copy_available: 'Public version can be opened',
      rights_review_required: 'Check whether saving is allowed',
      access_restricted: 'Cannot be accessed',
      unavailable: 'Unavailable',
      queued: 'In downloads',
      downloaded_verified: 'Saved and checked',
      download_failed: 'Download failed'
    },
    rights: {
      owner_authorized: 'Allowed by the owner',
      explicit_license: 'Clearly allowed',
      source_terms_allow_personal_download: 'Source rules allow personal download',
      personal_reference_unverified: 'Personal reference (not confirmed)',
      unknown: 'Not known',
      prohibited: 'Not allowed'
    },
    evidenceType: {
      official_index: 'Official list',
      search_result: 'Search result',
      directory_record: 'Web page record',
      fan_archive: 'Fan archive',
      web_archive: 'Web archive',
      user_import: 'Manual import'
    },
    notes: {
      title: 'Before you save',
      honest:
        'Finding a lead is not the same as confirming it. “Saved and checked” appears only after the file is actually saved to your computer and passes the integrity check.',
      noAutoDownload:
        'You choose every download yourself; the app does not offer sharing or reposting features.',
      sourceTerms: 'Please make sure saving is allowed by the source website and your local law.'
    },
    importErrors: {
      invalid_url: 'Invalid Instagram post URL',
      invalid_shortcode: 'Invalid post ID',
      missing_post_reference: 'Missing post link or post ID',
      invalid_field: 'Field format is not valid',
      invalid_record: 'Record format is not valid',
      invalid_json: 'Invalid JSON',
      too_many_records: 'Too many records for one import'
    },
    errors: {
      invalid: 'The input is not valid',
      sourceDisabled: 'This source is not available right now',
      sourceNotConfigured: 'This source is not configured yet',
      sourceBlocked: 'This source is not available (not reviewed, the site does not allow access, or access is restricted)',
      rateLimited: 'The source website is receiving too many requests; try again later',
      sourceFailed: 'Could not reach this source',
      parseChanged: 'The source page changed, so reading stopped',
      importEmpty: 'No valid records',
      importTooLarge: 'The file or text is too large',
      importTokenInvalid: 'The import preview expired; import again',
      runNotFound: 'Could not find this search',
      candidateNotFound: 'Could not find this lead',
      assetNotFound: 'Could not find this file',
      assetNotDownloadable: 'This file cannot be downloaded right now',
      openFailed: 'Could not open this file',
      revealFailed: 'Could not show this file in its folder',
      rightsNotCleared: 'It is not yet clear whether saving is allowed, so this cannot be downloaded yet',
      network: 'Network connection failed',
      exportFailed: 'Export failed',
      canceled: 'Canceled'
    },
    toast: {
      imported: 'Imported {n} records',
      enqueued: 'Added to downloads: {n}',
      inspected: 'File check complete',
      exported: 'Exported: {name}',
      keySaved: 'Search key saved',
      keyCleared: 'Search key cleared'
    }
  },

  // ── In-app updates ──
  update: {
    check: 'Check for updates',
    settingsChecking: 'Checking for updates…',
    settingsLatest: 'You are up to date',
    settingsAvailable: 'Version {version} is available',
    settingsCheckFailed: 'Update check failed; try again later',
    settingsHint: 'Check the GitHub releases page for a newer version',
    availableTitle: 'Version {version} is available',
    currentVersion: 'Current v{version}',
    downloadingTitle: 'Downloading v{version}',
    downloadedTitle: 'v{version} is ready',
    installHint: 'Installing will close and restart the app; active downloads will pause.',
    installing: 'Restarting to install the update…',
    updateNow: 'Update now',
    later: 'Later',
    hide: 'Run in background',
    installNow: 'Restart & install',
    manualDownload: 'Download from GitHub',
    viewNotes: 'View details',
    notesTitle: "What's new in v{version}",
    gotIt: 'Got it',
    close: 'Dismiss update notice',
    installConfirmTitle: 'Restart and install the update?',
    installConfirmDesc: 'The app will close, install v{version}, and restart automatically. Active downloads will pause.',
    actionFailed: 'The update did not finish: {detail}',
    error: 'Update failed',
    errorHint: 'Try again later, or download it manually from GitHub.',
    checkFailed: 'Update check failed',
    checkTimeout: 'The update check took too long. Please try again later.',
    downloadFailed: 'Update download failed',
    installFailed: 'Update install failed',
    invalidVersion: 'The update information has an invalid version. Please try again later.',
    unsupportedDevelopment: 'In-app updates are unavailable in development mode.',
    unsupportedUnpacked: 'In-app updates are unavailable in this unpacked build. Please use the installer.',
    unsupportedPortable: 'In-app updates are unavailable for the portable version. Please download the new version manually.',
    unsupportedNotAppImage: 'In-app updates are unavailable for this Linux build. Please use the AppImage version.',
    unsupportedPlatform: 'In-app updates are unavailable on this system.',
    unsupportedDisabled: 'In-app updates are turned off.'
  }

} as const

