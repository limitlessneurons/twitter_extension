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

        // Verify tab is still valid and on bookmarks page
        try {
            const tab = await chrome.tabs.get(tabId);
            if (!tab.url.includes('/bookmarks')) {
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
            await this.ensureContentScript(tabId);
            
            const contentPort = this.contentPorts.get(tabId);
            if (contentPort) {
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
            } else {
                throw new Error('Failed to establish connection with content script');
            }
            
        } catch (error) {
            console.error('Failed to start sync:', error);
            this.activeSyncs.delete(syncId);
            this.broadcastToPopups({
                type: 'syncError',
                data: { error: error.message }
            });
        }
    }

    async ensureContentScript(tabId) {
        // Check if content script is already loaded
        const contentPort = this.contentPorts.get(tabId);
        if (contentPort) {
            // Test if it's still alive
            try {
                contentPort.postMessage({ action: 'ping' });
                return;
            } catch (error) {
                this.contentPorts.delete(tabId);
            }
        }

        // Inject content script
        try {
            await chrome.scripting.executeScript({
                target: { tabId: tabId },
                files: ['content.js']
            });
            
            // Wait a moment for the content script to connect
            await new Promise(resolve => setTimeout(resolve, 1000));
            
        } catch (error) {
            throw new Error('Failed to inject content script: ' + error.message);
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
            await this.saveSyncData(sync, data.bookmarks, duration);
            
            // Update merged dataset
            await this.updateMergedData();
            
            // Broadcast completion
            this.broadcastToPopups({
                type: 'syncComplete',
                data: {
                    syncId: sync.id,
                    syncType: sync.type,
                    bookmarksCount: data.totalFound,
                    duration: duration
                }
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

    async saveSyncData(sync, bookmarks, duration) {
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
            }
        });
        
    } else if (details.reason === 'update') {
        console.log('Twitter Bookmark Downloader updated to version', chrome.runtime.getManifest().version);
    }
});
