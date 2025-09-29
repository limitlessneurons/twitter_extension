// Twitter Bookmark Downloader - Content Script
class TwitterBookmarkScraper {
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
        
        // Connect to background script
        try {
            if (chrome.runtime && chrome.runtime.connect) {
                this.port = chrome.runtime.connect({ name: 'content' });
                this.port.onMessage.addListener((message) => this.handleMessage(message));
            }
        } catch (error) {
            console.log('Extension context invalidated, connection failed');
            this.port = null;
        }
        
        // Initialize when DOM is ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.initialize());
        } else {
            this.initialize();
        }
    }

    initialize() {
        console.log('Twitter Bookmark Scraper initialized');
        
        // Verify we're on Twitter bookmarks page
        if (!this.isOnBookmarksPage()) {
            console.log('Not on Twitter bookmarks page');
            return;
        }

        // Set up mutation observer for dynamic content
        this.setupMutationObserver();
        
        console.log('Content script ready for bookmark scraping');
    }

    isOnBookmarksPage() {
        return window.location.href.includes('/bookmarks') && 
               (window.location.hostname === 'twitter.com' || window.location.hostname === 'x.com');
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
        switch (message.action) {
            case 'startSync':
                this.startSync(message.syncType, message.settings, message.syncId);
                break;
            case 'stopSync':
                this.stopSync();
                break;
            case 'ping':
                this.port.postMessage({ action: 'pong' });
                break;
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

        // Verify we're still on bookmarks page
        if (!this.isOnBookmarksPage()) {
            this.sendError('Please navigate to Twitter bookmarks page');
            this.stopSync();
            return;
        }

        // Wait for page to be fully loaded
        await this.waitForPageLoad();
        
        // Start the scraping process
        this.sendProgress(0, 'Starting sync...', 0);
        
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
        console.log(`Sync completed: ${this.bookmarks.length} bookmarks`);
        
        this.port.postMessage({
            action: 'complete',
            data: {
                syncId: this.syncId,
                syncType: this.syncType,
                bookmarks: this.bookmarks,
                totalFound: this.bookmarks.length
            }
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

// Initialize the scraper
let scraper;

// Wait for page to be ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initScraper);
} else {
    initScraper();
}

function initScraper() {
    // Only initialize on Twitter bookmark pages
    if (window.location.href.includes('/bookmarks') && 
        (window.location.hostname === 'twitter.com' || window.location.hostname === 'x.com')) {
        scraper = new TwitterBookmarkScraper();
    }
}

// Handle navigation changes (SPA routing)
let lastUrl = location.href;
new MutationObserver(() => {
    const url = location.href;
    if (url !== lastUrl) {
        lastUrl = url;
        if (scraper && !url.includes('/bookmarks')) {
            scraper.stopSync();
            scraper = null;
        } else if (!scraper && url.includes('/bookmarks')) {
            initScraper();
        }
    }
}).observe(document, { subtree: true, childList: true });
