// Twitter Bookmark Downloader - Content Script
// Prevent duplicate class declaration
if (typeof TwitterBookmarkScraper !== 'undefined') {
    console.log('TwitterBookmarkScraper already exists, skipping redeclaration');
} else {
    window.TwitterBookmarkScraper = class TwitterBookmarkScraper {
    constructor() {
        this.isActive = false;
        this.syncType = null;
        this.settings = {};
        this.scrapedTweets = new Set();
        this.bookmarks = [];
        this.scrollAttempts = 0;
        this.maxScrollAttempts = 50;
        this.lastScrollHeight = 0;
        this.stuckCounter = 0;
        this.maxStuckCount = 3;
        
        // Connect to background script with retry logic
        this.connectToBackground();
        
        // Initialize when DOM is ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.initialize());
        } else {
            this.initialize();
        }
    }

    connectToBackground() {
        try {
            if (!chrome.runtime || !chrome.runtime.connect) {
                console.error('Chrome runtime not available');
                this.port = null;
                return;
            }

            // Disconnect existing port if any
            if (this.port) {
                try {
                    this.port.disconnect();
                } catch (e) {
                    // Ignore disconnect errors
                }
            }

            console.log('Connecting to background script...');
            this.port = chrome.runtime.connect({ name: 'content' });
            
            this.port.onMessage.addListener((message) => this.handleMessage(message));
            
            this.port.onDisconnect.addListener(() => {
                console.log('Port disconnected from background script');
                this.port = null;
                
                // Don't auto-reconnect to avoid infinite loops
                // The background script will re-inject when needed
            });

            console.log('Successfully connected to background script');
            
        } catch (error) {
            console.error('Failed to connect to background script:', error);
            this.port = null;
        }
    }

    initialize() {
        console.log('Twitter Scraper initialized');
        
        // Verify we're on a valid page (bookmarks or profile)
        if (!this.isOnBookmarksPage() && !this.isOnProfilePage()) {
            console.log('Not on Twitter bookmarks or profile page');
            return;
        }

        // Set up mutation observer for dynamic content
        this.setupMutationObserver();
        
        console.log('Content script ready for scraping');
    }

    isOnBookmarksPage() {
        return window.location.href.includes('/bookmarks') && 
               (window.location.hostname === 'twitter.com' || window.location.hostname === 'x.com');
    }

    isOnProfilePage() {
        const url = window.location.href;
        const hostname = window.location.hostname;
        
        // Check if we're on Twitter/X
        if (hostname !== 'twitter.com' && hostname !== 'x.com') {
            return false;
        }
        
        // Check if URL matches profile pattern (twitter.com/username) but not special pages
        const profilePattern = /\/(twitter|x)\.com\/([^\/\?]+)(?:\/highlights)?(?:\?|$)/;
        const match = url.match(profilePattern);
        
        if (!match) return false;
        
        const username = match[2];
        
        // Exclude Twitter's system pages
        const systemPages = [
            'i', 'explore', 'notifications', 'messages', 'bookmarks',
            'lists', 'communities', 'settings', 'help', 'tos', 'privacy'
        ];
        
        return !systemPages.includes(username.toLowerCase());
    }

    async extractCurrentProfile() {
        const profile = {
            handle: '',
            display_name: '',
            avatar: '',
            follower_count: ''
        };
        
        try {
            // Extract handle from URL
            const urlMatch = window.location.href.match(/\/(twitter|x)\.com\/([^\/\?]+)/);
            if (urlMatch) {
                profile.handle = urlMatch[2];
            }
            
            // Extract display name
            const displayNameSelectors = [
                '[data-testid="UserName"] span span',
                '[data-testid="UserName"] span:first-child span',
                'h1[role="heading"] span span'
            ];
            
            for (const selector of displayNameSelectors) {
                const element = document.querySelector(selector);
                if (element && element.textContent.trim() && !element.textContent.includes('@')) {
                    profile.display_name = element.textContent.trim();
                    break;
                }
            }
            
            // Extract avatar
            const avatarSelectors = [
                '[data-testid="UserAvatar"] img',
                '[data-testid="primaryColumn"] img[alt*="avatar" i]'
            ];
            
            for (const selector of avatarSelectors) {
                const element = document.querySelector(selector);
                if (element && element.src) {
                    profile.avatar = element.src;
                    break;
                }
            }
            
            // Extract follower count (optional)
            const followerElement = document.querySelector('[href$="/verified_followers"] span, [href$="/followers"] span');
            if (followerElement) {
                profile.follower_count = followerElement.textContent.trim();
            }
            
        } catch (error) {
            console.error('Error extracting profile info:', error);
        }
        
        return profile;
    }

    async navigateToHighlights() {
        if (window.location.href.includes('/highlights')) {
            return true; // Already on highlights page
        }
        
        try {
            // Find highlights tab link
            const highlightsSelectors = [
                'a[href$="/highlights"]',
                'a[role="tab"][href*="/highlights"]',
                'nav a[href*="/highlights"]'
            ];
            
            for (const selector of highlightsSelectors) {
                const highlightsLink = document.querySelector(selector);
                if (highlightsLink) {
                    console.log('Navigating to highlights page...');
                    highlightsLink.click();
                    await this.waitForPageLoad();
                    return true;
                }
            }
            
            console.log('Highlights tab not found, user may not have any highlights');
            return false;
            
        } catch (error) {
            console.error('Error navigating to highlights:', error);
            return false;
        }
    }

    setupMutationObserver() {
        // Observe changes in the timeline to detect new loaded tweets
        this.observer = new MutationObserver((mutations) => {
            if (this.isActive) {
                // Debounce the scraping to avoid excessive calls
                clearTimeout(this.scrapeTimeout);
                this.scrapeTimeout = setTimeout(() => {
                    this.scrapeVisibleBookmarks();
                }, 500);
            }
        });

        // Start observing
        const timeline = this.getTimelineElement();
        if (timeline) {
            this.observer.observe(timeline, {
                childList: true,
                subtree: true
            });
        }
    }

    handleMessage(message) {
        if (!this.port) {
            console.error('No port connection available for handling message:', message);
            return;
        }

        switch (message.action) {
            case 'startSync':
                this.startSync(message.syncType, message.settings, message.syncId);
                break;
            case 'stopSync':
                this.stopSync();
                break;
            case 'ping':
                console.log('Received ping, sending pong');
                this.port.postMessage({ action: 'pong' });
                break;
            default:
                console.log('Unknown message action:', message.action);
        }
    }

    async startSync(syncType, settings, syncId) {
        if (this.isActive) {
            this.sendError('Sync already in progress');
            return;
        }

        console.log(`Starting ${syncType} sync with settings:`, settings);
        
        this.isActive = true;
        this.syncType = syncType;
        this.settings = settings;
        this.syncId = syncId;
        this.scrapedTweets.clear();
        this.bookmarks = [];
        this.scrollAttempts = 0;
        this.stuckCounter = 0;
        this.currentProfile = null;

        // Handle different sync types
        if (syncType === 'highlights') {
            // Verify we're on a profile page
            if (!this.isOnProfilePage()) {
                this.sendError('Please navigate to a Twitter profile page');
                this.stopSync();
                return;
            }
            
            // Extract current profile information
            this.currentProfile = await this.extractCurrentProfile();
            if (!this.currentProfile.handle) {
                this.sendError('Could not detect profile information');
                this.stopSync();
                return;
            }
            
            // Navigate to highlights if not already there
            this.sendProgress(0, `Preparing to sync @${this.currentProfile.handle} highlights...`, 0);
            const highlightsNavigated = await this.navigateToHighlights();
            if (!highlightsNavigated) {
                this.sendError('Could not access highlights for this profile');
                this.stopSync();
                return;
            }
            
        } else {
            // Verify we're on bookmarks page for bookmark sync
            if (!this.isOnBookmarksPage()) {
                this.sendError('Please navigate to Twitter bookmarks page');
                this.stopSync();
                return;
            }
        }

        // Wait for page to be fully loaded
        await this.waitForPageLoad();
        
        // Start the scraping process
        const message = syncType === 'highlights' 
            ? `Syncing @${this.currentProfile.handle} highlights...`
            : 'Starting bookmark sync...';
        this.sendProgress(0, message, 0);
        
        try {
            await this.performSync();
        } catch (error) {
            console.error('Sync error:', error);
            this.sendError(error.message);
        }
    }

    async performSync() {
        // Initial scrape of visible content
        await this.scrapeVisibleBookmarks();
        
        if (this.syncType === 'quick') {
            await this.performQuickSync();
        } else {
            await this.performFullSync();
        }
        
        // Final scrape
        await this.scrapeVisibleBookmarks();
        
        // Send completion
        this.sendCompletion();
    }

    async performQuickSync() {
        const limit = this.settings.quickSyncLimit || 200;
        let attempts = 0;
        const maxAttempts = 10;

        while (this.isActive && this.bookmarks.length < limit && attempts < maxAttempts) {
            const beforeCount = this.bookmarks.length;
            
            await this.scrollAndWait();
            await this.scrapeVisibleBookmarks();
            
            const progress = Math.min((this.bookmarks.length / limit) * 100, 100);
            this.sendProgress(progress, `Quick sync: ${this.bookmarks.length}/${limit} bookmarks`, this.bookmarks.length);
            
            // Check if we got new bookmarks
            if (this.bookmarks.length === beforeCount) {
                this.stuckCounter++;
                if (this.stuckCounter >= this.maxStuckCount) {
                    console.log('No new bookmarks found, ending quick sync');
                    break;
                }
            } else {
                this.stuckCounter = 0;
            }
            
            attempts++;
        }
    }

    async performFullSync() {
        let lastBookmarkCount = 0;
        let noNewBookmarksCount = 0;

        while (this.isActive && this.scrollAttempts < this.maxScrollAttempts) {
            await this.scrollAndWait();
            await this.scrapeVisibleBookmarks();
            
            const progress = Math.min((this.scrollAttempts / this.maxScrollAttempts) * 100, 95);
            this.sendProgress(progress, `Full sync: scrolling page ${this.scrollAttempts}`, this.bookmarks.length);
            
            // Check if we're getting new bookmarks
            if (this.bookmarks.length === lastBookmarkCount) {
                noNewBookmarksCount++;
                if (noNewBookmarksCount >= 5) {
                    console.log('No new bookmarks after 5 scroll attempts, ending full sync');
                    break;
                }
            } else {
                noNewBookmarksCount = 0;
                lastBookmarkCount = this.bookmarks.length;
            }
            
            this.scrollAttempts++;
        }
    }

    async scrollAndWait() {
        const currentHeight = document.documentElement.scrollHeight;
        
        if (this.settings.humanLikeScrolling) {
            await this.humanLikeScroll();
        } else {
            window.scrollTo(0, document.body.scrollHeight);
        }
        
        // Wait for content to load
        const baseDelay = this.settings.scrollDelay || 1000;
        const randomDelay = this.settings.humanLikeScrolling ? 
            baseDelay + (Math.random() * 500) : baseDelay;
            
        await this.sleep(randomDelay);
        
        // Wait for new content to appear
        await this.waitForNewContent(currentHeight);
    }

    async humanLikeScroll() {
        const currentScroll = window.scrollY;
        const targetScroll = document.body.scrollHeight;
        const distance = targetScroll - currentScroll;
        
        // Scroll in chunks
        const chunks = Math.min(3 + Math.floor(Math.random() * 3), 10);
        const chunkSize = distance / chunks;
        
        for (let i = 0; i < chunks && this.isActive; i++) {
            const scrollTo = currentScroll + (chunkSize * (i + 1));
            window.scrollTo(0, scrollTo);
            
            // Random delay between chunks
            await this.sleep(50 + Math.random() * 200);
        }
    }

    async waitForNewContent(previousHeight, maxWait = 5000) {
        const startTime = Date.now();
        
        while (Date.now() - startTime < maxWait) {
            if (document.documentElement.scrollHeight > previousHeight) {
                return true;
            }
            await this.sleep(100);
        }
        
        return false;
    }

    async waitForPageLoad() {
        // Wait for initial tweets to load
        let attempts = 0;
        while (attempts < 20) {
            const tweets = this.getTweetElements();
            if (tweets.length > 0) {
                break;
            }
            await this.sleep(250);
            attempts++;
        }
    }

    async scrapeVisibleBookmarks() {
        if (!this.isActive) return;
        
        const tweetElements = this.getTweetElements();
        console.log(`Found ${tweetElements.length} tweet elements`);
        
        for (const element of tweetElements) {
            try {
                const tweetData = await this.extractTweetData(element);
                if (tweetData && !this.scrapedTweets.has(tweetData.tweetId)) {
                    this.scrapedTweets.add(tweetData.tweetId);
                    this.bookmarks.push(tweetData);
                }
            } catch (error) {
                console.error('Error extracting tweet data:', error);
            }
        }
    }

    getTweetElements() {
        // Multiple selectors to handle different Twitter UI versions
        const selectors = [
            'article[data-testid="tweet"]',
            '[data-testid="tweet"]',
            'div[aria-labelledby][role="article"]',
            'article[role="article"]'
        ];
        
        for (const selector of selectors) {
            const elements = document.querySelectorAll(selector);
            if (elements.length > 0) {
                return Array.from(elements);
            }
        }
        
        return [];
    }

    getTimelineElement() {
        const selectors = [
            '[data-testid="primaryColumn"] section[role="region"]',
            '[aria-label*="Timeline"]',
            'section[role="region"]',
            'main section'
        ];
        
        for (const selector of selectors) {
            const element = document.querySelector(selector);
            if (element) return element;
        }
        
        return document.body;
    }

    async extractTweetData(element) {
        const data = {
            tweetId: null,
            content: '',
            author: {
                name: '',
                handle: '',
                avatar: ''
            },
            timestamp: null,
            url: '',
            mediaUrls: [],
            syncTimestamp: Date.now()
        };

        try {
            // Extract tweet ID from URL
            const linkElement = element.querySelector('a[href*="/status/"]');
            if (linkElement) {
                const href = linkElement.getAttribute('href');
                const match = href.match(/\/status\/(\d+)/);
                if (match) {
                    data.tweetId = match[1];
                    data.url = `https://twitter.com${href}`;
                }
            }

            // Extract tweet content
            const contentSelectors = [
                '[data-testid="tweetText"]',
                '[lang] span',
                '.tweet-text',
                '.js-tweet-text'
            ];
            
            for (const selector of contentSelectors) {
                const contentElement = element.querySelector(selector);
                if (contentElement && contentElement.textContent.trim()) {
                    data.content = contentElement.textContent.trim();
                    break;
                }
            }

            // Extract author information
            const authorNameElement = element.querySelector('[data-testid="User-Name"] a span, .fullname');
            if (authorNameElement) {
                data.author.name = authorNameElement.textContent.trim();
            }

            const authorHandleElement = element.querySelector('[data-testid="User-Name"] a[href^="/"] span, .username');
            if (authorHandleElement) {
                data.author.handle = authorHandleElement.textContent.replace('@', '');
            }

            // Extract avatar
            const avatarElement = element.querySelector('[data-testid="Tweet-User-Avatar"] img, .avatar img');
            if (avatarElement) {
                data.author.avatar = avatarElement.src;
            }

            // Extract timestamp
            const timeElement = element.querySelector('time[datetime]');
            if (timeElement) {
                data.timestamp = new Date(timeElement.getAttribute('datetime')).toISOString();
            }

            // Extract media URLs
            const mediaElements = element.querySelectorAll('img[src*="media"], video source, [data-testid="videoPlayer"] video');
            data.mediaUrls = Array.from(mediaElements)
                .map(el => el.src || el.getAttribute('src'))
                .filter(url => url && (url.includes('media') || url.includes('video')))
                .filter((url, index, arr) => arr.indexOf(url) === index); // Remove duplicates

            // Validate required fields
            if (!data.tweetId || !data.content) {
                return null;
            }

            return data;
            
        } catch (error) {
            console.error('Error extracting tweet data:', error);
            return null;
        }
    }

    sendProgress(progress, message, bookmarksFound) {
        this.port.postMessage({
            action: 'progress',
            data: {
                progress,
                message,
                bookmarksFound,
                syncId: this.syncId
            }
        });
    }

    sendCompletion() {
        const itemType = this.syncType === 'highlights' ? 'highlights' : 'bookmarks';
        console.log(`Sync completed: ${this.bookmarks.length} ${itemType}`);
        
        const completionData = {
            syncId: this.syncId,
            syncType: this.syncType,
            totalFound: this.bookmarks.length
        };

        if (this.syncType === 'highlights') {
            completionData.highlights = this.bookmarks;
            completionData.profile = this.currentProfile;
            completionData.bookmarks = [];
        } else {
            completionData.bookmarks = this.bookmarks;
            completionData.highlights = [];
        }
        
        this.port.postMessage({
            action: 'complete',
            data: completionData
        });
        
        this.stopSync();
    }

    sendError(message) {
        this.port.postMessage({
            action: 'error',
            data: {
                syncId: this.syncId,
                error: message
            }
        });
        
        this.stopSync();
    }

    stopSync() {
        console.log('Stopping sync');
        this.isActive = false;
        this.syncType = null;
        this.syncId = null;
        
        if (this.scrapeTimeout) {
            clearTimeout(this.scrapeTimeout);
        }
    }

    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
} // Close the class declaration guard

// Initialize the scraper
let scraper;

// Wait for page to be ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initScraper);
} else {
    initScraper();
}

function initScraper() {
    // Prevent multiple initialization
    if (window.scraperInitialized) {
        console.log('Scraper already initialized, checking if still valid...');
        
        // If scraper exists and has a valid connection, we're good
        if (scraper && scraper.port) {
            console.log('Existing scraper is valid');
            return;
        } else {
            console.log('Existing scraper is invalid, reinitializing...');
            window.scraperInitialized = false;
            scraper = null;
        }
    }

    // Check if TwitterBookmarkScraper is available
    if (typeof window.TwitterBookmarkScraper === 'undefined') {
        console.error('TwitterBookmarkScraper class not available');
        return;
    }

    try {
        // Initialize on Twitter bookmark pages or profile pages
        const isBookmarkPage = window.location.href.includes('/bookmarks') && 
                              (window.location.hostname === 'twitter.com' || window.location.hostname === 'x.com');
        
        if (isBookmarkPage) {
            console.log('Initializing scraper for bookmarks page');
            scraper = new window.TwitterBookmarkScraper();
            window.scraperInitialized = true;
        } else {
            // Check if we're on a profile page
            const tempScraper = new window.TwitterBookmarkScraper();
            if (tempScraper.isOnProfilePage()) {
                console.log('Initializing scraper for profile page');
                scraper = tempScraper;
                window.scraperInitialized = true;
            } else {
                console.log('Not on a valid Twitter page for scraping');
            }
        }
    } catch (error) {
        console.error('Failed to initialize scraper:', error);
        window.scraperInitialized = false;
        scraper = null;
    }
}

// Handle navigation changes (SPA routing)
let lastUrl = location.href;
let navigationTimeout;

new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
        console.log(`Navigation detected: ${lastUrl} -> ${url}`);
        lastUrl = url;
        
        // Clear any pending navigation handler
        if (navigationTimeout) {
            clearTimeout(navigationTimeout);
        }
        
        // Delay handling to avoid rapid fire navigation events
        navigationTimeout = setTimeout(() => {
            const isBookmarkPage = url.includes('/bookmarks');
            const hostname = window.location.hostname;
            const isTwitterSite = hostname === 'twitter.com' || hostname === 'x.com';
            
            if (!isTwitterSite) {
                console.log('Not on Twitter site, cleaning up scraper');
                if (scraper) {
                    scraper.stopSync();
                    scraper = null;
                    window.scraperInitialized = false;
                }
                return;
            }
            
            // Check if current page is valid for scraping
            let isValidPage = isBookmarkPage;
            if (!isValidPage && scraper) {
                try {
                    isValidPage = scraper.isOnProfilePage();
                } catch (error) {
                    console.error('Error checking profile page:', error);
                    isValidPage = false;
                }
            }
            
            if (scraper && !isValidPage) {
                console.log('Left valid page, stopping sync and cleaning up');
                scraper.stopSync();
                scraper = null;
                window.scraperInitialized = false;
            } else if (!scraper && isTwitterSite) {
                // Only try to initialize if we don't have an active sync happening
                // and we're clearly on a valid page
                if (isBookmarkPage) {
                    console.log('Navigated to bookmarks page, initializing scraper');
                    window.scraperInitialized = false;
                    initScraper();
                }
                // Don't auto-initialize for profile pages to avoid conflicts
                // Let the user trigger sync manually
            }
        }, 500);
    }
}).observe(document, { subtree: true, childList: true });
