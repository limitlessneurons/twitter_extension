// Twitter Bookmark Downloader - Popup Script
class BookmarkPopup {
    constructor() {
        this.isActiveSync = false;
        this.currentSyncId = null;
        this.port = null;
        this.initializeElements();
        this.attachEventListeners();
        this.loadStoredData();
        this.loadSettings();
        this.connectToBackground();
    }

    initializeElements() {
        // Helper function to safely get elements
        const safeGetElement = (id) => {
            const element = document.getElementById(id);
            if (!element) {
                console.warn(`Element with ID '${id}' not found`);
            }
            return element;
        };

        // Buttons
        this.quickSyncBtn = safeGetElement('quickSyncBtn');
        this.fullSyncBtn = safeGetElement('fullSyncBtn');
        this.highlightsSyncBtn = safeGetElement('highlightsSyncBtn');
        this.cancelSyncBtn = safeGetElement('cancelSyncBtn');
        this.exportJsonBtn = safeGetElement('exportJsonBtn');
        this.exportCsvBtn = safeGetElement('exportCsvBtn');
        this.clearHistoryBtn = safeGetElement('clearHistoryBtn');

        // Progress elements
        this.progressSection = safeGetElement('progressSection');
        this.progressFill = safeGetElement('progressFill');
        this.progressText = safeGetElement('progressText');
        this.progressCount = safeGetElement('progressCount');

        // Statistics
        this.totalBookmarks = safeGetElement('totalBookmarks');
        this.totalSyncs = safeGetElement('totalSyncs');
        this.lastSync = safeGetElement('lastSync');

        // History
        this.syncHistory = safeGetElement('syncHistory');

        // Profiles
        this.totalProfiles = safeGetElement('totalProfiles');
        this.profilesList = safeGetElement('profilesList');
        this.showAllProfilesBtn = null; // Will be created dynamically
        this.showingAllProfiles = false;

        // Settings
        this.humanLikeScrolling = safeGetElement('humanLikeScrolling');
        this.scrollDelay = safeGetElement('scrollDelay');
        this.quickSyncLimit = safeGetElement('quickSyncLimit');
    }

    attachEventListeners() {
        // Helper function to safely add event listeners
        const safeAddListener = (element, event, handler) => {
            if (element) {
                element.addEventListener(event, handler);
            }
        };

        // Sync buttons
        safeAddListener(this.quickSyncBtn, 'click', () => this.startSync('quick'));
        safeAddListener(this.fullSyncBtn, 'click', () => this.startSync('full'));
        safeAddListener(this.highlightsSyncBtn, 'click', () => this.startSync('highlights'));
        safeAddListener(this.cancelSyncBtn, 'click', () => this.cancelSync());

        // Export buttons
        safeAddListener(this.exportJsonBtn, 'click', () => this.exportData('json'));
        safeAddListener(this.exportCsvBtn, 'click', () => this.exportData('csv'));

        // History management
        safeAddListener(this.clearHistoryBtn, 'click', () => this.clearHistory());

        // Settings
        safeAddListener(this.humanLikeScrolling, 'change', () => this.saveSettings());
        safeAddListener(this.scrollDelay, 'change', () => this.saveSettings());
        safeAddListener(this.quickSyncLimit, 'change', () => this.saveSettings());
    }

    connectToBackground() {
        // Connect to background script for real-time updates
        this.port = chrome.runtime.connect({ name: 'popup' });
        
        this.port.onMessage.addListener((message) => {
            this.handleBackgroundMessage(message);
        });

        // Request current sync status
        this.port.postMessage({ action: 'getSyncStatus' });
    }

    handleBackgroundMessage(message) {
        switch (message.type) {
            case 'syncProgress':
                this.updateProgress(message.data);
                break;
            case 'syncComplete':
                this.handleSyncComplete(message.data);
                break;
            case 'syncError':
                this.handleSyncError(message.data);
                break;
            case 'syncStatus':
                this.updateSyncStatus(message.data);
                break;
            default:
                console.log('Unknown message type:', message.type);
        }
    }

    async startSync(syncType) {
        if (this.isActiveSync) {
            this.showError('A sync is already in progress');
            return;
        }

        // Check if we're on Twitter/X
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab.url.includes('twitter.com') && !tab.url.includes('x.com')) {
            this.showError('Please navigate to Twitter/X bookmarks page first');
            return;
        }

        // Check appropriate page based on sync type
        if (syncType === 'highlights') {
            const isProfilePage = this.isProfileUrl(tab.url);
            if (!isProfilePage) {
                this.showError('Please navigate to a Twitter profile page for highlights sync');
                return;
            }
        } else {
            // Check if we're on bookmarks page for bookmark sync
            if (!tab.url.includes('/bookmarks')) {
                this.showError('Please navigate to your Twitter bookmarks page');
                return;
            }
        }

        const settings = await this.getSettings();
        
        this.isActiveSync = true;
        this.showProgress();
        
        // Send sync request to background script
        this.port.postMessage({
            action: 'startSync',
            syncType: syncType,
            settings: settings,
            tabId: tab.id
        });
    }

    cancelSync() {
        if (this.isActiveSync && this.currentSyncId) {
            this.port.postMessage({
                action: 'cancelSync',
                syncId: this.currentSyncId
            });
        }
        this.hideProgress();
        this.isActiveSync = false;
    }

    updateProgress(data) {
        const { progress, message, bookmarksFound, currentUrl } = data;
        
        this.progressFill.style.width = `${progress}%`;
        this.progressText.textContent = message || 'Syncing...';
        this.progressCount.textContent = `${bookmarksFound || 0} bookmarks`;
        
        if (currentUrl) {
            console.log(`Currently processing: ${currentUrl}`);
        }
    }

    handleSyncComplete(data) {
        const { syncId, syncType, bookmarksCount, highlightsCount, profile, duration } = data;
        
        this.isActiveSync = false;
        this.hideProgress();
        
        // Show success message based on sync type
        if (syncType === 'highlights') {
            this.showSuccess(`Highlights sync completed! Found ${highlightsCount} highlights from @${profile?.handle} in ${Math.round(duration / 1000)}s`);
        } else {
            this.showSuccess(`${syncType} sync completed! Found ${bookmarksCount} bookmarks in ${Math.round(duration / 1000)}s`);
        }
        
        // Refresh UI data
        this.loadStoredData();
        
        // Add to recent syncs
        this.addToRecentSyncs({
            id: syncId,
            type: syncType,
            timestamp: Date.now(),
            bookmarksCount: bookmarksCount || 0,
            highlightsCount: highlightsCount || 0,
            profile: profile,
            duration: duration
        });
    }

    handleSyncError(data) {
        const { error, syncId } = data;
        
        this.isActiveSync = false;
        this.hideProgress();
        
        this.showError(`Sync failed: ${error}`);
        console.error('Sync error:', error);
    }

    updateSyncStatus(data) {
        if (data.isActive) {
            this.isActiveSync = true;
            this.currentSyncId = data.syncId;
            this.showProgress();
            this.updateProgress(data.progress || {});
        } else {
            this.isActiveSync = false;
            this.hideProgress();
        }
    }

    showProgress() {
        this.progressSection.style.display = 'block';
        this.quickSyncBtn.disabled = true;
        this.fullSyncBtn.disabled = true;
        this.highlightsSyncBtn.disabled = true;
        this.quickSyncBtn.classList.add('pulse');
        this.fullSyncBtn.classList.add('pulse');
        this.highlightsSyncBtn.classList.add('pulse');
    }

    hideProgress() {
        this.progressSection.style.display = 'none';
        this.quickSyncBtn.disabled = false;
        this.fullSyncBtn.disabled = false;
        this.highlightsSyncBtn.disabled = false;
        this.quickSyncBtn.classList.remove('pulse');
        this.fullSyncBtn.classList.remove('pulse');
        this.highlightsSyncBtn.classList.remove('pulse');
        
        // Reset progress bar
        this.progressFill.style.width = '0%';
        this.progressText.textContent = 'Preparing...';
        this.progressCount.textContent = '0 bookmarks';
    }

    async loadStoredData() {
        try {
            const result = await chrome.storage.local.get(['merged', 'syncs', 'profiles']);
            
            // Update bookmark statistics
            const merged = result.merged || { bookmarks: [], count: 0 };
            const syncs = result.syncs || {};
            
            this.totalBookmarks.textContent = merged.count || 0;
            this.totalSyncs.textContent = Object.keys(syncs).length;
            
            // Update last sync time
            const syncTimes = Object.values(syncs).map(s => s.timestamp).sort((a, b) => b - a);
            if (syncTimes.length > 0) {
                this.lastSync.textContent = this.formatTimestamp(syncTimes[0]);
            } else {
                this.lastSync.textContent = 'Never';
            }
            
            // Update sync history
            this.updateSyncHistory(syncs);
            
            // Update profiles UI
            const profiles = result.profiles || {};
            this.updateProfilesUI(profiles);
            
        } catch (error) {
            console.error('Failed to load stored data:', error);
        }
    }

    updateSyncHistory(syncs) {
        const syncArray = Object.values(syncs)
            .sort((a, b) => b.timestamp - a.timestamp)
            .slice(0, 5); // Show only last 5 syncs

        if (syncArray.length === 0) {
            this.syncHistory.innerHTML = '<p class="no-data">No syncs performed yet</p>';
            return;
        }

        this.syncHistory.innerHTML = syncArray.map(sync => `
            <div class="sync-item">
                <div class="sync-info">
                    <div class="sync-type">${this.formatTimestamp(sync.timestamp)}</div>
                    <div class="sync-details">${sync.count} bookmarks</div>
                </div>
                <div class="sync-badge ${sync.type}">${sync.type}</div>
            </div>
        `).join('');
    }

    addToRecentSyncs(syncData) {
        // This will be handled by the background script
        // Just refresh the UI
        setTimeout(() => this.loadStoredData(), 500);
    }

    updateProfilesUI(profiles) {
        const profileCount = Object.keys(profiles).length;
        
        if (this.totalProfiles) {
            this.totalProfiles.textContent = profileCount;
        }
        
        if (!this.profilesList) {
            return;
        }
        
        if (profileCount === 0) {
            this.profilesList.innerHTML = '<p class="no-data">No profiles synced yet</p>';
            return;
        }
        
        // Sort profiles by last updated (most recent first)
        const sortedProfiles = Object.entries(profiles)
            .sort((a, b) => b[1].merged.last_updated - a[1].merged.last_updated);
        
        // Determine how many profiles to show
        const profilesToShow = this.showingAllProfiles ? sortedProfiles : sortedProfiles.slice(0, 1);
        const hasMoreProfiles = sortedProfiles.length > 1;
        
        // Generate HTML for visible profiles
        const profilesHtml = profilesToShow
            .map(([handle, data]) => `
                <div class="profile-item">
                    <div class="profile-info">
                        <img src="${data.profile_info.avatar || ''}" class="profile-avatar" alt="${handle}">
                        <div class="profile-details">
                            <div class="profile-name">${data.profile_info.display_name || handle}</div>
                            <div class="profile-handle">@${handle}</div>
                            <div class="profile-last-sync">Last synced ${this.formatTimestamp(data.merged.last_updated)}</div>
                        </div>
                    </div>
                    <div class="profile-stats">
                        <span class="highlight-count">${data.merged.count || 0} highlights</span>
                        <button class="btn btn-small export-profile-btn" data-handle="${handle}">Export</button>
                    </div>
                </div>
            `).join('');
        
        // Create toggle button HTML if there are more profiles
        let toggleButtonHtml = '';
        if (hasMoreProfiles) {
            const remainingCount = sortedProfiles.length - (this.showingAllProfiles ? 0 : 1);
            const buttonText = this.showingAllProfiles 
                ? '⏶ Show Less' 
                : `⏷ View All Profiles (${profileCount})`;
            
            toggleButtonHtml = `
                <div class="profiles-toggle">
                    <button class="btn btn-outline btn-small show-all-profiles-btn">
                        ${buttonText}
                    </button>
                </div>
            `;
        }
        
        this.profilesList.innerHTML = profilesHtml + toggleButtonHtml;
        
        // Add event listeners for profile export buttons
        this.profilesList.querySelectorAll('.export-profile-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const handle = e.target.getAttribute('data-handle');
                this.exportProfileHighlights(handle);
            });
        });

        // Add event listener for show all profiles button
        const showAllBtn = this.profilesList.querySelector('.show-all-profiles-btn');
        if (showAllBtn) {
            showAllBtn.addEventListener('click', () => {
                this.toggleAllProfiles(profiles);
            });
        }

        // Add error handling for profile avatars
        this.profilesList.querySelectorAll('.profile-avatar').forEach(img => {
            img.addEventListener('error', () => {
                img.style.display = 'none';
            });
        });
    }

    toggleAllProfiles(profiles) {
        this.showingAllProfiles = !this.showingAllProfiles;
        this.updateProfilesUI(profiles);
    }

    async exportProfileHighlights(handle) {
        try {
            const result = await chrome.storage.local.get(['profiles']);
            const profiles = result.profiles || {};
            
            if (!profiles[handle]) {
                this.showError('Profile not found');
                return;
            }
            
            const profileData = profiles[handle];
            const highlights = profileData.merged.highlights || [];
            
            if (highlights.length === 0) {
                this.showError(`No highlights found for @${handle}`);
                return;
            }
            
            // Create JSON export
            const content = JSON.stringify(highlights, null, 2);
            const filename = `${handle}_highlights_${this.formatDateForFilename()}.json`;
            
            // Create download
            this.createDownload(content, filename, 'application/json');
            
            this.showSuccess(`Exported ${highlights.length} highlights from @${handle}`);
            
        } catch (error) {
            console.error('Export profile highlights failed:', error);
            this.showError(`Export failed: ${error.message}`);
        }
    }

    createDownload(content, filename, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        
        // Try Chrome downloads API first, fallback to manual download
        if (typeof chrome !== 'undefined' && chrome.downloads) {
            try {
                chrome.downloads.download({
                    url: url,
                    filename: filename,
                    saveAs: true
                });
            } catch (downloadError) {
                console.warn('Chrome downloads API failed, using fallback:', downloadError);
                this.fallbackDownload(url, filename);
            }
        } else {
            // Fallback for browsers that don't support downloads API
            this.fallbackDownload(url, filename);
        }
    }

    async exportData(format) {
        try {
            const result = await chrome.storage.local.get(['merged']);
            const merged = result.merged || { bookmarks: [] };
            
            if (merged.bookmarks.length === 0) {
                this.showError('No bookmarks to export. Please sync first.');
                return;
            }

            let content, filename, mimeType;

            if (format === 'json') {
                content = JSON.stringify(merged.bookmarks, null, 2);
                filename = `twitter_bookmarks_${this.formatDateForFilename()}.json`;
                mimeType = 'application/json';
            } else if (format === 'csv') {
                content = this.convertToCSV(merged.bookmarks);
                filename = `twitter_bookmarks_${this.formatDateForFilename()}.csv`;
                mimeType = 'text/csv';
            }

            // Create download
            const blob = new Blob([content], { type: mimeType });
            const url = URL.createObjectURL(blob);
            
            // Try Chrome downloads API first, fallback to manual download
            if (typeof chrome !== 'undefined' && chrome.downloads) {
                try {
                    chrome.downloads.download({
                        url: url,
                        filename: filename,
                        saveAs: true
                    });
                } catch (downloadError) {
                    console.warn('Chrome downloads API failed, using fallback:', downloadError);
                    this.fallbackDownload(url, filename);
                }
            } else {
                // Fallback for browsers that don't support downloads API
                this.fallbackDownload(url, filename);
            }

            this.showSuccess(`Exported ${merged.bookmarks.length} bookmarks as ${format.toUpperCase()}`);

        } catch (error) {
            console.error('Export failed:', error);
            this.showError(`Export failed: ${error.message}`);
        }
    }

    fallbackDownload(url, filename) {
        // Create a temporary download link
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        // Clean up the URL after a short delay
        setTimeout(() => {
            URL.revokeObjectURL(url);
        }, 1000);
    }

    convertToCSV(bookmarks) {
        const headers = ['Tweet ID', 'Author', 'Author Handle', 'Content', 'Timestamp', 'URL', 'Media URLs', 'Sync Date'];
        
        const rows = bookmarks.map(bookmark => [
            bookmark.tweetId || '',
            bookmark.author?.name || '',
            bookmark.author?.handle || '',
            `"${(bookmark.content || '').replace(/"/g, '""')}"`,
            bookmark.timestamp || '',
            bookmark.url || '',
            bookmark.mediaUrls ? bookmark.mediaUrls.join(';') : '',
            new Date(bookmark.syncTimestamp || Date.now()).toISOString()
        ]);

        return [headers, ...rows].map(row => row.join(',')).join('\n');
    }

    async clearHistory() {
        if (confirm('Are you sure you want to clear all sync history? This will keep your bookmarks but remove sync metadata.')) {
            try {
                await chrome.storage.local.remove(['syncs']);
                this.showSuccess('Sync history cleared');
                this.loadStoredData();
            } catch (error) {
                this.showError('Failed to clear history');
            }
        }
    }

    async getSettings() {
        const result = await chrome.storage.local.get([
            'humanLikeScrolling',
            'scrollDelay', 
            'quickSyncLimit'
        ]);
        
        return {
            humanLikeScrolling: result.humanLikeScrolling !== false,
            scrollDelay: result.scrollDelay || 1000,
            quickSyncLimit: result.quickSyncLimit || 200
        };
    }

    async loadSettings() {
        const settings = await this.getSettings();
        
        this.humanLikeScrolling.checked = settings.humanLikeScrolling;
        this.scrollDelay.value = settings.scrollDelay;
        this.quickSyncLimit.value = settings.quickSyncLimit;
    }

    async saveSettings() {
        const settings = {
            humanLikeScrolling: this.humanLikeScrolling.checked,
            scrollDelay: parseInt(this.scrollDelay.value),
            quickSyncLimit: parseInt(this.quickSyncLimit.value)
        };
        
        await chrome.storage.local.set(settings);
    }

    showSuccess(message) {
        this.showNotification(message, 'success');
    }

    showError(message) {
        this.showNotification(message, 'error');
    }

    showNotification(message, type) {
        // Create notification element
        const notification = document.createElement('div');
        notification.className = `notification ${type}`;
        notification.textContent = message;
        
        // Add styles
        Object.assign(notification.style, {
            position: 'fixed',
            top: '10px',
            right: '10px',
            padding: '10px 15px',
            borderRadius: '6px',
            color: 'white',
            fontSize: '12px',
            fontWeight: '500',
            zIndex: '10000',
            maxWidth: '300px',
            background: type === 'error' ? '#f56565' : '#48bb78'
        });
        
        document.body.appendChild(notification);
        
        // Remove after 3 seconds
        setTimeout(() => {
            if (notification.parentNode) {
                notification.parentNode.removeChild(notification);
            }
        }, 3000);
    }

    formatTimestamp(timestamp) {
        const date = new Date(timestamp);
        const now = new Date();
        const diffMs = now - date;
        const diffMinutes = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMinutes / 60);
        const diffDays = Math.floor(diffHours / 24);

        if (diffMinutes < 1) return 'Just now';
        if (diffMinutes < 60) return `${diffMinutes}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;
        
        return date.toLocaleDateString();
    }

    formatDateForFilename() {
        return new Date().toISOString().slice(0, 19).replace(/[:.]/g, '-');
    }

    isProfileUrl(url) {
        try {
            const urlObj = new URL(url);
            const hostname = urlObj.hostname;
            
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
        } catch (error) {
            console.error('Error validating profile URL:', error);
            return false;
        }
    }
}

// Initialize popup when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    try {
        new BookmarkPopup();
    } catch (error) {
        console.error('Failed to initialize popup:', error);
        
        // Show error message in the popup
        document.body.innerHTML = `
            <div style="padding: 20px; font-family: Arial, sans-serif;">
                <h3 style="color: #e53e3e;">⚠️ Extension Error</h3>
                <p>Failed to initialize the extension popup.</p>
                <details>
                    <summary>Error Details</summary>
                    <pre style="background: #f5f5f5; padding: 10px; border-radius: 4px; font-size: 12px;">
${error.message}
${error.stack}
                    </pre>
                </details>
                <button onclick="location.reload()" style="
                    background: #1da1f2; 
                    color: white; 
                    border: none; 
                    padding: 8px 16px; 
                    border-radius: 4px; 
                    cursor: pointer;
                    margin-top: 10px;
                ">
                    Retry
                </button>
            </div>
        `;
    }
});
