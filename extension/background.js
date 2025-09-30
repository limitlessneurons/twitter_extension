// Twitter Bookmark Downloader - Background Script (Service Worker)
class BookmarkSyncManager {
    constructor() {
        this.activeSyncs = new Map();
        this.popupPorts = new Set();
        this.contentPorts = new Map(); // tabId -> port
        
        // Set up message listeners
        chrome.runtime.onConnect.addListener((port) => this.handleConnection(port));
        chrome.tabs.onRemoved.addListener((tabId) => this.handleTabClosed(tabId));
        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => this.handleTabUpdated(tabId, changeInfo, tab));
        
        console.log('BookmarkSyncManager initialized');
    }

    handleConnection(port) {
        console.log(`New connection: ${port.name}`);
        
        if (port.name === 'popup') {
            this.popupPorts.add(port);
            port.onDisconnect.addListener(() => {
                this.popupPorts.delete(port);
            });
            port.onMessage.addListener((message) => this.handlePopupMessage(port, message));
            
        } else if (port.name === 'content') {
            const tabId = port.sender.tab.id;
            this.contentPorts.set(tabId, port);
            port.onDisconnect.addListener(() => {
                this.contentPorts.delete(tabId);
                this.handleContentDisconnect(tabId);
            });
            port.onMessage.addListener((message) => this.handleContentMessage(tabId, message));
        }
    }

    async handlePopupMessage(port, message) {
        console.log('Popup message:', message);
        
        switch (message.action) {
            case 'startSync':
                await this.startSync(message.syncType, message.settings, message.tabId);
                break;
            case 'cancelSync':
                await this.cancelSync(message.syncId);
                break;
            case 'getSyncStatus':
                this.sendSyncStatus(port);
                break;
            default:
                console.log('Unknown popup message:', message.action);
        }
    }

    async handleContentMessage(tabId, message) {
        console.log('Content message:', message);
        
        const sync = this.findSyncByTabId(tabId);
        if (!sync) {
            console.log('No active sync found for tab', tabId);
            return;
        }

        switch (message.action) {
            case 'progress':
                this.handleSyncProgress(sync, message.data);
                break;
            case 'complete':
                await this.handleSyncComplete(sync, message.data);
                break;
            case 'error':
                await this.handleSyncError(sync, message.data);
                break;
            case 'pong':
                console.log('Content script is alive');
                break;
        }
    }

    async startSync(syncType, settings, tabId) {
        // Check if there's already an active sync
        if (this.activeSyncs.size > 0) {
            this.broadcastToPopups({
                type: 'syncError',
                data: { error: 'Another sync is already in progress' }
            });
            return;
        }

        // Verify tab is still valid and on appropriate page
        try {
            const tab = await chrome.tabs.get(tabId);
            const isBookmarksPage = tab.url.includes('/bookmarks');
            const isProfilePage = this.isProfileUrl(tab.url);
            
            if (syncType === 'highlights' && !isProfilePage) {
                this.broadcastToPopups({
                    type: 'syncError',
                    data: { error: 'Please navigate to a Twitter profile page for highlights sync' }
                });
                return;
            } else if (syncType !== 'highlights' && !isBookmarksPage) {
                this.broadcastToPopups({
                    type: 'syncError',
                    data: { error: 'Please navigate to Twitter bookmarks page' }
                });
                return;
            }
        } catch (error) {
            this.broadcastToPopups({
                type: 'syncError',
                data: { error: 'Invalid tab or tab closed' }
            });
            return;
        }

        // Create sync object
        const syncId = `sync_${Date.now()}`;
        const sync = {
            id: syncId,
            type: syncType,
            tabId: tabId,
            settings: settings,
            startTime: Date.now(),
            progress: 0,
            message: 'Starting sync...',
            bookmarksFound: 0
        };

        this.activeSyncs.set(syncId, sync);

        // Inject content script if needed and start sync
        try {
            const scriptReady = await this.ensureContentScript(tabId);
            if (!scriptReady) {
                throw new Error('Content script injection failed');
            }
            
            const contentPort = this.contentPorts.get(tabId);
            if (!contentPort) {
                throw new Error('Content script connection not established');
            }

            console.log(`Starting ${syncType} sync on tab ${tabId}`);
            contentPort.postMessage({
                action: 'startSync',
                syncType: syncType,
                settings: settings,
                syncId: syncId
            });
            
            // Broadcast sync started
            this.broadcastToPopups({
                type: 'syncProgress',
                data: {
                    syncId: syncId,
                    progress: 0,
                    message: 'Starting sync...',
                    bookmarksFound: 0
                }
            });
            
        } catch (error) {
            console.error('Failed to start sync:', error);
            this.activeSyncs.delete(syncId);
            this.broadcastToPopups({
                type: 'syncError',
                data: { 
                    syncId: syncId,
                    error: error.message 
                }
            });
        }
    }

    async ensureContentScript(tabId) {
        console.log(`Ensuring content script for tab ${tabId}`);
        
        // Check if content script is already loaded and responsive
        const contentPort = this.contentPorts.get(tabId);
        if (contentPort) {
            try {
                // Test connection with a promise-based ping
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('Ping timeout')), 1000);
                    
                    const messageHandler = (message) => {
                        if (message.action === 'pong') {
                            clearTimeout(timeout);
                            contentPort.onMessage.removeListener(messageHandler);
                            resolve();
                        }
                    };
                    
                    contentPort.onMessage.addListener(messageHandler);
                    contentPort.postMessage({ action: 'ping' });
                });
                
                console.log('Content script already active and responsive');
                return true;
            } catch (error) {
                console.log('Content script connection dead or unresponsive, removing');
                this.contentPorts.delete(tabId);
            }
        }

        // Check if tab is still valid
        try {
            const tab = await chrome.tabs.get(tabId);
            if (!tab || tab.status !== 'complete') {
                throw new Error('Tab is not ready or no longer exists');
            }
        } catch (error) {
            throw new Error('Invalid tab: ' + error.message);
        }

        // Try to inject content script
        try {
            console.log('Injecting content script...');
            
            // First check if content script is already there but not connected
            const existingCheck = await chrome.scripting.executeScript({
                target: { tabId: tabId },
                func: () => {
                    return {
                        hasClass: typeof window.TwitterBookmarkScraper !== 'undefined',
                        isInitialized: window.scraperInitialized || false,
                        timestamp: Date.now()
                    };
                }
            });
            
            const scriptStatus = existingCheck[0]?.result;
            console.log('Content script status:', scriptStatus);
            
            if (scriptStatus?.hasClass) {
                console.log('Content script already exists, attempting to reconnect...');
                
                // Try to trigger reconnection by reinitializing the scraper
                await chrome.scripting.executeScript({
                    target: { tabId: tabId },
                    func: () => {
                        if (window.initScraper) {
                            window.scraperInitialized = false;
                            window.initScraper();
                        }
                    }
                });
            } else {
                console.log('Content script not found, injecting fresh copy...');
                
                // If test injection worked, inject the actual content script
                await chrome.scripting.executeScript({
                    target: { tabId: tabId },
                    files: ['content.js']
                });
            }
            
            console.log('Content script injected, waiting for connection...');
            
            // Wait for content script to connect with retries
            const maxRetries = 8;
            for (let i = 0; i < maxRetries; i++) {
                await new Promise(resolve => setTimeout(resolve, 750));
                
                const port = this.contentPorts.get(tabId);
                if (port) {
                    // Test the new connection
                    try {
                        await new Promise((resolve, reject) => {
                            const timeout = setTimeout(() => reject(new Error('New connection test timeout')), 500);
                            
                            const messageHandler = (message) => {
                                if (message.action === 'pong') {
                                    clearTimeout(timeout);
                                    port.onMessage.removeListener(messageHandler);
                                    resolve();
                                }
                            };
                            
                            port.onMessage.addListener(messageHandler);
                            port.postMessage({ action: 'ping' });
                        });
                        
                        console.log('Content script connected and responsive');
                        return true;
                    } catch (testError) {
                        console.log('Connection test failed, continuing to wait...');
                    }
                }
                
                console.log(`Waiting for connection... (${i + 1}/${maxRetries})`);
            }
            
            throw new Error('Content script failed to connect after injection');
            
        } catch (error) {
            // If it's a permissions error, provide specific guidance
            if (error.message.includes('Cannot access')) {
                throw new Error('Cannot access this page - please make sure you\'re on a Twitter page and refresh');
            }
            
            console.error('Failed to inject/connect content script:', error);
            throw new Error('Content script injection failed: ' + error.message);
        }
    }

    async cancelSync(syncId) {
        const sync = this.activeSyncs.get(syncId);
        if (!sync) {
            return;
        }

        // Send stop message to content script
        const contentPort = this.contentPorts.get(sync.tabId);
        if (contentPort) {
            contentPort.postMessage({ action: 'stopSync' });
        }

        // Clean up
        this.activeSyncs.delete(syncId);
        
        // Broadcast cancellation
        this.broadcastToPopups({
            type: 'syncError',
            data: { 
                syncId: syncId,
                error: 'Sync cancelled by user' 
            }
        });
    }

    handleSyncProgress(sync, data) {
        // Update sync progress
        sync.progress = data.progress || 0;
        sync.message = data.message || 'Syncing...';
        sync.bookmarksFound = data.bookmarksFound || 0;
        
        // Broadcast to popups
        this.broadcastToPopups({
            type: 'syncProgress',
            data: {
                syncId: sync.id,
                progress: sync.progress,
                message: sync.message,
                bookmarksFound: sync.bookmarksFound
            }
        });
    }

    async handleSyncComplete(sync, data) {
        const duration = Date.now() - sync.startTime;
        
        console.log(`Sync ${sync.id} completed: ${data.totalFound} bookmarks in ${duration}ms`);

        try {
            // Save sync data
            await this.saveSyncData(sync, data, duration);
            
            // Update merged dataset (only for bookmarks, not highlights)
            if (sync.type !== 'highlights') {
                await this.updateMergedData();
            }
            
            // Broadcast completion
            const completionData = {
                syncId: sync.id,
                syncType: sync.type,
                duration: duration
            };
            
            if (sync.type === 'highlights') {
                completionData.highlightsCount = data.totalFound;
                completionData.profile = data.profile;
            } else {
                completionData.bookmarksCount = data.totalFound;
            }
            
            this.broadcastToPopups({
                type: 'syncComplete',
                data: completionData
            });
            
        } catch (error) {
            console.error('Failed to save sync data:', error);
            this.broadcastToPopups({
                type: 'syncError',
                data: {
                    syncId: sync.id,
                    error: 'Failed to save data: ' + error.message
                }
            });
        }

        // Clean up
        this.activeSyncs.delete(sync.id);
    }

    async handleSyncError(sync, data) {
        console.error(`Sync ${sync.id} error:`, data.error);
        
        this.broadcastToPopups({
            type: 'syncError',
            data: {
                syncId: sync.id,
                error: data.error
            }
        });
        
        // Clean up
        this.activeSyncs.delete(sync.id);
    }

    async saveSyncData(sync, data, duration) {
        if (sync.type === 'highlights' && data.profile) {
            await this.saveProfileHighlights(sync, data.highlights, data.profile, duration);
        } else {
            await this.saveBookmarkSync(sync, data.bookmarks || data, duration);
        }
    }

    async saveBookmarkSync(sync, bookmarks, duration) {
        const syncData = {
            id: sync.id,
            type: sync.type,
            timestamp: sync.startTime,
            duration: duration,
            bookmarks: bookmarks,
            count: bookmarks.length,
            settings: sync.settings
        };

        // Get existing syncs
        const result = await chrome.storage.local.get(['syncs']);
        const syncs = result.syncs || {};
        
        // Add new sync
        syncs[sync.id] = syncData;
        
        // Save back to storage
        await chrome.storage.local.set({ syncs: syncs });
        
        console.log(`Saved sync ${sync.id} with ${bookmarks.length} bookmarks`);
    }

    async saveProfileHighlights(sync, highlights, profile, duration) {
        const syncData = {
            id: sync.id,
            type: 'highlights',
            timestamp: sync.startTime,
            duration: duration,
            highlights: highlights,
            count: highlights.length,
            settings: sync.settings
        };

        // Get existing profiles data
        const result = await chrome.storage.local.get(['profiles']);
        const profiles = result.profiles || {};
        
        // Initialize profile if it doesn't exist
        if (!profiles[profile.handle]) {
            profiles[profile.handle] = {
                profile_info: profile,
                syncs: {},
                merged: {
                    last_updated: 0,
                    source_syncs: [],
                    highlights: [],
                    count: 0
                }
            };
        }
        
        // Update profile info with latest data
        profiles[profile.handle].profile_info = {
            ...profile,
            last_updated: Date.now()
        };
        
        // Add sync data
        profiles[profile.handle].syncs[sync.id] = syncData;
        
        // Update merged highlights for this profile
        profiles[profile.handle].merged = this.mergeProfileHighlights(
            profiles[profile.handle].syncs
        );
        
        // Save back to storage
        await chrome.storage.local.set({ profiles: profiles });
        
        console.log(`Saved sync ${sync.id} with ${highlights.length} highlights for @${profile.handle}`);
    }

    async updateMergedData() {
        try {
            // Get all syncs
            const result = await chrome.storage.local.get(['syncs']);
            const syncs = result.syncs || {};
            
            // Merge and deduplicate
            const merged = this.mergeBookmarks(syncs);
            
            // Save merged data
            await chrome.storage.local.set({
                merged: {
                    last_updated: Date.now(),
                    source_syncs: Object.keys(syncs),
                    bookmarks: merged,
                    count: merged.length
                }
            });
            
            console.log(`Updated merged data: ${merged.length} unique bookmarks`);
            
        } catch (error) {
            console.error('Failed to update merged data:', error);
            throw error;
        }
    }

    mergeBookmarks(syncs) {
        const bookmarkMap = new Map();
        
        // Process syncs in chronological order (newest first for deduplication)
        const sortedSyncs = Object.values(syncs)
            .sort((a, b) => b.timestamp - a.timestamp);
        
        for (const sync of sortedSyncs) {
            for (const bookmark of sync.bookmarks) {
                if (!bookmark.tweetId) continue;
                
                // Only add if we haven't seen this tweet ID before
                if (!bookmarkMap.has(bookmark.tweetId)) {
                    // Add sync metadata
                    bookmark.syncId = sync.id;
                    bookmark.syncType = sync.type;
                    bookmark.syncTimestamp = sync.timestamp;
                    
                    bookmarkMap.set(bookmark.tweetId, bookmark);
                }
            }
        }
        
        // Convert to array and sort by timestamp (newest first)
        return Array.from(bookmarkMap.values())
            .sort((a, b) => {
                const timeA = new Date(a.timestamp || 0).getTime();
                const timeB = new Date(b.timestamp || 0).getTime();
                return timeB - timeA;
            });
    }

    mergeProfileHighlights(syncs) {
        const highlightMap = new Map();
        
        // Process syncs in chronological order (newest first for deduplication)
        const sortedSyncs = Object.values(syncs)
            .sort((a, b) => b.timestamp - a.timestamp);
        
        for (const sync of sortedSyncs) {
            if (!sync.highlights) continue;
            
            for (const highlight of sync.highlights) {
                if (!highlight.tweetId) continue;
                
                // Only add if we haven't seen this tweet ID before
                if (!highlightMap.has(highlight.tweetId)) {
                    // Add sync metadata
                    highlight.syncId = sync.id;
                    highlight.syncType = sync.type;
                    highlight.syncTimestamp = sync.timestamp;
                    
                    highlightMap.set(highlight.tweetId, highlight);
                }
            }
        }
        
        // Convert to array and sort by timestamp (newest first)
        const mergedHighlights = Array.from(highlightMap.values())
            .sort((a, b) => {
                const timeA = new Date(a.timestamp || 0).getTime();
                const timeB = new Date(b.timestamp || 0).getTime();
                return timeB - timeA;
            });

        return {
            last_updated: Date.now(),
            source_syncs: Object.keys(syncs),
            highlights: mergedHighlights,
            count: mergedHighlights.length
        };
    }

    sendSyncStatus(port) {
        const activeSync = this.activeSyncs.values().next().value;
        
        if (activeSync) {
            port.postMessage({
                type: 'syncStatus',
                data: {
                    isActive: true,
                    syncId: activeSync.id,
                    progress: {
                        progress: activeSync.progress,
                        message: activeSync.message,
                        bookmarksFound: activeSync.bookmarksFound
                    }
                }
            });
        } else {
            port.postMessage({
                type: 'syncStatus',
                data: { isActive: false }
            });
        }
    }

    broadcastToPopups(message) {
        for (const port of this.popupPorts) {
            try {
                port.postMessage(message);
            } catch (error) {
                console.error('Failed to send message to popup:', error);
                this.popupPorts.delete(port);
            }
        }
    }

    handleTabClosed(tabId) {
        // Clean up any active syncs for this tab
        const sync = this.findSyncByTabId(tabId);
        if (sync) {
            this.activeSyncs.delete(sync.id);
            this.broadcastToPopups({
                type: 'syncError',
                data: {
                    syncId: sync.id,
                    error: 'Tab was closed during sync'
                }
            });
        }
        
        // Remove content port
        this.contentPorts.delete(tabId);
    }

    handleTabUpdated(tabId, changeInfo, tab) {
        // If URL changed and we're not on bookmarks page anymore, stop sync
        if (changeInfo.url && !changeInfo.url.includes('/bookmarks')) {
            const sync = this.findSyncByTabId(tabId);
            if (sync) {
                this.cancelSync(sync.id);
            }
        }
    }

    handleContentDisconnect(tabId) {
        const sync = this.findSyncByTabId(tabId);
        if (sync) {
            this.broadcastToPopups({
                type: 'syncError',
                data: {
                    syncId: sync.id,
                    error: 'Lost connection to content script'
                }
            });
            this.activeSyncs.delete(sync.id);
        }
    }

    findSyncByTabId(tabId) {
        for (const sync of this.activeSyncs.values()) {
            if (sync.tabId === tabId) {
                return sync;
            }
        }
        return null;
    }

    isProfileUrl(url) {
        const hostname = new URL(url).hostname;
        
        // Check if we're on Twitter/X
        if (hostname !== 'twitter.com' && hostname !== 'x.com') {
            return false;
        }
        
        // Check if URL matches profile pattern but exclude system pages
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
}

// Initialize the sync manager
const syncManager = new BookmarkSyncManager();

// Handle extension install/update
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        console.log('Twitter Bookmark Downloader installed');
        
        // Initialize storage
        chrome.storage.local.set({
            syncs: {},
            merged: {
                last_updated: Date.now(),
                source_syncs: [],
                bookmarks: [],
                count: 0
            },
            profiles: {}
        });
        
    } else if (details.reason === 'update') {
        console.log('Twitter Bookmark Downloader updated to version', chrome.runtime.getManifest().version);
    }
});
